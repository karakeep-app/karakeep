import type { MetadataRules } from "../extractMetadata";

/** What `SiteAdapter.provideFallbackContent` stands in with. */
export interface FallbackContent {
  /** HTML, sanitized by the caller. */
  html: string;
  /**
   * Whether the adapter did read the page, and this is just all there was. The
   * page's metadata is then as good as it is with provided content.
   */
  pageWasRead: boolean;
}

/**
 * Everything the HTML parser knows about one site, in one place. The generic
 * pipeline stages call into the adapters that match the bookmark's URL.
 *
 * Adapter modules are imported by the crawler worker itself (for the
 * interstitial lists), so they must stay cheap to load: only type imports at
 * the top level, and `import()` for anything heavy (DOM libraries,
 * network clients), which runs inside the parse subprocess.
 */
export interface SiteAdapter {
  id: string;

  /**
   * Whether the adapter's host-scoped hooks (metadata rules, provided
   * content, DOM fixups) apply to a page on `hostname`. Adapters that only
   * declare interstitials, which are matched on every page, leave it out.
   */
  matches?(hostname: string): boolean;

  /**
   * Environment variables the hooks below read, e.g. credentials for the
   * site's API. The parse subprocess handles untrusted pages, so it doesn't
   * inherit the worker's environment: it gets these for the site's pages only.
   */
  envVars?: string[];

  /**
   * Metadata rules for the site, tried ahead of the generic ones. A field with
   * no rules, or whose rules all come up empty, uses the generic rules. A rule
   * returns null to leave the field empty instead.
   */
  metadata?: () => MetadataRules | Promise<MetadataRules>;

  /**
   * Readable content (HTML, sanitized by the caller) that replaces content
   * extraction, e.g. from the site's API. Returns null to fall back to
   * extraction.
   */
  provideContent?(url: string): Promise<string | null>;

  /**
   * Stand-in content (e.g. just the page's title) for when `provideContent`
   * found nothing and extraction would only scrape a wall, such as a consent
   * banner. It is stored on a first crawl, but it is not recovered content: it
   * never replaces content kept from an earlier crawl, and a blocked render
   * still discards it unless the adapter read the page. Returns null when there
   * is nothing to stand in.
   */
  provideFallbackContent?(url: string): Promise<FallbackContent | null>;

  /**
   * Whether `url`, the page the browser ended up on, is one of the site's
   * login or verification walls. Recognised by the URL alone, never by page
   * text, which the site's users can write. The parser treats such a page as
   * blocked: nothing is read from its markup and its text is never content.
   * Only asked of URLs on the adapter's hosts.
   */
  isWallUrl?(url: string): boolean;

  /**
   * DOM fixups before content extraction, e.g. removing site-specific hidden
   * elements or un-hiding content behind a login modal. Runs on the parsed
   * source document, which reader-view assessment also reads.
   */
  prepareDocument?(document: Document): void;

  /**
   * Login walls, consent walls and verification pages the site serves, which
   * need a human and never clear by waiting or retrying. Matched on every
   * page, not only on this site's hosts: walls are often served from another
   * host (e.g. `consent.google.com`) or after a redirect.
   */
  humanOnlyInterstitials?: {
    /** Exact page titles (case-insensitive). */
    titles?: string[];
    /**
     * Markup markers (case-insensitive), only checked on challenge-sized
     * pages.
     */
    bodyMarkers?: string[];
  };
}
