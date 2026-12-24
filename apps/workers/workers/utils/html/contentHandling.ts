// What the crawler does with the readable content parsed from a render.

export interface ContentHandlingInput {
  /** The render is a block/challenge page or came back with a retryable status. */
  renderBlocked: boolean;
  /** A site adapter read the page itself (e.g. through the site's API). */
  contentProvidedByAdapter?: boolean;
  /** The content is only an adapter's stand-in, such as the page title. */
  contentIsFallback?: boolean;
  /** An earlier crawl already stored content for the bookmark. */
  previouslyCrawled: boolean;
}

export interface ContentHandling {
  /**
   * Blocked render with no real adapter content: discard its metadata and
   * text. A first crawl records the challenge-page reader assessment, a
   * recrawl keeps the stored content untouched.
   */
  discardBlockedContent: boolean;
  /**
   * A stand-in must never replace content from an earlier crawl; on a first
   * crawl it is stored, which beats scraping the site's wall.
   */
  keepPreviousContent: boolean;
  /** Whether the content columns and content asset are left as they are. */
  skipContentUpdate: boolean;
}

export function resolveContentHandling({
  renderBlocked,
  contentProvidedByAdapter,
  contentIsFallback,
  previouslyCrawled,
}: ContentHandlingInput): ContentHandling {
  const discardBlockedContent = renderBlocked && !contentProvidedByAdapter;
  const keepPreviousContent = !!contentIsFallback && previouslyCrawled;
  return {
    discardBlockedContent,
    keepPreviousContent,
    skipContentUpdate: discardBlockedContent || keepPreviousContent,
  };
}
