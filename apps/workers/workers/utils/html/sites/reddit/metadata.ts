import type { CheerioAPI } from "cheerio";
import { load } from "cheerio";
import { decode as decodeHtmlEntities } from "html-entities";
import { z } from "zod";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { closeResponseBody, fetchWithProxy } from "../../../../../network";
import type {
  MetadataPage,
  MetadataRule,
  MetadataRules,
} from "../../extractMetadata";
import type { FallbackContent } from "../types";
import {
  getRedditWallDestination,
  isRedditHost,
  isRedditWallUrl,
} from "./wall";

/**
 * Metadata rules for Reddit posts, and the content the site adapter provides
 * for them.
 *
 * Post data (title, author, body, top comments, images) comes from, in order:
 * the Reddit API (when REDDIT_CLIENT_ID/SECRET are configured), the
 * <shreddit-post> markup in the crawled page, or an anonymous fetch of the
 * rendered post page (solving Reddit's JS challenge). Reddit blocks the
 * anonymous `.json` endpoints, so those are not used.
 *
 * Reddit posts often have no `og:image`, and the first image on the page is
 * typically the profile picture of the author, so these rules look for the
 * post's own images, hosted on redd.it.
 */

const redditPreviewImageSchema = z.object({
  source: z.object({ url: z.string().optional() }).optional(),
  resolutions: z.array(z.object({ url: z.string().optional() })).optional(),
});

const redditMediaMetadataItemSchema = z.object({
  // Animated images have `gif` rather than `u`.
  s: z
    .object({ u: z.string().optional(), gif: z.string().optional() })
    .optional(),
  p: z.array(z.object({ u: z.string().optional() })).optional(),
});

const redditPostSchema = z.object({
  title: z.string().optional(),
  preview: z
    .object({ images: z.array(redditPreviewImageSchema).optional() })
    .optional(),
  url_overridden_by_dest: z.string().optional(),
  url: z.string().optional(),
  thumbnail: z.string().optional(),
  media_metadata: z
    .record(z.string(), redditMediaMetadataItemSchema)
    .optional(),
  // The order of a gallery's images, whose URLs are in media_metadata.
  gallery_data: z
    .object({ items: z.array(z.object({ media_id: z.string() })).optional() })
    .nullish(),
  author: z.string().optional(),
  created_utc: z.number().optional(),
  selftext: z.string().nullish(),
  selftext_html: z.string().nullish(),
  num_comments: z.number().nullish(),
  subreddit_name_prefixed: z.string().optional(),
});

type RedditPostData = z.infer<typeof redditPostSchema>;

// Comment children (kind "t1") carry different fields than the post; extend the
// post schema (all-optional) so a single schema parses both listings.
const redditChildDataSchema = redditPostSchema.extend({
  body: z.string().nullish(),
  body_html: z.string().nullish(),
  score: z.number().nullish(),
});

const redditResponseSchema = z.array(
  z.object({
    data: z.object({
      children: z
        .array(
          z.object({
            kind: z.string().optional(),
            data: redditChildDataSchema,
          }),
        )
        .optional(),
    }),
  }),
);

interface RedditComment {
  author?: string;
  // Plain text of the comment.
  body?: string;
  // Ready-to-use HTML of the comment (already entity-decoded).
  bodyHtml?: string;
  score: number;
}

interface ShredditExtraction {
  title?: string;
  author?: string;
  subredditPrefixed?: string;
  createdUtc?: number;
  bodyHtml: string;
  images: string[];
  comments: RedditComment[];
  incomplete: boolean;
}

interface RedditFetchResult {
  fetched: boolean;
  // Where the post was read from, for the log.
  source?: string;
  post?: RedditPostData;
  // Ready-to-use HTML of the post body (already entity-decoded).
  bodyHtml?: string;
  // The post's own images: all of a gallery's in order, else its one picture.
  images?: string[];
  comments?: RedditComment[];
  // Reddit counts comments but served none to read, and there's only a title.
  incomplete?: boolean;
}

const REDDIT_CACHE_TTL_MS = 60 * 1000; // 1 minute TTL to avoid stale data

interface RedditCacheEntry {
  expiresAt: number;
  promise: Promise<RedditFetchResult>;
}

const redditJsonCache = new Map<string, RedditCacheEntry>();

// Post title read from the crawled DOM, kept per post so the content provider
// (which only receives the URL) can still apply the no-banner guard.
const redditDomTitles = new Map<string, string>();

const purgeExpiredCacheEntries = (now: number) => {
  for (const [key, entry] of redditJsonCache.entries()) {
    if (entry.expiresAt <= now) {
      redditJsonCache.delete(key);
      redditDomTitles.delete(key);
    }
  }
};

const decodeRedditUrl = (url?: string): string | undefined => {
  if (!url) {
    return undefined;
  }
  const decoded = decodeHtmlEntities(url);
  return decoded || undefined;
};

let redditAccessToken: string | null = null;
let redditAccessTokenExpiresAt = 0;
let redditAccessTokenPromise: Promise<string | null> | null = null;

