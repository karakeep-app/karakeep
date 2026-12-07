import type { CheerioAPI } from "cheerio";
import { load } from "cheerio";
import type { Rules, RulesOptions } from "metascraper";
import { decode as decodeHtmlEntities } from "html-entities";
import { z } from "zod";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { closeResponseBody, fetchWithProxy } from "../../../../../network";
import { getRedditWallDestination, isRedditWallUrl } from "./wall";

/**
 * This is a metascraper plugin to select a better
 * 'image' attribute for Reddit links, specifically
 * those sharing images. It will also extract the
 * Post Title for a Reddit post instead of use the
 * default.
 *
 * As of writing this, Reddit posts do not define
 * an open-graph image (og:image) attribute, so
 * metascraper resorts to looking for images in
 * the HTML DOM, and selects the first one.
 *
 * In Reddit posts, the first image is typically
 * the profile picture of the OP, which Karakeep
 * is using for the thumbnail.
 *
 * This metascraper plugin instead looks for images
 * with the domain i.redd.it, on which Reddit hosts
 * their preview images for posts. If this plugin
 * finds an i.redd.it image, it provides that for
 * the image metadata.
 *
 * If there is not a matching image, this plugin
 * will return 'undefined' and the next plugin
 * should continue to attempt to extract images.
 *
 * Post data (title, author, body, top comments, image)
 * comes from, in order: the Reddit OAuth JSON API (when
 * REDDIT_CLIENT_ID/SECRET are configured), the
 * <shreddit-post> markup in the crawled page, or an
 * anonymous fetch of the rendered post page (solving
 * Reddit's JS challenge). Reddit blocks the anonymous
 * '.json' endpoints, so those are not used.
 **/

const redditPreviewImageSchema = z.object({
  source: z.object({ url: z.string().optional() }).optional(),
  resolutions: z.array(z.object({ url: z.string().optional() })).optional(),
});

const redditMediaMetadataItemSchema = z.object({
  s: z.object({ u: z.string().optional() }).optional(),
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
  author: z.string().optional(),
  created_utc: z.number().optional(),
  selftext: z.string().nullish(),
  selftext_html: z.string().nullish(),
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
  image?: string;
  comments: RedditComment[];
}

interface RedditFetchResult {
  fetched: boolean;
  post?: RedditPostData;
  // Ready-to-use HTML of the post body (already entity-decoded).
  bodyHtml?: string;
  // Image taken from the rendered page; the OAuth JSON path derives it from post.
  image?: string;
  comments?: RedditComment[];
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
          `[MetascraperReddit] Failed to obtain access token: ${response.status}`,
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
      logger.warn("[MetascraperReddit] Error obtaining access token", error);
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

const isRedditHost = (hostname: string): boolean =>
  hostname === "reddit.com" || hostname.endsWith(".reddit.com");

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
    logger.warn("[MetascraperReddit] Failed to submit Reddit challenge", error);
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
    `[MetascraperReddit] OAuth request failed (${response.status}); falling back to anonymous crawling`,
  );
  if (response.status === 401 || response.status === 403) {
    redditAccessToken = null;
    redditAccessTokenExpiresAt = 0;
  }
  return undefined;
};

const REDDIT_BLOCKED_MARKER = /blocked by network security/i;

