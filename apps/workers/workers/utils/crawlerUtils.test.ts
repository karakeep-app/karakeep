import { describe, expect, it } from "vitest";

import {
  normalizeBrowserUserAgent,
  shouldEmbedAfterCrawl,
  shouldRefreshEmbeddingAfterTagging,
} from "./crawlerUtils";

describe("normalizeBrowserUserAgent", () => {
  it("drops the headless marker and reduces the version", () => {
    expect(
      normalizeBrowserUserAgent(
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/154.0.8037.57 Safari/537.36",
      ),
    ).toBe(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36",
    );
  });

  it("reduces the full version that headless-shell reports", () => {
    expect(
      normalizeBrowserUserAgent(
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.7922.47 Safari/537.36",
      ),
    ).toBe(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
    );
  });

  it("keeps an already reduced user agent and its platform unchanged", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";
    expect(normalizeBrowserUserAgent(ua)).toBe(ua);
  });
});

describe("shouldEmbedAfterCrawl", () => {
  it("embeds successful and unknown-status crawls", () => {
    expect(shouldEmbedAfterCrawl(200, false)).toBe(true);
    expect(shouldEmbedAfterCrawl(302, false)).toBe(true);
    expect(shouldEmbedAfterCrawl(null, false)).toBe(true);
  });

  it("skips error pages", () => {
    expect(shouldEmbedAfterCrawl(404, false)).toBe(false);
    expect(shouldEmbedAfterCrawl(500, false)).toBe(false);
  });

  it("skips bot-challenge pages even when they return 200", () => {
    expect(shouldEmbedAfterCrawl(200, true)).toBe(false);
    expect(shouldEmbedAfterCrawl(null, true)).toBe(false);
  });
});

describe("shouldRefreshEmbeddingAfterTagging", () => {
  it("refreshes when the tag job received an embedding from the preceding embed job", () => {
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "pending",
          link: { crawlStatusCode: 200, readerViewReasons: null },
        },
        true,
      ),
    ).toBe(true);
  });

  it("refreshes when an already-indexed or in-flight bookmark is re-tagged", () => {
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "success",
          link: { crawlStatusCode: 200, readerViewReasons: null },
        },
        false,
      ),
    ).toBe(true);
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "pending",
          link: { crawlStatusCode: 200, readerViewReasons: null },
        },
        false,
      ),
    ).toBe(true);
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "success",
          link: null,
        },
        false,
      ),
    ).toBe(true);
  });

  it("skips when the bookmark was not embedded before tagging", () => {
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: null,
          link: { crawlStatusCode: 404, readerViewReasons: null },
        },
        false,
      ),
    ).toBe(false);
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: null,
          link: null,
        },
        false,
      ),
    ).toBe(false);
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "failure",
          link: { crawlStatusCode: 200, readerViewReasons: null },
        },
        false,
      ),
    ).toBe(false);
  });

  it("skips error and challenge pages even if the bookmark had a prior embedding", () => {
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "success",
          link: { crawlStatusCode: 404, readerViewReasons: null },
        },
        false,
      ),
    ).toBe(false);
    expect(
      shouldRefreshEmbeddingAfterTagging(
        {
          embeddingStatus: "success",
          link: {
            crawlStatusCode: 200,
            readerViewReasons: ["challenge_page"],
          },
        },
        false,
      ),
    ).toBe(false);
  });
});
