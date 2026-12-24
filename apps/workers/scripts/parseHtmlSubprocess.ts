import { open } from "node:fs/promises";
import winston from "winston";

import logger from "@karakeep/shared/logger";

import { extractMetadata } from "../workers/utils/html/extractMetadata";
import {
  normalizeMetadata,
  parseDateValue,
} from "../workers/utils/html/htmlMetadata";
import { preprocessHtmlFile } from "../workers/utils/html/htmlPreprocess";
import {
  parseSubprocessErrorSchema,
  parseSubprocessInputSchema,
  parseSubprocessIpcOutputSchema,
} from "../workers/utils/html/parseHtmlSubprocessIpc";
import type { ReaderViewAssessment } from "../workers/utils/html/readerViewAssessment";
import type { FallbackContent } from "../workers/utils/html/sites/types";
import { getSiteAdapters, isSiteWallUrl } from "../workers/utils/html/sites";

// Redirect all log output to stderr so it doesn't interfere with the JSON protocol on stdout.
logger.clear();
logger.add(new winston.transports.Stream({ stream: process.stderr }));

async function readFileRange(
  filePath: string,
  start: number,
  end: number,
): Promise<Buffer> {
  const size = end - start;
  const buf = Buffer.allocUnsafe(size);
  const fh = await open(filePath, "r");
  try {
    let filled = 0;
    while (filled < size) {
      const { bytesRead } = await fh.read(
        buf,
        filled,
        size - filled,
        start + filled,
      );
      if (bytesRead === 0) {
        break;
      }
      filled += bytesRead;
    }
    return filled === size ? buf : buf.subarray(0, filled);
  } finally {
    await fh.close();
  }
}

