// Runs the HTML parsing (metadata extraction + Defuddle content extraction) in a separate
// node process with a bounded heap, so a pathological page can't OOM the
// worker itself.
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { execa } from "execa";

import { getTracer, withSpan } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { tryCatch } from "@karakeep/shared/tryCatch";

import type {
  ParseSubprocessError,
  ParseSubprocessOutput,
} from "./parseHtmlSubprocessIpc";
import { subprocessEnv } from "../subprocessEnv";
import { getScriptCommand } from "../subprocessScript";
import type { RunProxyConfig } from "../../../network";
import { getBookmarkDomain } from "../../../network";
import { truncateUrl } from "../crawlerUtils";
import {
  parseSubprocessErrorSchema,
  parseSubprocessIpcOutputSchema,
} from "./parseHtmlSubprocessIpc";
import { getSiteEnv } from "./sites";

const tracer = getTracer("@karakeep/workers");

export async function runParseSubprocess(
  htmlContent: string,
  url: string,
  jobId: string,
  abortSignal: AbortSignal,
  runProxy: RunProxyConfig,
  opts?: { metadataOnly?: boolean },
): Promise<ParseSubprocessOutput> {
  return await withSpan(
    tracer,
    "crawlerWorker.runParseSubprocess",
    {
      attributes: {
        "bookmark.url": url,
        "bookmark.domain": getBookmarkDomain(url),
        "job.id": jobId,
      },
    },
    async () => {
      logger.info(
        `[Crawler][${jobId}] Spawning parse subprocess for "${truncateUrl(url)}" ...`,
      );

      const { cmd, args } = getScriptCommand(
        "parseHtmlSubprocess",
        serverConfig.crawler.parserMemLimitMb,
      );
      const timeoutMs = serverConfig.crawler.parseTimeoutSec * 1000;

      // Hand the HTML to the subprocess via a temp file instead of stdin, and
      // let it stream restored readable content back via a sibling temp file
      // so huge inlined-image articles aren't materialized as JSON over stdout.
      // Both files are removed as soon as the subprocess finishes or aborts.
      const tmpDir = await fs.mkdtemp(
        path.join(os.tmpdir(), "karakeep-parse-"),
      );
      const htmlPath = path.join(tmpDir, "page.html");
      const readableContentPath = path.join(tmpDir, "content.html");
      try {
        await fs.writeFile(htmlPath, htmlContent, "utf8");
        const result = await execa({
          input: JSON.stringify({
            htmlPath,
            readableContentPath,
            url,
            jobId,
            metadataOnly: opts?.metadataOnly,
          }),
          cancelSignal: abortSignal,
          timeout: timeoutMs,
          reject: false,
          stderr: "inherit",
          ...subprocessEnv({
            // The config the subprocess reads: logging, and the network
            // settings for the URLs it fetches itself (e.g. Reddit's JSON
            // API), which go through the crawl's proxy too.
            LOG_LEVEL: process.env.LOG_LEVEL,
            NO_COLOR: process.env.NO_COLOR,
            CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC:
              process.env.CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC,
            CRAWLER_ALLOWED_INTERNAL_HOSTNAMES:
              process.env.CRAWLER_ALLOWED_INTERNAL_HOSTNAMES,
            CRAWLER_HTTP_PROXY: runProxy.httpProxy,
            CRAWLER_HTTPS_PROXY: runProxy.httpsProxy,
            CRAWLER_NO_PROXY: runProxy.noProxy?.join(","),
            ...getSiteEnv(url),
          }),
        })(cmd, args);

        if (result.isCanceled) {
          throw new Error(
            `[Crawler][${jobId}] Parse subprocess was cancelled (job aborted)`,
          );
        }

        if (result.exitCode !== 0) {
          // Check for OOM: SIGKILL (137) from OS killer, SIGABRT from V8,
          // or V8's "heap out of memory" fatal error message in stderr
          const isOom =
            result.exitCode === 137 ||
            result.signal === "SIGKILL" ||
            result.signal === "SIGABRT";
          const reason = isOom
            ? `OOM killed (exit code ${result.exitCode}). Consider increasing CRAWLER_PARSER_MEM_LIMIT_MB (currently ${serverConfig.crawler.parserMemLimitMb}MB).`
            : `exited with code ${result.exitCode}${result.signal ? ` (signal: ${result.signal})` : ""}`;

          // Try to parse structured error from stdout
          if (result.stdout) {
            let errorOutput: ParseSubprocessError | null = null;
            try {
              errorOutput = parseSubprocessErrorSchema.parse(
                JSON.parse(result.stdout),
              );
            } catch {
              // stdout wasn't valid JSON error, fall through
            }

            if (errorOutput?.error) {
              throw new Error(
                `[Crawler][${jobId}] Parse subprocess ${reason}: ${errorOutput.error}`,
              );
            }
          }

          throw new Error(`[Crawler][${jobId}] Parse subprocess ${reason}`);
        }

        if (!result.stdout) {
          throw new Error(
            `[Crawler][${jobId}] Parse subprocess produced no output`,
          );
        }

        const output = parseSubprocessIpcOutputSchema.parse(
          JSON.parse(result.stdout),
        );
        const readableContent = output.readableContentInFile
          ? { content: await fs.readFile(readableContentPath, "utf8") }
          : output.readableContent;
        logger.info(
          `[Crawler][${jobId}] Parse subprocess completed successfully.`,
        );

        return {
          metadata: output.metadata,
          readableContent,
          contentProvidedByAdapter: output.contentProvidedByAdapter,
          contentIsFallback: output.contentIsFallback,
          readerViewAssessment: output.readerViewAssessment,
        };
      } finally {
        await tryCatch(fs.rm(tmpDir, { recursive: true, force: true }));
      }
    },
  );
}
