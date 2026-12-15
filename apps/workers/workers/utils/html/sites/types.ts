import type { Rules } from "metascraper";

/**
 * Where a site's metascraper rules go in the rule list. metascraper tries the
 * rules for each field in list order and keeps the first valid value, so the
 * slot decides whether a site rule overrides the generic rules for a field or
 * only fills in when they come up empty.
 *
 * The generic list is: date, author, publisher, title, description, image,
 * logo (favicon), url.
 *
 * - `before-date`: ahead of everything, including `metascraper-date`.
 * - `after-date`: after `metascraper-date` (which still wins dates), ahead of
 *   every other generic rule.
 * - `before-image`: after the generic text rules (which still win author,
 *   publisher, title and description), ahead of image, logo and url.
 */
export type MetascraperSlot = "before-date" | "after-date" | "before-image";

/**
 * Everything the HTML parser knows about one site, in one place. The generic
 * pipeline stages call into the adapters that match the bookmark's URL.
 *
 * Adapter modules are imported by the crawler worker itself (for the
 * interstitial lists), so they must stay cheap to load: only type imports at
 * the top level, and `import()` for anything heavy (metascraper rules,
 * network clients), which runs inside the parse subprocess.
 */
export interface SiteAdapter {
  id: string;

  /**
   * Whether the adapter's host-scoped hooks (metascraper rules, provided
   * content, DOM fixups) apply to a page on `hostname`. Adapters that only
   * declare interstitials, which are matched on every page, leave it out.
   */
  matches?(hostname: string): boolean;

  /**
   * metascraper rules for the site, per slot, loaded only when the URL
   * matches. Each slot's rules are placed in the list in the order returned.
   */
  metascraper?: Partial<Record<MetascraperSlot, () => Promise<Rules[]>>>;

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
   * still discards it. Returns null when there is nothing to stand in.
   */
  provideFallbackContent?(url: string): Promise<string | null>;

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