// Returns the (lower-case) post id of a Reddit post URL (slug, slugless,
// comment permalink, gallery, with query or fragment), or undefined for any
// other URL (subreddit, profile, home feed, share link, non-Reddit hosts, ...).
export const extractRedditPostId = (url: string): string | undefined => {
  try {
    const urlObj = new URL(url);
    if (!isRedditHost(urlObj.hostname)) {
      return undefined;
    }
    const match = /\/(?:comments|gallery)\/([a-z0-9]+)(?:\/|$)/i.exec(
      urlObj.pathname,
    );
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
): Promise<ShredditExtraction | undefined> => {
  const postUrl = `https://${REDDIT_HOST}/comments/${postId}/`;
  const jar: CookieJar = new Map();
  const warmup = await browserGet(postUrl, REDDIT_HTML_ACCEPT, jar, signal);
  let html = await warmup.text();
  const fromWarmup = extractFromShreddit(load(html), postId);
  if (fromWarmup) {
    return fromWarmup;
  }
  if (REDDIT_BLOCKED_MARKER.test(html)) {
    return undefined;
  }

  const solved = await solveRedditChallenge(html, jar, signal, postUrl);
  if (!solved) {
    return undefined;
  }
  html = await solved.text();
  const fromSolved = extractFromShreddit(load(html), postId);
  if (fromSolved) {
    return fromSolved;
  }
  if (REDDIT_BLOCKED_MARKER.test(html) || jar.size === 0) {
    return undefined;
  }
  // The submit did not land on the rendered page (e.g. it only set the
  // clearance cookies); request the page again with them.
  const page = await browserGet(postUrl, REDDIT_HTML_ACCEPT, jar, signal);
  return extractFromShreddit(load(await page.text()), postId);
};

const extractImageFromMediaMetadata = (
  media_metadata?: RedditPostData["media_metadata"],
): string | undefined => {
  if (!media_metadata) {
    return undefined;
  }
  const firstItem = Object.values(media_metadata)[0];
  if (!firstItem) {
    return undefined;
  }

  return (
    decodeRedditUrl(firstItem.s?.u) ??
    decodeRedditUrl(firstItem.p?.[0]?.u) ??
    undefined
  );
};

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

  const mediaUrl = extractImageFromMediaMetadata(post.media_metadata);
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

const fallbackDomImage = ({ htmlDom }: { htmlDom: CheerioAPI }) => {
  // 'preview' subdomain images are more likely to be what we're after
  // but it could be in the 'i' subdomain.
  // returns undefined if neither exists
  const previewImages = htmlDom('img[src*="preview.redd.it"]')
    .map((_, el) => htmlDom(el).attr("src"))
    .get();
  const iImages = htmlDom('img[src*="i.redd.it"]')
    .map((_, el) => htmlDom(el).attr("src"))
    .get();
  return previewImages[0] || iImages[0];
};

// Only a title that belongs to the requested post: pages also show other posts
// (recommendations, feeds), whose titles must never become the bookmark's.
const fallbackDomTitle = ({
  htmlDom,
  postId,
}: {
  htmlDom: CheerioAPI;
  postId: string;
}) => {
  const postTitle = htmlDom("shreddit-post[post-title]")
    .filter((_, el) => htmlDom(el).attr("id")?.toLowerCase() === `t3_${postId}`)
    .first()
    .attr("post-title")
    ?.trim();
  if (postTitle) {
    return postTitle;
  }
  if (extractDomPostId(htmlDom) !== postId) {
    return undefined;
  }
  return (
    htmlDom("shreddit-title[title]").first().attr("title")?.trim() || undefined
  );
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

// The post's picture as a figure for the readable content, which otherwise
// only has text. Posts whose body already has images (inline media) are left
// as they are.
const buildMediaHtml = (
  image: string | undefined,
  title: string | undefined,
  bodyHtml: string,
): string =>
  image && !/<img[\s>]/i.test(bodyHtml)
    ? `<p><img src="${escapeAttr(image)}" alt="${escapeAttr(title ?? "")}" /></p>`
    : "";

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

const extractImageFromShreddit = (
  $: CheerioAPI,
  post: ReturnType<CheerioAPI>,
): string | undefined => {
  const galleryImage = cleanAttr(
    post.find("gallery-carousel img.media-lightbox-img").first().attr("src"),
  );
  if (galleryImage) {
    return galleryImage;
  }

  const contentHref = cleanAttr(post.attr("content-href"));
  if (contentHref && isRedditImageHost(contentHref)) {
    return contentHref;
  }

  return post
    .find('img[src*="preview.redd.it"]')
    .map((_, el) => $(el).attr("src"))
    .get()
    .find((src) => src && !src.includes("snoovatar"));
};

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

  return {
    title: cleanAttr(post.attr("post-title")),
    author: cleanAttr(post.attr("author")),
    subredditPrefixed:
      cleanAttr(post.attr("subreddit-prefixed-name")) ??
      (subredditName ? `r/${subredditName}` : undefined),
    createdUtc: Number.isNaN(createdAt) ? undefined : createdAt / 1000,
    bodyHtml:
      $(`[id="t3_${postId}-post-rtjson-content"]`).first().html()?.trim() ?? "",
    image: extractImageFromShreddit($, post),
    comments,
  };
};

const shredditToFetchResult = (
  data: ShredditExtraction,
): RedditFetchResult => ({
  fetched: true,
  post: {
    title: data.title,
    author: data.author,
    created_utc: data.createdUtc,
    subreddit_name_prefixed: data.subredditPrefixed,
  },
  bodyHtml: data.bodyHtml,
  image: data.image,
  comments: data.comments,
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
      `[MetascraperReddit] Reddit OAuth request failed for post ${postId}`,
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
      `[MetascraperReddit] Failed to fetch Reddit JSON for post ${postId}`,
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
      `[MetascraperReddit] Failed to parse Reddit JSON for post ${postId}`,
      error,
    );
    return undefined;
  }

  const parsed = redditResponseSchema.safeParse(payload);
  if (!parsed.success) {
    logger.warn(
      "[MetascraperReddit] Reddit JSON schema validation failed",
      parsed.error,
    );
    return undefined;
  }

  const firstListingWithChildren = parsed.data.find(
    (listing) => (listing.data.children?.length ?? 0) > 0,
  );
  const post = firstListingWithChildren?.data.children?.[0]?.data;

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

  return {
    fetched: true,
    post,
    bodyHtml: decodeHtmlEntities(post?.selftext_html ?? ""),
    comments,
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
    // posts, so leave it to the generic metascraper rules.
    return { fetched: false };
  }
  const cacheKey = postId;
  const cached = redditJsonCache.get(cacheKey);
  const now = Date.now();

  purgeExpiredCacheEntries(now);

  if (htmlDom) {
    const domTitle = fallbackDomTitle({ htmlDom, postId });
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
      return shredditToFetchResult(fromDom);
    }

    try {
      const fromHtml = await withDeadline(
        REDDIT_ANONYMOUS_DEADLINE_MS,
        (signal) => fetchRedditPostPage(postId, signal),
      );
      if (fromHtml) {
        return shredditToFetchResult(fromHtml);
      }
    } catch (error) {
      logger.warn(
        `[MetascraperReddit] Failed to fetch Reddit post page for ${url}`,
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

const metascraperReddit = () => {
  const rules: Rules = {
    // No `test`: the reddit site adapter only loads these rules for Reddit
    // hosts.
    pkgName: "metascraper-reddit",
    image: (async ({ url, htmlDom }: { url: string; htmlDom: CheerioAPI }) => {
      if (!resolveRedditPostId(url, htmlDom)) {
        return undefined;
      }
      const result = await fetchRedditPostData(url, htmlDom);
      const redditImage =
        result.image ??
        (result.post ? extractImageFromPost(result.post) : undefined);
      if (redditImage) {
        return redditImage;
      }

      // If we successfully fetched JSON but found no Reddit image,
      // avoid falling back to random DOM images.
      if (result.fetched) {
        return undefined;
      }

      return isRedditWallUrl(url) ? undefined : fallbackDomImage({ htmlDom });
    }) as unknown as RulesOptions,
    title: (async ({ url, htmlDom }: { url: string; htmlDom: CheerioAPI }) => {
      const postId = resolveRedditPostId(url, htmlDom);
      if (!postId) {
        return undefined;
      }
      const result = await fetchRedditPostData(url, htmlDom);
      if (result.post) {
        const redditTitle = extractTitleFromPost(result.post);
        if (redditTitle) {
          return redditTitle;
        }
      }

      return isRedditWallUrl(url)
        ? undefined
        : fallbackDomTitle({ htmlDom, postId });
    }) as unknown as RulesOptions,
    author: (async ({ url, htmlDom }: { url: string; htmlDom: CheerioAPI }) => {
      const result = await fetchRedditPostData(url, htmlDom);
      if (result.post) {
        return extractAuthorFromPost(result.post);
      }
      return undefined;
    }) as unknown as RulesOptions,
    datePublished: (async ({
      url,
      htmlDom,
    }: {
      url: string;
      htmlDom: CheerioAPI;
    }) => {
      const result = await fetchRedditPostData(url, htmlDom);
      if (result.post) {
        return extractDateFromPost(result.post);
      }
      return undefined;
    }) as unknown as RulesOptions,
    publisher: (async ({
      url,
      htmlDom,
    }: {
      url: string;
      htmlDom: CheerioAPI;
    }) => {
      const result = await fetchRedditPostData(url, htmlDom);
      if (result.post) {
        return extractPublisherFromPost(result.post);
      }
      return undefined;
    }) as unknown as RulesOptions,
    logo: (async ({ url, htmlDom }: { url: string; htmlDom: CheerioAPI }) => {
      const result = await fetchRedditPostData(url, htmlDom);
      if (result.post) {
        return REDDIT_LOGO_URL;
      }
      return undefined;
    }) as unknown as RulesOptions,
  };

  return rules;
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
  if (!result.post) {
    return null;
  }
  // Combine the post body (often empty on link/discussion posts) with the top
  // comments so the reader view and tagger have real content. A post with
  // neither (e.g. an image post) is its title and picture.
  const body = result.bodyHtml ?? "";
  const comments = buildCommentsHtml(result.comments);
  const media = buildMediaHtml(
    result.image ??
      (result.post ? extractImageFromPost(result.post) : undefined),
    result.post.title,
    body,
  );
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
 * later re-crawl can still recover the full body.
 */
export async function getRedditFallbackContent(
  url: string,
): Promise<string | null> {
  const postId = resolveRedditPostId(url);
  if (!postId || isRedditWallUrl(url)) {
    return null;
  }
  const result = await fetchRedditPostData(url);
  if (result.post) {
    return null;
  }
  return titleToHtml(redditDomTitles.get(postId)) ?? null;
}

export default metascraperReddit;