async function writeStdout(text: string): Promise<void> {
  if (!process.stdout.write(text)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}

async function main() {
  // Read all of stdin
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const input = parseSubprocessInputSchema.parse(
    JSON.parse(Buffer.concat(chunks).toString()),
  );
  const { htmlPath, readableContentPath, url, jobId, metadataOnly } = input;
  const siteAdapters = getSiteAdapters(url);
  const [preprocessed, siteRules] = await Promise.all([
    preprocessHtmlFile(htmlPath),
    Promise.all(siteAdapters.map((adapter) => adapter.metadata?.() ?? {})),
  ]);
  const {
    vault,
    replacementCount,
    replacedBytes,
    internedCount,
    internedBytes,
  } = preprocessed;
  // The browser ended up on a login wall: its markup describes the wall, not
  // the page that was asked for. Parse an empty page, so the generic rules
  // can't read its title or text; the adapters still work from the URL.
  const isWallPage = isSiteWallUrl(url);
  let htmlContent: string | null = isWallPage ? "" : preprocessed.htmlContent;
  if (replacementCount > 0) {
    logger.info(
      `[Crawler][${jobId}] Replaced ${replacementCount} embedded audio/video data URIs (${replacedBytes} bytes) before parsing.`,
    );
  }
  if (internedCount > 0) {
    logger.info(
      `[Crawler][${jobId}] Interned ${internedCount} embedded image data URIs (${internedBytes} bytes) before parsing.`,
    );
  }

  logger.info(
    `[Crawler][${jobId}] Will attempt to extract metadata from page ...`,
  );

  // Extract metadata from the compact preprocessed HTML (with large data:image
  // URIs interned so cheerio/parse5 never amplifies them in heap).
  const meta = normalizeMetadata(
    await extractMetadata(htmlContent, url, siteRules),
  );

  logger.info(`[Crawler][${jobId}] Done extracting metadata from the page.`);

  let readableContent: { content: string } | null = null;
  let contentProvidedByAdapter = false;
  let contentIsFallback = false;
  let readerViewAssessment: ReaderViewAssessment | null = null;
  if (!metadataOnly) {
    // Loaded on demand: linkedom, jsdom and Defuddle are slow to load, and
    // metadata-only runs don't need them.
    const { extractReadableContent, sanitizeProvidedContent } =
      await import("../workers/utils/html/readableContent");

    // A site adapter can provide the content itself (e.g. Reddit, from its
    // API), which skips extraction. A failing adapter falls back to
    // extraction.
    let providedContent: string | null = null;
    for (const adapter of siteAdapters) {
      if (!adapter.provideContent) {
        continue;
      }
      try {
        providedContent = await adapter.provideContent(url);
      } catch (e) {
        logger.warn(
          `[Crawler][${jobId}] The ${adapter.id} site adapter failed to provide content, falling back to extraction: ${e}`,
        );
      }
      if (providedContent) {
        break;
      }
    }
    // With no real content, an adapter can still supply a stand-in (e.g. the
    // post title) so extraction doesn't scrape the site's wall. Unless the
    // adapter read the page, it doesn't count as provided content: a blocked
    // render still discards it.
    let fallbackContent: FallbackContent | null = null;
    if (!providedContent) {
      for (const adapter of siteAdapters) {
        if (!adapter.provideFallbackContent) {
          continue;
        }
        try {
          fallbackContent = await adapter.provideFallbackContent(url);
        } catch (e) {
          logger.warn(
            `[Crawler][${jobId}] The ${adapter.id} site adapter failed to provide fallback content, falling back to extraction: ${e}`,
          );
        }
        if (fallbackContent) {
          break;
        }
      }
    }
    const sourceHtml = htmlContent;
    htmlContent = null;
    if (providedContent || fallbackContent) {
      contentProvidedByAdapter =
        !!providedContent || !!fallbackContent?.pageWasRead;
      contentIsFallback = !providedContent;
      ({ readableContent, readerViewAssessment } = sanitizeProvidedContent(
        providedContent ?? fallbackContent?.html ?? "",
        sourceHtml,
        url,
        { alreadyPreprocessed: true },
      ));
    } else if (isWallPage) {
      // Never store a wall's text as the article; the crawler treats the
      // render as blocked.
      logger.info(
        `[Crawler][${jobId}] The page is a login wall; not extracting readable content.`,
      );
    } else {
      logger.info(
        `[Crawler][${jobId}] Will attempt to extract readable content ...`,
      );
      const extracted = extractReadableContent(sourceHtml, url, {
        alreadyPreprocessed: true,
      });
      ({ readableContent, readerViewAssessment } = extracted);
      // Defuddle also finds dates in the page's text. On anything but articles,
      // those tend to belong to something the page lists.
      if (!meta.datePublished && readerViewAssessment?.status === "readable") {
        meta.datePublished = parseDateValue(extracted.published) ?? null;
      }
      logger.info(`[Crawler][${jobId}] Done extracting readable content.`);
    }
  } else {
    htmlContent = null;
  }

  // Restore only the surviving interned `data:image/...` URIs after all DOM
  // trees have been torn down.
  if (typeof meta.image === "string" && vault.size > 0) {
    meta.image = await vault.resolveSingle(meta.image, (start, end) =>
      readFileRange(htmlPath, start, end),
    );
  }

  let readableContentInFile = false;
  if (readableContent) {
    if (readableContentPath) {
      await vault.resolveToFile(
        readableContent.content,
        htmlPath,
        readableContentPath,
      );
      readableContent = null;
      readableContentInFile = true;
    } else if (vault.size > 0) {
      readableContent = {
        content: await vault.resolveString(
          readableContent.content,
          (start, end) => readFileRange(htmlPath, start, end),
        ),
      };
    }
  }

  const output = parseSubprocessIpcOutputSchema.parse({
    metadata: meta,
    readableContent,
    readableContentInFile: readableContentInFile || undefined,
    contentProvidedByAdapter,
    contentIsFallback,
    readerViewAssessment,
  });

  // Write the result as JSON to stdout
  await writeStdout(JSON.stringify(output));
}

main().catch(async (err: unknown) => {
  const errorOutput = parseSubprocessErrorSchema.parse({
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  await writeStdout(JSON.stringify(errorOutput));
  process.exitCode = 1;
});
