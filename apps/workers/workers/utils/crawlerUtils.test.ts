import { describe, expect, it } from "vitest";

import { normalizeBrowserUserAgent, redactUrlForLogging } from "./crawlerUtils";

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

describe("redactUrlForLogging", () => {
  it("drops the query string and userinfo, keeping origin and path", () => {
    expect(
      redactUrlForLogging(
        "https://user:secret@example.com/reset/page?token=abc123&next=//evil#frag",
      ),
    ).toBe("https://example.com/reset/page");
  });

  it("keeps a URL without credentials or query unchanged", () => {
    expect(redactUrlForLogging("https://example.com/a/b")).toBe(
      "https://example.com/a/b",
    );
  });

  it("returns a placeholder for input that can't be parsed", () => {
    expect(redactUrlForLogging("not a url")).toBe("<invalid url>");
  });
});
