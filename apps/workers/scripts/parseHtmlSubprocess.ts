import { readFile } from "node:fs/promises";
import winston from "winston";

import logger from "@karakeep/shared/logger";

import {
  isValidMetadataValue,
  normalizeMetadata,
} from "../workers/utils/html/htmlMetadata";
import { preprocessHtmlForMetadata } from "../workers/utils/html/htmlPreprocess";
import { buildMetascraperParser } from "../workers/utils/html/metascraperParser";
import {
  parseSubprocessErrorSchema,
  parseSubprocessInputSchema,
  parseSubprocessOutputSchema,
} from "../workers/utils/html/parseHtmlSubprocessIpc";
import type { ReaderViewAssessment } from "../workers/utils/html/readerViewAssessment";
import { getSiteAdapters, isSiteWallUrl } from "../workers/utils/html/sites";

// Redirect all log output to stderr so it doesn't interfere with the JSON protocol on stdout.
logger.clear();
logger.add(new winston.transports.Stream({ stream: process.stderr }));

async function main() {
  // Read all of stdin
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const input = parseSubprocessInputSchema.parse(
    JSON.parse(Buffer.concat(chunks).toString()),
  );
  const { htmlPath, url, jobId, metadataOnly } = input;
  const siteAdapters = getSiteAdapters(url);
  // The browser ended up on a login wall: its markup describes the wall, not
  // the page that was asked for. Parse an empty page, so the generic rules
  // can't read its title or text; the adapters still work from the URL.
  const isWallPage = isSiteWallUrl(url);
  const [preprocessed, metascraperParser] = await Promise.all([
    readFile(htmlPath, "utf8").then((rawHtml) =>
      preprocessHtmlForMetadata(rawHtml),
    ),
    buildMetascraperParser(siteAdapters),
  ]);
  const { replacementCount, replacedBytes } = preprocessed;
  const htmlContent = isWallPage ? "" : preprocessed.htmlContent;
  if (replacementCount > 0) {
    logger.info(
      `[Crawler][${jobId}] Replaced ${replacementCount} embedded audio/video data URIs (${replacedBytes} bytes) before parsing.`,
    );
  }

  logger.info(
    `[Crawler][${jobId}] Will attempt to extract metadata from page ...`,
  );

  // Run metascraper
  const rawMeta = await metascraperParser({
    url,
    html: htmlContent,
    validateUrl: false,
    validate: isValidMetadataValue,
  });
  const meta = normalizeMetadata(rawMeta);

  logger.info(`[Crawler][${jobId}] Done extracting metadata from the page.`);

  let readableContent: { content: string } | null = null;
  let contentProvidedByAdapter = false;
  let contentIsFallback = false;
  let readerViewAssessment: ReaderViewAssessment | null = null;
  if (!metadataOnly) {
    // Loaded on demand: jsdom and Defuddle are slow to load, and metadata-only
    // runs don't need them.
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
    // post title) so extraction doesn't scrape the site's wall. It doesn't
    // count as provided content: a blocked render still discards it.
    let fallbackContent: string | null = null;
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
    if (providedContent || fallbackContent) {
      contentProvidedByAdapter = !!providedContent;
      contentIsFallback = !providedContent;
      ({ readableContent, readerViewAssessment } = sanitizeProvidedContent(
        providedContent ?? fallbackContent ?? "",
        htmlContent,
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
      ({ readableContent, readerViewAssessment } = extractReadableContent(
        htmlContent,
        url,
        { alreadyPreprocessed: true },
      ));
      logger.info(`[Crawler][${jobId}] Done extracting readable content.`);
    }
  }

  const output = parseSubprocessOutputSchema.parse({
    metadata: meta,
    readableContent,
    contentProvidedByAdapter,
    contentIsFallback,
    readerViewAssessment,
  });

  // Write the result as JSON to stdout
  process.stdout.write(JSON.stringify(output));
}

main().catch(async (err: unknown) => {
  const errorOutput = parseSubprocessErrorSchema.parse({
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  const json = JSON.stringify(errorOutput);
  if (!process.stdout.write(json)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }

  process.exitCode = 1;
});
