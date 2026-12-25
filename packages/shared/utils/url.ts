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
const TRACKING_PARAM_PREFIXES = ["utm_", "mtm_", "hsa_"];
const TRACKING_PARAMS = new Set([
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

// Signed URLs (CloudFront, S3, GCS, ...) can cover the whole query string, so
// removing any param may invalidate them.
const SIGNATURE_PARAMS = new Set([
  "signature",
  "x-amz-signature",
  "x-goog-signature",
]);

function paramName(pair: string): string {
  const rawName = pair.split("=")[0];
  try {
    return decodeURIComponent(rawName.replace(/\+/g, " ")).toLowerCase();
  } catch {
    return rawName;
  }
}

function isTrackingParam(name: string): boolean {
  return (
    TRACKING_PARAMS.has(name) ||
    TRACKING_PARAM_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

/**
 * Removes click-tracking query params (utm_*, fbclid, ...) from a URL. Only the
 * query string is rewritten: the rest of the URL and the remaining params are
 * kept byte for byte, and a URL with nothing to strip is returned unchanged.
 * Signed URLs are also returned unchanged.
 */
export function stripTrackingParams(url: string): string {
  const queryStart = url.indexOf("?");
  const hashStart = url.indexOf("#");
  if (queryStart === -1 || (hashStart !== -1 && hashStart < queryStart)) {
    return url;
  }
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const pairs = url.slice(queryStart + 1, queryEnd).split("&");
  const names = pairs.map(paramName);
  if (names.some((name) => SIGNATURE_PARAMS.has(name))) {
    return url;
  }
  const kept = pairs.filter((_, i) => !isTrackingParam(names[i]));
  if (kept.length === pairs.length) {
    return url;
  }
  const query = kept.filter(Boolean).join("&");
  return (
    url.slice(0, queryStart) + (query ? `?${query}` : "") + url.slice(queryEnd)
  );
}