const getRedditAccessToken = async (
  signal: AbortSignal,
): Promise<string | null> => {
  const { clientId, clientSecret } = serverConfig.reddit;
  if (!clientId || !clientSecret) {
    return null;
  }

  const now = Date.now();
  if (redditAccessToken && redditAccessTokenExpiresAt > now) {
    return redditAccessToken;
  }

  if (redditAccessTokenPromise) {
    return redditAccessTokenPromise;
  }

  redditAccessTokenPromise = (async () => {
    try {
      const response = await fetchWithProxy(
        "https://www.reddit.com/api/v1/access_token",
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
            "User-Agent": "KarakeepBot/1.0",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: "grant_type=client_credentials",
          signal,
        },
      );

      if (!response.ok) {
        logger.warn(
          `[Reddit] Failed to obtain access token: ${response.status}`,
        );
        return null;
      }

      const data = (await response.json()) as {
        access_token: string;
        expires_in: number;
      };
      if (!data.access_token) {
        return null;
      }

      redditAccessToken = data.access_token;
      // Expire 5 minutes before the actual expiration to be safe
      redditAccessTokenExpiresAt =
        now + Math.max(0, data.expires_in - 300) * 1000;
      return redditAccessToken;
    } catch (error) {
      logger.warn("[Reddit] Error obtaining access token", error);
      return null;
    } finally {
      redditAccessTokenPromise = null;
    }
  })();

  return redditAccessTokenPromise;
};

// Always request the post itself (not the bookmarked permalink), so a comment
// permalink returns the same post + top-level top comments as the post URL.
// raw_json is deliberately not set: selftext_html/body_html stay entity-encoded
// and are decoded once when the response is parsed.
const buildOauthJsonUrl = (postId: string): string =>
  `https://oauth.reddit.com/comments/${postId}.json?sort=top&limit=25&depth=1`;

// Anonymous Reddit crawling (no OAuth credentials): Reddit serves a lightweight
// "please wait" JS challenge to cold requests. The page embeds
// (async e=>e+e)("<seed>") so the solution is just the seed repeated twice.
// Submitting the hidden form (GET) answers with a 301 to the canonical URL and
// sets the clearance cookies (token_v2, loid, ...) on that redirect hop. Only
// the final, rendered page has the content, so cookies must be captured from
// every hop. Implemented against fetchWithProxy (node-fetch, no cookie jar) in
// manual-redirect mode so each hop still goes through its SSRF validation.
// Technique: https://gist.github.com/Richard-Weiss/00b9cfdbd8d94ab22430d8859587db5d
const REDDIT_BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:149.0) Gecko/20100101 Firefox/149.0";
const REDDIT_HTML_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const MAX_REDDIT_HOPS = 5;

type FetchResponse = Awaited<ReturnType<typeof fetchWithProxy>>;
type CookieJar = Map<string, string>;

