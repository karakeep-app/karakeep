import { readFile } from "node:fs/promises";
import winston from "winston";

import logger from "@karakeep/shared/logger";

import { extractMetadata } from "../workers/utils/html/extractMetadata";
import {
  normalizeMetadata,
  parseDateValue,
} from "../workers/utils/html/htmlMetadata";
import { preprocessHtmlForMetadata } from "../workers/utils/html/htmlPreprocess";
import {
  parseSubprocessErrorSchema,
  parseSubprocessInputSchema,
  parseSubprocessOutputSchema,
} from "../workers/utils/html/parseHtmlSubprocessIpc";
import type { ReaderViewAssessment } from "../workers/utils/html/readerViewAssessment";
import { getSiteAdapters } from "../workers/utils/html/sites";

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
  const { htmlContent, replacementCount, replacedBytes } =
    preprocessHtmlForMetadata(await readFile(htmlPath, "utf8"));
  if (replacementCount > 0) {
    logger.info(
      `[Crawler][${jobId}] Replaced ${replacementCount} embedded audio/video data URIs (${replacedBytes} bytes) before parsing.`,
    );
  }

  logger.info(
    `[Crawler][${jobId}] Will attempt to extract metadata from page ...`,
  );

  const siteRules = await Promise.all(
    siteAdapters.map((adapter) => adapter.metadata?.() ?? {}),
  );
  const meta = normalizeMetadata(
    await extractMetadata(htmlContent, url, siteRules),
  );

  logger.info(`[Crawler][${jobId}] Done extracting metadata from the page.`);

  let readableContent: { content: string } | null = null;
  let contentProvidedByAdapter = false;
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
    if (providedContent) {
      contentProvidedByAdapter = true;
      ({ readableContent, readerViewAssessment } = sanitizeProvidedContent(
        providedContent,
        htmlContent,
        url,
        { alreadyPreprocessed: true },
      ));
    } else {
      logger.info(
        `[Crawler][${jobId}] Will attempt to extract readable content ...`,
      );
      const extracted = extractReadableContent(htmlContent, url, {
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
  }

  const output = parseSubprocessOutputSchema.parse({
    metadata: meta,
    readableContent,
    contentProvidedByAdapter,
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
