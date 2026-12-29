export function setUrlHostnameFromResolvedAddress(url: URL, address: string) {
  url.hostname = address.includes(":") ? `[${address}]` : address;
}

const ALLOWED_BOOKMARK_URL_PROTOCOLS: readonly string[] = ["http:", "https:"];

/**
 * Bookmark link URLs are reflected in HTML exports, RSS feeds and anchor tags,
 * so schemes like javascript:, data: and vbscript: must never be accepted.
 */
export function isAllowedBookmarkUrl(url: string): boolean {
  try {
    return ALLOWED_BOOKMARK_URL_PROTOCOLS.includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

// Shorteners whose stored URL we replace with the crawler's resolved
// destination. Kept to an allowlist so ordinary redirects don't rewrite URLs.
export const KNOWN_LINK_SHORTENERS: readonly string[] = [
  "search.app",
  "share.google",
];

// Exact-host match (Google emits the bare hosts); subdomains don't count.
export function isKnownLinkShortener(url: string): boolean {
  try {
    return KNOWN_LINK_SHORTENERS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

// Returns the resolved URL to store in place of a shortener, or undefined to
// keep the original. The isAllowedBookmarkUrl guard blocks unsafe schemes.
export function resolveShortenedBookmarkUrl(
  originalUrl: string,
  crawledUrl: string,
): string | undefined {
  if (!isKnownLinkShortener(originalUrl) || !isAllowedBookmarkUrl(crawledUrl)) {
    return undefined;
  }
  // The crawler reports the URL as the browser serializes it, so compare the
  // parsed forms: a lowercased host or an added trailing slash is not a
  // redirect, and storing it would just re-save the opaque shortener.
  try {
    if (new URL(crawledUrl).href === new URL(originalUrl).href) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return crawledUrl;
}

// People type links as "example.com/page" as often as with a scheme.
const BARE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i;

/** Prefixes a bare address with https://. Any other text is returned as is. */
export function addMissingScheme(text: string): string {
  const trimmed = text.trim();
  return BARE_DOMAIN.test(trimmed) ? `https://${trimmed}` : text;
}

export function getDisplayDomain(
  url: string,
  options?: { includePort?: boolean },
): string {
  try {
    const parsed = new URL(url);
    const raw = options?.includePort ? parsed.host : parsed.hostname;
    return raw.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// Query params that only exist to track clicks. Kept to names that are never
// load-bearing on any site, so stripping them can't break a link. Matched
// case-insensitively.
export const TRACKING_PARAM_PREFIXES = ["utm_", "mtm_", "hsa_"];
export const TRACKING_PARAMS = new Set([
  // Google
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "gad_source",
  "gad_campaignid",
  "srsltid",
  "_ga",
  "_gl",
  // Meta
  "fbclid",
  "igshid",
  "igsh",
  // Microsoft, X, TikTok, LinkedIn, Yandex
  "msclkid",
  "twclid",
  "ttclid",
  "li_fat_id",
  "yclid",
  // Email and marketing platforms
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "__hssc",
  "__hstc",
  "__hsfp",
  "mkt_tok",
  "_bhlid",
  "_kx",
  "ck_subscriber_id",
  "vero_id",
  "vero_conv",
  "oly_anon_id",
  "oly_enc_id",
  "wickedid",
  // Matomo
  "pk_campaign",
  "pk_kwd",
  "pk_keyword",
  "pk_source",
  "pk_medium",
  "pk_content",
  "pk_cid",
]);

function isTrackingParam(rawName: string): boolean {
  let name: string;
  try {
    name = decodeURIComponent(rawName.replace(/\+/g, " ")).toLowerCase();
  } catch {
    return false;
  }
  return (
    TRACKING_PARAMS.has(name) ||
    TRACKING_PARAM_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

/**
 * Removes click-tracking query params (utm_*, fbclid, ...) from a URL. Only the
 * query string is rewritten: the rest of the URL and the remaining params are
 * kept byte for byte, and a URL with nothing to strip is returned unchanged.
 */
export function stripTrackingParams(url: string): string {
  const queryStart = url.indexOf("?");
  const hashStart = url.indexOf("#");
  if (queryStart === -1 || (hashStart !== -1 && hashStart < queryStart)) {
    return url;
  }
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const pairs = url.slice(queryStart + 1, queryEnd).split("&");
  const kept = pairs.filter((pair) => !isTrackingParam(pair.split("=")[0]));
  if (kept.length === pairs.length) {
    return url;
  }
  const query = kept.filter(Boolean).join("&");
  return (
    url.slice(0, queryStart) + (query ? `?${query}` : "") + url.slice(queryEnd)
  );
}
