// The client of a remote sandbox (see ../sandbox/server.ts): a Crawler that
// has the remote sandbox do the work and streams back the results. Used by
// the crawler worker when SANDBOX_REMOTE_URL is set.

import { createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import type { MultipartPart } from "@remix-run/multipart-parser";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import type { CrawlContext, CrawlPageResult, Crawler } from "./common";
import type { SandboxEndpoint } from "../sandbox/client";
import { readJsonPart, readParts, unexpectedPart } from "../sandbox/protocol";
import { bodyStream, postToSandbox, SandboxError } from "../sandbox/client";
import { downloadBanner, isDataUriTooLarge, readBanner } from "./banner";

/** POSTs the request to the remote sandbox. Throws on an error status. */
async function request(
  endpoint: SandboxEndpoint,
  ctx: CrawlContext,
  params: Record<string, unknown>,
  {
    html,
    signal = ctx.abortSignal,
  }: { html?: string; signal?: AbortSignal } = {},
): Promise<Response> {
  const { jobId, bookmarkId, userId, runProxy, browserCrawlingEnabled } = ctx;
  return postToSandbox(
    endpoint,
    {
      ctx: {
        jobId,
        bookmarkId,
        userId,
        url: ctx.url,
        runProxy,
        browserCrawlingEnabled,
      },
      ...params,
    },
    { html, signal },
  );
}

/** Returns the next part, throwing if there's none. */
async function nextPart(
  parts: AsyncGenerator<MultipartPart>,
): Promise<MultipartPart> {
  const { value, done } = await parts.next();
  if (done) {
    throw new Error("The remote sandbox's response ended unexpectedly");
  }
  return value;
}

export const remoteCrawler: Crawler = {
  init: async () => {
    logger.info(
      `[Crawler] Using the remote sandbox at ${serverConfig.sandbox.url}`,
    );
  },

  getContentTypeAndMetadata: async (ctx, opts) => {
    const { log } = ctx;
    // Lets the metadata reader drop the connection once it's done with it.
    const requestAbort = new AbortController();
    try {
      const parts = readParts(
        await request(
          "probe-url",
          ctx,
          { skipMetadataExtraction: opts?.skipMetadataExtraction },
          { signal: AbortSignal.any([ctx.abortSignal, requestAbort.signal]) },
        ),
      );
      const { contentType } = readJsonPart(
        await nextPart(parts),
        "contentType",
      );
      log.info(
        `Content-type for the url as determined by the remote sandbox is "${contentType}"`,
      );
      // Like the local probe, the metadata promise never rejects.
      const metadata = (async () => {
        try {
          return readJsonPart(await nextPart(parts), "metadata");
        } catch (e) {
          log.warn(
            `Failed to get the page metadata from the remote sandbox: ${e}`,
          );
          return null;
        } finally {
          requestAbort.abort();
        }
      })();
      return { contentType, metadata };
    } catch (e) {
      requestAbort.abort();
      log.error(
        `Failed to determine the content-type using the remote sandbox: ${e}`,
      );
      return { contentType: null, metadata: Promise.resolve(null) };
    }
  },

  fetchPage: async (ctx, opts) => {
    const { precrawledHtml, ...params } = opts;
    const parts = readParts(
      await request("fetch-page", ctx, params, { html: precrawledHtml }),
    );
    const page: CrawlPageResult = {
      htmlContent: precrawledHtml ?? "",
      screenshot: undefined,
      pdf: undefined,
      ...readJsonPart(await nextPart(parts), "page"),
    };
    // The captures (html, screenshot, pdf) follow, up to "capturesEnd".
    for (;;) {
      const part = await nextPart(parts);
      if (part.name === "html") {
        page.htmlContent = Buffer.concat(part.content).toString("utf8");
      } else if (part.name === "screenshot" || part.name === "pdf") {
        page[part.name] = Buffer.concat(part.content);
      } else if (part.name === "capturesEnd" || part.name === "parsed") {
        // A sandbox older than "capturesEnd" sends "parsed" straight away.
        const parsed = (async () => {
          const last = part.name === "parsed" ? part : await nextPart(parts);
          const result = readJsonPart(last, "parsed");
          const end = await parts.next();
          if (!end.done) {
            throw unexpectedPart(end.value);
          }
          return result;
        })();
        // The caller sees the failure when it awaits parsed.
        parsed.catch(() => undefined);
        return { ...page, parsed };
      } else {
        throw unexpectedPart(part);
      }
    }
  },

  fetchAsset: async (ctx, url, fileType) => {
    const response = await request("fetch-asset", ctx, { url, fileType });
    return {
      contentType: response.headers.get("content-type") ?? "",
      body: bodyStream(response),
    };
  },

  fetchBanner: async (ctx, url) => {
    // Don't ship a data URI to the sandbox only for it to be rejected there.
    if (url.startsWith("data:") && isDataUriTooLarge(ctx, url)) {
      return null;
    }
    let response;
    try {
      response = await request("fetch-banner", ctx, { url });
    } catch (e) {
      if (!(e instanceof SandboxError && e.status === 404)) {
        throw e;
      }
      ctx.log.warn(
        "The remote sandbox predates /fetch-banner, storing the banner without downscaling it. Upgrade the sandbox to downscale banners.",
      );
      return downloadBanner(ctx, url, remoteCrawler.fetchAsset);
    }
    if (response.status === 204) {
      return null;
    }
    return {
      // The sandbox's MAX_ASSET_SIZE_MB can be higher than the worker's.
      image: await readBanner(ctx, bodyStream(response)),
      contentType: response.headers.get("content-type") ?? "",
    };
  },

  archivePage: async (ctx, html, url, assetPath) => {
    try {
      const response = await request("archive-page", ctx, { url }, { html });
      await pipeline(bodyStream(response), createWriteStream(assetPath));
      return { failed: false };
    } catch (e) {
      return {
        failed: true,
        shortMessage: e instanceof Error ? e.message : String(e),
      };
    }
  },
};