const storeSetCookies = (response: FetchResponse, jar: CookieJar): void => {
  const headers = response.headers as unknown as {
    raw?: () => Record<string, string[]>;
  };
  const list =
    typeof headers.raw === "function"
      ? (headers.raw()["set-cookie"] ?? [])
      : [];
  for (const setCookie of list) {
    const [pair, ...attributes] = setCookie.split(";");
    const eq = pair.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const domain = attributes
      .map((attribute) => attribute.trim().split("="))
      .find(([key]) => key?.toLowerCase() === "domain")?.[1]
      ?.replace(/^\./, "")
      .toLowerCase();
    if (domain && domain !== "reddit.com" && domain !== REDDIT_HOST) {
      // Not a cookie for the host we are talking to.
      continue;
    }
    const expired = attributes.some(
      (attribute) => attribute.trim().toLowerCase() === "max-age=0",
    );
    if (!value || expired) {
      // Reddit deletes cookies (e.g. `theme`) by sending them back empty.
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
};

const cookieHeader = (jar: CookieJar): string =>
  Array.from(jar.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");

const isRedirectStatus = (status: number): boolean =>
  status === 301 ||
  status === 302 ||
  status === 303 ||
  status === 307 ||
  status === 308;

// The anonymous flow talks to one origin only. Cookies are kept per request
// chain, not per host, so every hop (the first included) has to be HTTPS on
// this host before anything is sent to it or accepted from it.
const REDDIT_HOST = "www.reddit.com";

const isAllowedRedditUrl = (url: URL): boolean =>
  url.protocol === "https:" &&
  url.hostname === REDDIT_HOST &&
  url.port === "" &&
  !url.username &&
  !url.password;

// Deadlines inside the parse subprocess's budget (CRAWLER_PARSE_TIMEOUT_SEC,
// 60s by default), so a stalled Reddit endpoint falls back to what the crawled
// page holds instead of getting the whole parse killed.
const REDDIT_OAUTH_DEADLINE_MS = 10_000;
const REDDIT_ANONYMOUS_DEADLINE_MS = 25_000;
// Upper bound on a rendered post page we are willing to buffer.
const MAX_REDDIT_HTML_BYTES = 10 * 1024 * 1024;

// Runs `run` with a signal that aborts after `ms`, and gives up on it then
// even if it does not honour the signal.
const withDeadline = async <T>(
  ms: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Reddit request timed out after ${ms}ms`);
      controller.abort(error);
      reject(error);
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
};

// GET with a browser-like fingerprint, following redirects manually so that
// Set-Cookie headers from intermediate hops are captured and replayed.
// The first URL must be on the allowed origin (it throws otherwise); a redirect
// elsewhere is not followed (the redirect response is returned), so the cookie
// jar never leaks to another origin. Redirect bodies are discarded unread, and
// the body of the final response is capped at MAX_REDDIT_HTML_BYTES. With
// `omitCookiesOnFirstHop` the first request is sent without a Cookie header
// (later hops use the jar).
const browserGet = async (
  url: string,
  accept: string,
  jar: CookieJar,
  signal: AbortSignal,
  { omitCookiesOnFirstHop = false }: { omitCookiesOnFirstHop?: boolean } = {},
): Promise<FetchResponse> => {
  let currentUrl = url;
  if (!isAllowedRedditUrl(new URL(url))) {
    throw new Error(
      `Refusing to request ${url}: not ${REDDIT_HOST} over HTTPS`,
    );
  }
  for (let hop = 0; ; hop++) {
    const headers: Record<string, string> = {
      "User-Agent": REDDIT_BROWSER_UA,
      Accept: accept,
      "Accept-Language": "en-US,en;q=0.5",
    };
    const cookie = cookieHeader(jar);
    if (cookie && !(omitCookiesOnFirstHop && hop === 0)) {
      headers["Cookie"] = cookie;
    }
    const response = await fetchWithProxy(currentUrl, {
      headers,
      redirect: "manual",
      signal,
      size: MAX_REDDIT_HTML_BYTES,
    });
    storeSetCookies(response, jar);

    const location = response.headers.get("location");
    if (!isRedirectStatus(response.status) || !location) {
      return response;
    }
    const nextUrl = new URL(location, currentUrl);
    if (hop >= MAX_REDDIT_HOPS || !isAllowedRedditUrl(nextUrl)) {
      return response;
    }
    // Release the connection before following the redirect.
    closeResponseBody(response);
    currentUrl = nextUrl.toString();
  }
};

interface RedditChallenge {
  submitUrl: string;
}

// Parses the JS challenge page. Reddit renamed the hidden token field from
// `token` to `jsc_token` (~2026-09), so accept either and send the token back
// under whichever name the form used.
export const parseRedditChallenge = (
  html: string,
  baseUrl = "https://www.reddit.com/",
): RedditChallenge | undefined => {
  const seed = /\(async\s*\(?(\w+)\)?\s*=>\s*\1\s*\+\s*\1\)\("([^"]+)"\)/.exec(
    html,
  );
  if (!seed) {
    return undefined;
  }
  const $ = load(html);
  const form = $("form")
    .filter((_, el) => $(el).find('input[name="js_challenge"]').length > 0)
    .first();
  const action = form.attr("action");
  const tokenInput = form
    .find('input[name="jsc_token"], input[name="token"]')
    .first();
  const tokenName = tokenInput.attr("name");
  const tokenValue = tokenInput.attr("value");
  if (!action || !tokenName || !tokenValue) {
    // Not a solvable challenge page (or the format changed).
    return undefined;
  }
  const params = new URLSearchParams({
    solution: seed[2] + seed[2],
    js_challenge: "1",
    [tokenName]: tokenValue,
    jsc_orig_r: form.find('input[name="jsc_orig_r"]').attr("value") ?? "",
  });
  // action may be a relative path, absolute URL, or protocol-relative URL;
  // resolve against the page URL so we never build a malformed submit URL.
  const submitUrl = new URL(action, baseUrl);
  submitUrl.search = params.toString();
  return { submitUrl: submitUrl.toString() };
};

// Submits the challenge form and returns the final response of the submit
// chain. The submit must carry NO Cookie header: the warmup response sets
// `edgebucket`, and echoing it back makes Reddit answer 403 instead of issuing
// token_v2. The submit either 301s to the canonical URL (cookies are set on
// that hop) or answers 200 directly with the cookies and the rendered page, so
// callers must handle both.
const solveRedditChallenge = async (
  html: string,
  jar: CookieJar,
  signal: AbortSignal,
  baseUrl?: string,
): Promise<FetchResponse | undefined> => {
  const challenge = parseRedditChallenge(html, baseUrl);
  if (!challenge) {
    return undefined;
  }
  try {
    return await browserGet(
      challenge.submitUrl,
      REDDIT_HTML_ACCEPT,
      jar,
      signal,
      { omitCookiesOnFirstHop: true },
    );
  } catch (error) {
    logger.warn("[Reddit] Failed to submit Reddit challenge", error);
    return undefined;
  }
};

// Authenticated path (OAuth client credentials). Returns undefined when there
// are no credentials or the request did not succeed, in which case the caller
// falls back to anonymous crawling.
const fetchRedditOauthJson = async (
  postId: string,
  accessToken: string | null,
  signal: AbortSignal,
): Promise<FetchResponse | undefined> => {
  if (!accessToken) {
    return undefined;
  }
  const response = await fetchWithProxy(buildOauthJsonUrl(postId), {
    headers: {
      accept: "application/json",
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "KarakeepBot/1.0",
    },
    signal,
  });
  if (response.ok) {
    return response;
  }
  // Any non-OK OAuth response falls through to the anonymous path, which works
  // without credentials and may succeed even when OAuth does not (e.g. a 429
  // rate limit or a transient 5xx from oauth.reddit.com). Only drop the cached
  // token on an auth failure (401/403, i.e. revoked, early-expired, or
  // insufficient scope) - a rate limit or server error does not mean the token
  // is invalid, so keep it for later requests.
  logger.warn(
    `[Reddit] OAuth request failed (${response.status}); falling back to anonymous crawling`,
  );
  if (response.status === 401 || response.status === 403) {
    redditAccessToken = null;
    redditAccessTokenExpiresAt = 0;
  }
  return undefined;
};

const REDDIT_BLOCKED_MARKER = /blocked by network security/i;

// A post's path, up to its id: /r/<sub>/comments/<id>, the same under a user's
// profile, /comments/<id> or /gallery/<id>. Anchored, as a subreddit can also be
// called "comments" or "gallery".
const REDDIT_POST_PATH =
  /^\/(?:(?:r|u|user)\/[^/]+\/)?(?:comments|gallery)\/([a-z0-9]+)(?:\/|$)/i;

// Returns the (lower-case) post id of a Reddit post URL (slug, slugless,
// comment permalink, gallery, with query or fragment), or undefined for any
// other URL (subreddit, profile, home feed, share link, non-Reddit hosts, ...).
export const extractRedditPostId = (url: string): string | undefined => {
  try {
    const urlObj = new URL(url);
    if (!isRedditHost(urlObj.hostname)) {
      return undefined;
    }
    const match = REDDIT_POST_PATH.exec(urlObj.pathname);
    return match ? match[1].toLowerCase() : undefined;
  } catch {
    return undefined;
  }
};

// Share links (/r/<sub>/s/<share> or /s/<share>) carry no post id: Reddit
// redirects them to the post, which only the crawled page tells us.
const isRedditShareUrl = (url: string): boolean => {
  try {
    const urlObj = new URL(url);
    return (
      isRedditHost(urlObj.hostname) &&
      /^\/(?:r\/[^/]+\/)?s\/[^/]+/i.test(urlObj.pathname)
    );
  } catch {
    return false;
  }
};

// The post a crawled Reddit page is about: its canonical URL, else the only
// <shreddit-post> it holds. Pages that show several posts (feeds, a post with
// recommendations but no canonical URL) don't identify one.
const extractDomPostId = ($: CheerioAPI): string | undefined => {
  const canonical =
    $('link[rel="canonical"]').first().attr("href") ??
    $('meta[property="og:url"]').first().attr("content");
  const fromCanonical = canonical ? extractRedditPostId(canonical) : undefined;
  if (fromCanonical) {
    return fromCanonical;
  }
  const ids = new Set(
    $("shreddit-post")
      .map((_, el) => /^t3_([a-z0-9]+)$/i.exec($(el).attr("id") ?? "")?.[1])
      .get()
      .map((id) => id.toLowerCase()),
  );
  return ids.size === 1 ? [...ids][0] : undefined;
};

// Post ids of share links resolved from the crawled DOM, so the content
// provider (which only receives the URL) finds the same post.
const shareLinkPostIds = new Map<string, string>();

const resolveRedditPostId = (
  url: string,
  htmlDom?: CheerioAPI,
): string | undefined => {
  if (isRedditWallUrl(url)) {
    // Reddit sent the browser to its login wall; the page it was after is in
    // the URL (and only there: the wall page itself says nothing about it).
    const dest = getRedditWallDestination(url);
    return dest ? extractRedditPostId(dest) : undefined;
  }
  const postId = extractRedditPostId(url);
  if (postId || !isRedditShareUrl(url)) {
    return postId;
  }
  const known = shareLinkPostIds.get(url);
  if (known || !htmlDom) {
    return known;
  }
  const fromDom = extractDomPostId(htmlDom);
  if (fromDom) {
    shareLinkPostIds.set(url, fromDom);
  }
  return fromDom;
};

// Reduces any Reddit post URL to the canonical
// https://www.reddit.com/comments/<id>/ form. That URL redirects to the slug
// URL and works as the challenge target.
export const normalizeRedditPostUrl = (url: string): string | undefined => {
  const postId = extractRedditPostId(url);
  return postId ? `https://www.reddit.com/comments/${postId}/` : undefined;
};

// Fetches the rendered post page anonymously: GET (collecting cookies), solve
// the JS challenge if one is served, and extract the requested post from the
// final page. A page that has the post is used whatever else it says; only a
// page without it is checked for Reddit's block page.
const fetchRedditPostPage = async (
  postId: string,
  signal: AbortSignal,
): Promise<RedditFetchResult | undefined> => {
  const postUrl = `https://${REDDIT_HOST}/comments/${postId}/`;
  const jar: CookieJar = new Map();
  const warmup = await browserGet(postUrl, REDDIT_HTML_ACCEPT, jar, signal);
  let html = await warmup.text();
  const fromWarmup = extractFromShreddit(load(html), postId);
  if (fromWarmup) {
    return shredditToFetchResult(fromWarmup, "an anonymous request");
  }
  if (REDDIT_BLOCKED_MARKER.test(html)) {
    return undefined;
  }

  const solved = await solveRedditChallenge(html, jar, signal, postUrl);
  if (!solved) {
    return undefined;
  }
  html = await solved.text();
  const source = "an anonymous request that solved Reddit's challenge";
  const fromSolved = extractFromShreddit(load(html), postId);
  if (fromSolved) {
    return shredditToFetchResult(fromSolved, source);
  }
  if (REDDIT_BLOCKED_MARKER.test(html) || jar.size === 0) {
    return undefined;
  }
  // The submit did not land on the rendered page (e.g. it only set the
  // clearance cookies); request the page again with them.
  const page = await browserGet(postUrl, REDDIT_HTML_ACCEPT, jar, signal);
  const fromPage = extractFromShreddit(load(await page.text()), postId);
  return fromPage && shredditToFetchResult(fromPage, source);
};

const extractMediaUrl = (
  item?: z.infer<typeof redditMediaMetadataItemSchema>,
): string | undefined =>
  decodeRedditUrl(item?.s?.u) ??
  decodeRedditUrl(item?.s?.gif) ??
  decodeRedditUrl(item?.p?.[0]?.u);

// Hosts that serve still images. Not every redd.it host does: v.redd.it serves
// videos, which must not stand in for a post's thumbnail.
const REDDIT_IMAGE_HOSTS = new Set([
  "i.redd.it",
  "preview.redd.it",
  "external-preview.redd.it",
]);

const isRedditImageHost = (urlCandidate: string): boolean => {
  try {
    return REDDIT_IMAGE_HOSTS.has(new URL(urlCandidate).hostname);
  } catch {
    return false;
  }
};

const extractImageFromPost = (post: RedditPostData): string | undefined => {
  const previewImage = post.preview?.images?.[0];
  const previewUrl =
    decodeRedditUrl(previewImage?.source?.url) ??
    decodeRedditUrl(previewImage?.resolutions?.[0]?.url);
  if (previewUrl) {
    return previewUrl;
  }

  const mediaUrl = extractMediaUrl(Object.values(post.media_metadata ?? {})[0]);
  if (mediaUrl) {
    return mediaUrl;
  }

  const directUrl =
    decodeRedditUrl(post.url_overridden_by_dest) ??
    decodeRedditUrl(post.url) ??
    decodeRedditUrl(post.thumbnail);

  if (directUrl && isRedditImageHost(directUrl)) {
    return directUrl;
  }

  return undefined;
};

const extractImagesFromPost = (post: RedditPostData): string[] => {
  // Images that Reddit failed to process have no URL.
  const gallery = (post.gallery_data?.items ?? []).flatMap(
    ({ media_id }) => extractMediaUrl(post.media_metadata?.[media_id]) ?? [],
  );
  if (gallery.length > 0) {
    return gallery;
  }
  const image = extractImageFromPost(post);
  return image ? [image] : [];
};

const extractTitleFromPost = (post: RedditPostData): string | undefined =>
  post.title?.trim() || undefined;

const extractAuthorFromPost = (post: RedditPostData): string | undefined =>
  post.author?.trim() || undefined;

const extractDateFromPost = (post: RedditPostData): string | undefined => {
  if (!post.created_utc) {
    return undefined;
  }
  const date = new Date(post.created_utc * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

const extractPublisherFromPost = (post: RedditPostData): string | undefined =>
  post.subreddit_name_prefixed?.trim() || "Reddit";

const REDDIT_LOGO_URL =
  "https://www.redditstatic.com/desktop2x/img/favicon/android-icon-192x192.png";

const fallbackDomImage = ($: CheerioAPI): string | undefined => {
  // 'preview' subdomain images are more likely to be what we're after
  // but it could be in the 'i' subdomain.
  // returns undefined if neither exists
  const previewImages = $('img[src*="preview.redd.it"]')
    .map((_, el) => $(el).attr("src"))
    .get();
  const iImages = $('img[src*="i.redd.it"]')
    .map((_, el) => $(el).attr("src"))
    .get();
  return previewImages[0] || iImages[0];
};

// Only a title that belongs to the requested post: pages also show other posts
// (recommendations, feeds), whose titles must never become the bookmark's.
const fallbackDomTitle = (
  $: CheerioAPI,
  postId: string,
): string | undefined => {
  const postTitle = $("shreddit-post[post-title]")
    .filter((_, el) => $(el).attr("id")?.toLowerCase() === `t3_${postId}`)
    .first()
    .attr("post-title")
    ?.trim();
  if (postTitle) {
    return postTitle;
  }
  if (extractDomPostId($) !== postId) {
    return undefined;
  }
  return $("shreddit-title[title]").first().attr("title")?.trim() || undefined;
};

// Number of top-level comments (by score) to fold into the readable content.
// Many Reddit posts have an empty body (link/discussion posts), so the useful
// context lives in the comments; including them gives the reader view and the
// tagger real content to work with. Output HTML is sanitized downstream.
const MAX_REDDIT_COMMENTS = 10;

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const escapeAttr = (value: string): string =>
  escapeHtml(value).replace(/"/g, "&quot;");

// The post's pictures for the readable content, which otherwise only has text.
// A single one is left out when the body already has images, as it's usually one
// of them. A gallery's never are: any image in its body is something else, such
// as an emoji.
const buildMediaHtml = (
  images: string[],
  title: string | undefined,
  bodyHtml: string,
): string =>
  images.length === 1 && /<img[\s>]/i.test(bodyHtml)
    ? ""
    : images
        .map(
          (image) =>
            `<p><img src="${escapeAttr(image)}" alt="${escapeAttr(title ?? "")}" /></p>`,
        )
        .join("");

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

// Post and comment fragments come from Reddit's own pages, so their links and
// media are relative (`/r/test/`). The reader view renders them on Karakeep's
// origin, where those would point nowhere: resolve them against the page.
const absolutizeUrls = (html: string, baseUrl: string): string => {
  if (!html) {
    return html;
  }
  const resolve = (value: string): string => {
    const trimmed = value.trim();
    if (!trimmed || ABSOLUTE_URL.test(trimmed)) {
      return value;
    }
    try {
      return new URL(trimmed, baseUrl).toString();
    } catch {
      return value;
    }
  };
  const $ = load(html, null, false);
  for (const attribute of ["href", "src", "poster"]) {
    $(`[${attribute}]`).each((_, el) => {
      $(el).attr(attribute, resolve($(el).attr(attribute) ?? ""));
    });
  }
  $("[srcset]").each((_, el) => {
    const srcset = ($(el).attr("srcset") ?? "")
      .split(",")
      .map((candidate) => {
        const [candidateUrl, ...descriptor] = candidate.trim().split(/\s+/);
        return [resolve(candidateUrl ?? ""), ...descriptor].join(" ").trim();
      })
      .filter(Boolean)
      .join(", ");
    $(el).attr("srcset", srcset);
  });
  return $.html();
};

// The provided content is HTML, so a bare title like `vector<T>` must be
// escaped or the sanitiser would eat it as a tag.
const titleToHtml = (title?: string): string | undefined =>
  title ? `<p>${escapeHtml(title)}</p>` : undefined;

const buildCommentsHtml = (comments?: RedditComment[]): string => {
  if (!comments || comments.length === 0) {
    return "";
  }
  const top = [...comments]
    .filter((comment) => (comment.body ?? "").trim().length > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_REDDIT_COMMENTS);
  if (top.length === 0) {
    return "";
  }
  const items = top
    .map((comment) => {
      // bodyHtml is ready-to-use HTML (decoded at the source). Fall back to the
      // plain body (escaped) if it is absent.
      const bodyHtml =
        comment.bodyHtml || `<p>${escapeHtml(comment.body ?? "")}</p>`;
      const author = escapeHtml(comment.author ?? "[deleted]");
      return `<div class="reddit-comment"><p><strong>u/${author}</strong> (${comment.score} points)</p>${bodyHtml}</div>`;
    })
    .join("");
  return `<hr /><h2>Top comments</h2>${items}`;
};

const cleanAttr = (value: string | undefined): string | undefined =>
  value?.trim() || undefined;

// The file name's id, which an image's preview and its original share:
// preview.redd.it/some-title-v0-abc123.png?width=640 and i.redd.it/abc123.png.
const redditImageId = (url: string): string =>
  /^https?:[^?#]*\/([^/?#]+)/i
    .exec(url)?.[1]
    .replace(/^.*-v0-/, "")
    .replace(/\.\w+$/, "") ?? url;

const extractImagesFromShreddit = (
  $: CheerioAPI,
  post: ReturnType<CheerioAPI>,
): string[] => {
  // Every slide also has a blurred copy of its image as the background. Slides
  // that weren't loaded yet have their URL in data-lazy-src, and no usable src.
  const gallery = post
    .find("gallery-carousel img.media-lightbox-img")
    .map(
      (_, el) =>
        cleanAttr($(el).attr("data-lazy-src")) ?? cleanAttr($(el).attr("src")),
    )
    .get();
  if (gallery.length > 0) {
    // In the page served to an anonymous request, a slide has both the preview
    // and the original of its image.
    const ids = gallery.map(redditImageId);
    return gallery.filter((_, i) => ids.indexOf(ids[i]) === i);
  }

  const contentHref = cleanAttr(post.attr("content-href"));
  if (contentHref && isRedditImageHost(contentHref)) {
    return [contentHref];
  }

  const preview = post
    .find('img[src*="preview.redd.it"]')
    .map((_, el) => $(el).attr("src"))
    .get()
    .find((src) => src && !src.includes("snoovatar"));
  if (preview) {
    return [preview];
  }

  // A video's thumbnail is only in the player's poster until the player loads.
  const poster = post
    .find("[poster]")
    .map((_, el) => cleanAttr($(el).attr("poster")))
    .get()
    .find(isRedditImageHost);
  return poster ? [poster] : [];
};

// Whether there's nothing to read but the title, although Reddit counts
// comments: it served none of them.
const isOnlyTitle = (
  {
    bodyHtml,
    images,
    comments,
  }: { bodyHtml: string; images: string[]; comments: RedditComment[] },
  commentCount: number,
): boolean =>
  !bodyHtml && images.length === 0 && comments.length === 0 && commentCount > 0;

// Extracts a post and its top-level comments from Reddit's rendered markup
// (<shreddit-post> / <shreddit-comment> web components). Bodies are already
// HTML, so they are not entity-decoded. Returns undefined when the page has no
// <shreddit-post> for the requested post (not a post page, a feed page showing
// other posts, challenge page, block page, ...).
export const extractFromShreddit = (
  $: CheerioAPI,
  postId: string,
): ShredditExtraction | undefined => {
  // Feed pages hold many shreddit-post elements; only the bookmarked post counts.
  const post = $("shreddit-post")
    .filter((_, el) => $(el).attr("id")?.toLowerCase() === `t3_${postId}`)
    .first();
  if (post.length === 0) {
    return undefined;
  }

  const subredditName = cleanAttr(post.attr("subreddit-name"));
  const createdAt = Date.parse(post.attr("created-timestamp") ?? "");

  const comments: RedditComment[] = [];
  $("shreddit-comment").each((_, el) => {
    const comment = $(el);
    if ((comment.attr("depth") ?? "0") !== "0") {
      return;
    }
    const thingId = comment.attr("thingid");
    const content = (
      thingId && /^[\w-]+$/.test(thingId)
        ? comment.find(`[id="${thingId}-post-rtjson-content"]`)
        : comment.find('[id^="t1_"][id$="-post-rtjson-content"]')
    ).first();
    const text = content.text().trim();
    if (!text) {
      return;
    }
    const score = Number.parseInt(comment.attr("score") ?? "", 10);
    comments.push({
      author: cleanAttr(comment.attr("author")),
      body: text,
      bodyHtml: content.html()?.trim() || undefined,
      score: Number.isNaN(score) ? 0 : score,
    });
  });

  const bodyHtml =
    $(`[id="t3_${postId}-post-rtjson-content"]`).first().html()?.trim() ?? "";
  const images = extractImagesFromShreddit($, post);

  return {
    title: cleanAttr(post.attr("post-title")),
    author: cleanAttr(post.attr("author")),
    subredditPrefixed:
      cleanAttr(post.attr("subreddit-prefixed-name")) ??
      (subredditName ? `r/${subredditName}` : undefined),
    createdUtc: Number.isNaN(createdAt) ? undefined : createdAt / 1000,
    bodyHtml,
    images,
    comments,
    incomplete: isOnlyTitle(
      { bodyHtml, images, comments },
      Number(post.attr("comment-count")),
    ),
  };
};

const shredditToFetchResult = (
  data: ShredditExtraction,
  source: string,
): RedditFetchResult => ({
  fetched: true,
  source,
  post: {
    title: data.title,
    author: data.author,
    created_utc: data.createdUtc,
    subreddit_name_prefixed: data.subredditPrefixed,
  },
  bodyHtml: data.bodyHtml,
  images: data.images,
  comments: data.comments,
  incomplete: data.incomplete,
});

const fetchRedditOauthPostData = async (
  postId: string,
): Promise<RedditFetchResult | undefined> => {
  try {
    return await withDeadline(REDDIT_OAUTH_DEADLINE_MS, (signal) =>
      requestRedditOauthPostData(postId, signal),
    );
  } catch (error) {
    // Includes the deadline: the caller falls back to the crawled page.
    logger.warn(
      `[Reddit] Reddit OAuth request failed for post ${postId}`,
      error,
    );
    return undefined;
  }
};

const requestRedditOauthPostData = async (
  postId: string,
  signal: AbortSignal,
): Promise<RedditFetchResult | undefined> => {
  let response: FetchResponse | undefined;
  try {
    response = await fetchRedditOauthJson(
      postId,
      await getRedditAccessToken(signal),
      signal,
    );
  } catch (error) {
    logger.warn(
      `[Reddit] Failed to fetch Reddit JSON for post ${postId}`,
      error,
    );
    return undefined;
  }
  if (!response) {
    return undefined;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    logger.warn(
      `[Reddit] Failed to parse Reddit JSON for post ${postId}`,
      error,
    );
    return undefined;
  }

  const parsed = redditResponseSchema.safeParse(payload);
  if (!parsed.success) {
    logger.warn("[Reddit] Reddit JSON schema validation failed", parsed.error);
    return undefined;
  }

  const firstListingWithChildren = parsed.data.find(
    (listing) => (listing.data.children?.length ?? 0) > 0,
  );
  const post = firstListingWithChildren?.data.children?.[0]?.data;
  if (!post) {
    return undefined;
  }

  // Top-level comments (kind "t1") live in the second listing. Nested
  // replies are under each comment's `replies`, so iterating the listings'
  // direct children yields only top-level comments, which is what we want.
  // Reddit's selftext_html/body_html are entity-encoded HTML; decode them here.
  const comments: RedditComment[] = parsed.data
    .flatMap((listing) => listing.data.children ?? [])
    .filter((child) => child.kind === "t1" && !!child.data.body)
    .map((child) => ({
      author: child.data.author ?? undefined,
      body: child.data.body ?? undefined,
      bodyHtml: child.data.body_html
        ? decodeHtmlEntities(child.data.body_html)
        : undefined,
      score: typeof child.data.score === "number" ? child.data.score : 0,
    }));

  const bodyHtml = decodeHtmlEntities(post.selftext_html ?? "");
  const images = extractImagesFromPost(post);

  return {
    fetched: true,
    source: "the Reddit API",
    post,
    bodyHtml,
    images,
    comments,
    incomplete: isOnlyTitle(
      { bodyHtml, images, comments },
      post.num_comments ?? 0,
    ),
  };
};

const fetchRedditPostData = async (
  url: string,
  crawledDom?: CheerioAPI,
): Promise<RedditFetchResult> => {
  // A login wall's markup says nothing about the post: read nothing from it.
  const htmlDom = isRedditWallUrl(url) ? undefined : crawledDom;
  const postId = resolveRedditPostId(url, htmlDom);
  if (!postId) {
    // Not a post URL (subreddit, profile, feed, ...): the page holds unrelated
    // posts, so leave it to the generic rules.
    return { fetched: false };
  }
  const cacheKey = postId;
  const cached = redditJsonCache.get(cacheKey);
  const now = Date.now();

  purgeExpiredCacheEntries(now);

  if (htmlDom) {
    const domTitle = fallbackDomTitle(htmlDom, postId);
    if (domTitle) {
      redditDomTitles.set(cacheKey, domTitle);
    }
  }

  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  const promise = (async (): Promise<RedditFetchResult> => {
    const oauthResult = await fetchRedditOauthPostData(postId);
    if (oauthResult) {
      return oauthResult;
    }

    // Anonymous: the browser-rendered page we already crawled may carry the
    // post, which needs no extra requests.
    const fromDom = htmlDom ? extractFromShreddit(htmlDom, postId) : undefined;
    if (fromDom) {
      return shredditToFetchResult(fromDom, "the crawled page");
    }

    try {
      const fromHtml = await withDeadline(
        REDDIT_ANONYMOUS_DEADLINE_MS,
        (signal) => fetchRedditPostPage(postId, signal),
      );
      if (fromHtml) {
        return fromHtml;
      }
    } catch (error) {
      logger.warn(
        `[Reddit] Failed to fetch Reddit post page for ${url}`,
        error,
      );
    }
    return { fetched: false };
  })();

  redditJsonCache.set(cacheKey, {
    promise,
    expiresAt: now + REDDIT_CACHE_TTL_MS,
  });

  return promise;
};

const fromPost =
  (read: (post: RedditPostData) => string | undefined): MetadataRule =>
  async ({ url, $ }) => {
    const { post } = await fetchRedditPostData(url, $);
    return post && read(post);
  };

// Reads the page itself, on post pages only: the others hold unrelated posts,
// and a login wall says nothing about the post.
const fromPostPage =
  (
    read: (page: MetadataPage, postId: string) => ReturnType<MetadataRule>,
  ): MetadataRule =>
  (page) => {
    if (isRedditWallUrl(page.url)) {
      return undefined;
    }
    const postId = resolveRedditPostId(page.url, page.$);
    return postId ? read(page, postId) : undefined;
  };

export const redditMetadataRules: MetadataRules = {
  title: [
    fromPost(extractTitleFromPost),
    fromPostPage(({ $ }, postId) => fallbackDomTitle($, postId)),
  ],
  author: [fromPost(extractAuthorFromPost)],
  publisher: [fromPost(extractPublisherFromPost)],
  image: [
    async ({ url, $ }) => (await fetchRedditPostData(url, $)).images?.[0],
    // When the post was read and has no image, the page's images belong to
    // something else (the subreddit's icon and emoji, avatars, ads, comments),
    // so the generic rules mustn't pick one of them either.
    fromPostPage(async ({ url, $ }) => {
      const { fetched } = await fetchRedditPostData(url, $);
      return fetched ? null : fallbackDomImage($);
    }),
  ],
  logo: [fromPost(() => REDDIT_LOGO_URL)],
  datePublished: [fromPost(extractDateFromPost)],
};

/**
 * The post's own content for the site adapter's `provideContent`: the post
 * body plus the top comments, built from the same cached fetch the metadata
 * rules use (the OAuth API, then the crawled page, then an anonymous page
 * fetch). Falls back to the post title when the post has neither body nor
 * comments. Null when the URL isn't a post or the fetch found nothing; see
 * `getRedditFallbackContent` for what stands in then.
 */
export async function getRedditPostContent(
  url: string,
): Promise<string | null> {
  const postId = resolveRedditPostId(url);
  if (!postId) {
    return null;
  }
  const result = await fetchRedditPostData(url);
  // Logged here rather than when fetching, which the metadata-only parse of the
  // crawler's preflight probe does too, so that a crawl logs this once.
  if (!result.post) {
    logger.warn(
      `[Reddit] Couldn't read post ${postId} from the crawled page or with an anonymous request`,
    );
    return null;
  }
  logger.info(
    `[Reddit] Read ${result.incomplete ? "only the title of " : ""}post ${postId} from ${result.source}`,
  );
  if (result.incomplete) {
    // The title alone is only a stand-in (see getRedditFallbackContent).
    return null;
  }
  // Combine the post body (often empty on link/discussion posts) with the top
  // comments so the reader view and tagger have real content. A post with
  // neither (e.g. an image post) is its title and pictures.
  const body = result.bodyHtml ?? "";
  const comments = buildCommentsHtml(result.comments);
  const media = buildMediaHtml(result.images ?? [], result.post.title, body);
  const content =
    body || comments
      ? [media, body, comments].join("")
      : [titleToHtml(result.post.title) ?? "", media].join("");
  return content
    ? absolutizeUrls(content, getRedditWallDestination(url) ?? url)
    : null;
}

/**
 * Stand-in content for the site adapter's `provideFallbackContent`, for when
 * the fetch found nothing (e.g. Reddit rate-limited or blocked us). Returning
 * nothing would let the generic extractor scrape the rendered page, which on
 * Reddit captures the cookie-consent banner as the article body and poisons
 * tagging and summaries. So stand in with the post title read from the crawled
 * DOM. The crawler treats it as a stand-in, not recovered content: it is
 * stored on a first crawl, never replaces content from an earlier crawl, and a
 * later re-crawl can still recover the full body. The same goes for the title of
 * a post that Reddit served without its comments, when it has nothing else.
 */
export async function getRedditFallbackContent(
  url: string,
): Promise<FallbackContent | null> {
  const postId = resolveRedditPostId(url);
  if (!postId) {
    return null;
  }
  const { post, incomplete } = await fetchRedditPostData(url);
  if (post && !incomplete) {
    return null;
  }
  // A login wall's page has no title of the post's.
  const domTitle = isRedditWallUrl(url)
    ? undefined
    : redditDomTitles.get(postId);
  const html = titleToHtml(post ? post.title : domTitle);
  return html ? { html, pageWasRead: !!post } : null;
}
