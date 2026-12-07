import { describe, expect, it } from "vitest";

import {
  normalizeBrowserUserAgent,
  shouldEmbedAfterCrawl,
} from "./crawlerUtils";

describe("shouldEmbedAfterCrawl", () => {
  it("keeps successful and redirected pages", () => {
    expect(shouldEmbedAfterCrawl(200, false)).toBe(true);
    expect(shouldEmbedAfterCrawl(302, false)).toBe(true);
    // Pages fetched without a status code (e.g. from a feed) are fine.
    expect(shouldEmbedAfterCrawl(null, false)).toBe(true);
  });

  it("skips error pages", () => {
    expect(shouldEmbedAfterCrawl(404, false)).toBe(false);
    expect(shouldEmbedAfterCrawl(500, false)).toBe(false);
  });

  it("skips bot walls even when they serve a 200", () => {
    expect(shouldEmbedAfterCrawl(200, true)).toBe(false);
  });

  it("keeps pages whose content a site adapter provided", () => {
    // The browser may be blocked while the adapter fetched the real content.
    expect(shouldEmbedAfterCrawl(403, true, true)).toBe(true);
    expect(shouldEmbedAfterCrawl(200, true, true)).toBe(true);
    expect(shouldEmbedAfterCrawl(500, false, true)).toBe(true);
    expect(shouldEmbedAfterCrawl(404, false, true)).toBe(true);
  });
});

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
