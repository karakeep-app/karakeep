import { z } from "zod";

import serverConfig from "@karakeep/shared/config";

import type { CrawlContext } from "./common";
import {
  canShareWithWayback,
  closeResponseBody,
  fetchWithProxy,
} from "../../network";
import { normalizeContentType } from "../utils/crawlerUtils";
import {
  extractHtmlTitle,
  isChallengePageTitle,
  isLikelyChallengePage,
} from "../utils/html/interstitials";
import { runParseSubprocess } from "../utils/html/parseSubprocess";
import { decodeHtml } from "./decodeHtml";

const availability = z.object({
  archived_snapshots: z.object({
    closest: z.object({
      available: z.literal(true),
      status: z.literal("200"),
      timestamp: z.string().regex(/^\d{14}$/),
      url: z.string(),
    }),
  }),
});

let cooldownUntil = 0;

async function request(ctx: CrawlContext, url: URL, size: number) {
  const response = await fetchWithProxy(
    url.href,
    {
      signal: AbortSignal.any([ctx.abortSignal, AbortSignal.timeout(10_000)]),
      size,
      // An exact capture needs no redirects. Don't follow one out of raw replay.
      maxRedirects: 0,
    },
    ctx.runProxy,
  );
  if (response.status === 429) {
    cooldownUntil = Date.now() + 5 * 60_000;
    ctx.log.warn(
      "Wayback rate limited the crawler. Pausing lookups for five minutes.",
    );
  }
  if (response.status !== 200) {
    closeResponseBody(response);
    return null;
  }
  return response;
}

/** Look up a successful capture near the original save date, including for imports. */
export async function fetchWayback(ctx: CrawlContext, createdAt: Date) {
  if (Date.now() < cooldownUntil) {
    return null;
  }
  const original = new URL(ctx.url);
  if (!(await canShareWithWayback(original))) {
    return null;
  }
  original.hash = "";
  const { waybackUrl } = serverConfig.crawler;
  const lookup = new URL(
    "/wayback/available",
    waybackUrl ?? "https://archive.org",
  );
  lookup.searchParams.set("url", original.href);
  lookup.searchParams.set(
    "timestamp",
    createdAt.toISOString().slice(0, 19).replace(/\D/g, ""),
  );
  const response = await request(ctx, lookup, 64 * 1024);
  if (!response) {
    return null;
  }
  const result = availability.safeParse(await response.json());
  if (!result.success) {
    return null;
  }

  // The capture can differ from the bookmark (e.g. http upgraded to https).
  // Only use its path on our fixed replay origin. id_ requests the original
  // bytes without the Wayback toolbar or rewritten links.
  const { url, timestamp } = result.data.archived_snapshots.closest;
  const capture = new URL(url);
  const replayBase = new URL(waybackUrl ?? "https://web.archive.org");
  const prefix = `/web/${timestamp}/`;
  if (
    (capture.host !== "web.archive.org" &&
      capture.origin !== replayBase.origin) ||
    !capture.pathname.startsWith(prefix)
  ) {
    return null;
  }
  const replay = new URL(
    `/web/${timestamp}id_/${capture.pathname.slice(prefix.length)}`,
    replayBase,
  );
  replay.search = capture.search;
  const page = await request(
    ctx,
    replay,
    serverConfig.maxAssetSizeMb * 1024 * 1024,
  );
  if (!page) {
    return null;
  }
  const type = page.headers.get("content-type");
  if (
    !page.headers.has("memento-datetime") ||
    normalizeContentType(type) !== "text/html"
  ) {
    closeResponseBody(page);
    return null;
  }

  const htmlContent = decodeHtml(
    new Uint8Array(await page.arrayBuffer()),
    type,
  );
  if (
    isLikelyChallengePage({ title: extractHtmlTitle(htmlContent), htmlContent })
  ) {
    return null;
  }
  const parsed = await runParseSubprocess(
    htmlContent,
    ctx.url,
    ctx.jobId,
    ctx.abortSignal,
    ctx.runProxy,
    { offline: true },
  );
  return parsed.readableContent?.content.trim() &&
    !isChallengePageTitle(parsed.metadata.title)
    ? parsed
    : null;
}
