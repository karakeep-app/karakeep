// Fetches and parses feeds on this machine. Used by the feed worker, and by
// the remote sandbox on behalf of feed workers configured with
// SANDBOX_REMOTE_URL.

import serverConfig from "@karakeep/shared/config";

import type { FeedFetcher } from "./common";
import { fetchWithProxy } from "../../network";
import { parseFeedItems } from "../utils/feedParser";

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export const localFeedFetcher: FeedFetcher = {
  fetch: async ({ url, abortSignal }) => {
    let response;
    try {
      response = await fetchWithProxy(url, {
        // Also covers the DNS lookup, which can take several seconds when the
        // resolver has to retry. Must stay below FEED_JOB_TIMEOUT_SEC.
        signal: AbortSignal.any([abortSignal, AbortSignal.timeout(15_000)]),
        size: serverConfig.maxAssetSizeMb * 1024 * 1024,
        headers: {
          "User-Agent": "Karakeep-RSS/1.0 (+https://karakeep.com)",
          Accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
        },
      });
    } catch (e) {
      // Stopped with the job, which says nothing about the feed.
      abortSignal.throwIfAborted();
      return {
        status: "failed",
        reason: `Failed to fetch the feed: ${errorMessage(e)}`,
      };
    }

    if (response.status !== 200) {
      return {
        status: "failed",
        reason: `The feed returned a non-success status: ${response.status}`,
        statusCode: response.status,
      };
    }
    const contentType = response.headers.get("content-type");
    if (!contentType || !contentType.includes("xml")) {
      return {
        status: "failed",
        reason: `The feed is not a valid RSS feed (content type: ${contentType})`,
        statusCode: response.status,
      };
    }

    let xmlData;
    try {
      xmlData = await response.text();
    } catch (e) {
      abortSignal.throwIfAborted();
      return {
        status: "failed",
        reason: `Failed to read the feed: ${errorMessage(e)}`,
        statusCode: response.status,
      };
    }

    try {
      return {
        status: "fetched",
        items: await parseFeedItems(xmlData),
        statusCode: response.status,
      };
    } catch (e) {
      return {
        status: "failed",
        reason: `Failed to parse the feed: ${errorMessage(e)}`,
        statusCode: response.status,
      };
    }
  },
};
