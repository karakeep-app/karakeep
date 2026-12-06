export function truncateUrl(url: string): string {
  return url.length > 100 ? url.slice(0, 100) + "..." : url;
}

/**
 * Redact sensitive query parameters (e.g., tokens) from a URL for safe logging.
 */
export function redactUrlCredentials(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of parsed.searchParams.keys()) {
      parsed.searchParams.set(key, "REDACTED");
    }
    if (parsed.username) {
      parsed.username = "REDACTED";
    }
    if (parsed.password) {
      parsed.password = "REDACTED";
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * Normalize a Content-Type header by stripping parameters (e.g., charset)
 * and lowercasing the media type, so comparisons against supported types work.
 */
export function normalizeContentType(header: string | null): string | null {
  if (!header) {
    return null;
  }
  return header.split(";", 1)[0]!.trim().toLowerCase();
}

export function shouldRetryCrawlStatusCode(statusCode: number | null): boolean {
  if (statusCode === null) {
    return false;
  }
  return statusCode === 403 || statusCode === 429 || statusCode >= 500;
}

/**
 * Whether a crawled page is worth embedding or summarising. Error pages and
 * bot walls carry no content of their own, so indexing them would add noise to
 * search and to related articles, and summarising them would store a made-up
 * summary.
 *
 * A site adapter that fetched the content through its own API (e.g. Reddit)
 * reports `contentProvidedByAdapter`, even when the browser render was blocked.
 * That content is real, so it is embedded and summarised normally.
 */
export function shouldEmbedAfterCrawl(
  statusCode: number | null,
  isChallengePage: boolean,
  contentProvidedByAdapter = false,
): boolean {
  if (contentProvidedByAdapter) {
    return true;
  }
  if (isChallengePage) {
    return false;
  }
  return statusCode === null || statusCode < 400;
}

/**
 * Turns the browser's own user agent into the one a regular (non-headless)
 * Chrome of the same version and platform would send: drops the "Headless"
 * marker and applies Chrome's user-agent reduction (minor version zeroed).
 */
export function normalizeBrowserUserAgent(userAgent: string): string {
  return userAgent
    .replace("HeadlessChrome/", "Chrome/")
    .replace(/Chrome\/(\d+)\.[\d.]+/, "Chrome/$1.0.0.0");
}
