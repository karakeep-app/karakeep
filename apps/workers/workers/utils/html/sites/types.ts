import type { MetadataRules } from "../extractMetadata";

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
   * Metadata rules for the site, tried ahead of the generic ones. A field with
   * no rules, or whose rules all come up empty, uses the generic rules.
   */
  metadata?: () => MetadataRules | Promise<MetadataRules>;

  /**
   * Readable content (HTML, sanitized by the caller) that replaces content
   * extraction, e.g. from the site's API. Returns null to fall back to
   * extraction.
   */
  provideContent?(url: string): Promise<string | null>;

  /**
   * Matches an element that only exists once the page's content has rendered.
   * For sites that can still be on a loading screen when the page looks loaded,
   * the crawler waits (for a bounded time) for it before capturing the page.
   */
  readySelector?: string;

  /**
   * DOM fixups before content extraction, e.g. removing site-specific hidden
   * elements or un-hiding content behind a login modal. Runs on the parsed
   * source document, which reader-view assessment also reads.
   */
  prepareDocument?(document: Document): void;

  /**
   * Whether the page is a post that rendered. Posts are often too short to
   * score as an article, so their extracted content always counts as readable.
   */
  isPost?(url: string, document: Document): boolean;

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
