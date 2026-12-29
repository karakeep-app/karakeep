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
