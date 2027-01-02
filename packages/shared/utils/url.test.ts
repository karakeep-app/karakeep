import { describe, expect, it } from "vitest";

import {
  addMissingScheme,
  getDisplayDomain,
  isAllowedBookmarkUrl,
  isKnownLinkShortener,
  resolveShortenedBookmarkUrl,
  setUrlHostnameFromResolvedAddress,
  stripTrackingParams,
} from "./url";

describe("setUrlHostnameFromResolvedAddress", () => {
  it("sets IPv4 addresses as URL hostnames", () => {
    const url = new URL("http://chrome:9222");

    setUrlHostnameFromResolvedAddress(url, "172.18.0.3");

    expect(url.toString()).toBe("http://172.18.0.3:9222/");
    expect(url.hostname).toBe("172.18.0.3");
  });

  it("brackets IPv6 addresses before assigning them to URL hostnames", () => {
    const url = new URL("http://chrome:9222");

    setUrlHostnameFromResolvedAddress(url, "fd3a:d485:7e1d:e::3");

    expect(url.toString()).toBe("http://[fd3a:d485:7e1d:e::3]:9222/");
    expect(url.hostname).toBe("[fd3a:d485:7e1d:e::3]");
  });

  it("preserves the existing path and query", () => {
    const url = new URL("http://chrome:9222/json/version?check=true");

    setUrlHostnameFromResolvedAddress(url, "fd3a:d485:7e1d:e::3");

    expect(url.toString()).toBe(
      "http://[fd3a:d485:7e1d:e::3]:9222/json/version?check=true",
    );
  });
});

describe("isAllowedBookmarkUrl", () => {
  it("accepts http and https URLs", () => {
    expect(isAllowedBookmarkUrl("http://example.com")).toBe(true);
    expect(isAllowedBookmarkUrl("https://example.com/path?q=1#frag")).toBe(
      true,
    );
  });

  it("rejects script-executing schemes", () => {
    expect(isAllowedBookmarkUrl("javascript:alert(document.cookie)")).toBe(
      false,
    );
    expect(
      isAllowedBookmarkUrl("data:text/html,<script>alert(1)</script>"),
    ).toBe(false);
    expect(isAllowedBookmarkUrl("vbscript:MsgBox(1)")).toBe(false);
  });

  it("rejects scheme casing and whitespace tricks", () => {
    expect(isAllowedBookmarkUrl("JaVaScRiPt:alert(1)")).toBe(false);
    expect(isAllowedBookmarkUrl(" javascript:alert(1)")).toBe(false);
    expect(isAllowedBookmarkUrl("java\tscript:alert(1)")).toBe(false);
  });

  it("rejects other non-web schemes", () => {
    expect(isAllowedBookmarkUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedBookmarkUrl("ftp://example.com/file")).toBe(false);
    expect(isAllowedBookmarkUrl("chrome://settings")).toBe(false);
  });

  it("rejects strings that are not URLs", () => {
    expect(isAllowedBookmarkUrl("not a url")).toBe(false);
    expect(isAllowedBookmarkUrl("")).toBe(false);
  });
});

describe("isKnownLinkShortener", () => {
  it("matches known shortener hosts", () => {
    expect(isKnownLinkShortener("https://search.app/abc123")).toBe(true);
    expect(isKnownLinkShortener("https://share.google/xyz")).toBe(true);
  });

  it("does not match ordinary destination hosts", () => {
    expect(isKnownLinkShortener("https://example.com/article")).toBe(false);
    expect(isKnownLinkShortener("https://news.google.com/story")).toBe(false);
  });

  it("does not match lookalike hosts that merely contain a shortener", () => {
    expect(isKnownLinkShortener("https://search.app.evil.com/")).toBe(false);
    expect(isKnownLinkShortener("https://notsearch.app/")).toBe(false);
  });

  it("returns false for non-URL input", () => {
    expect(isKnownLinkShortener("not a url")).toBe(false);
    expect(isKnownLinkShortener("")).toBe(false);
  });

  it("matches only the exact host, not subdomains", () => {
    // Google emits the bare hosts; we keep the trust boundary tight.
    expect(isKnownLinkShortener("https://www.search.app/abc")).toBe(false);
    expect(isKnownLinkShortener("https://l.share.google/xyz")).toBe(false);
  });
});

describe("resolveShortenedBookmarkUrl", () => {
  it("returns the resolved URL when a known shortener redirects elsewhere", () => {
    expect(
      resolveShortenedBookmarkUrl(
        "https://search.app/abc123",
        "https://realsite.com/article",
      ),
    ).toBe("https://realsite.com/article");
    expect(
      resolveShortenedBookmarkUrl(
        "https://share.google/xyz",
        "https://news.example.com/story?id=5",
      ),
    ).toBe("https://news.example.com/story?id=5");
  });

  it("returns undefined when the original URL is not a known shortener", () => {
    expect(
      resolveShortenedBookmarkUrl(
        "https://example.com/short",
        "https://example.com/canonical",
      ),
    ).toBeUndefined();
  });

  it("returns undefined when the crawler did not change the URL", () => {
    expect(
      resolveShortenedBookmarkUrl(
        "https://search.app/abc",
        "https://search.app/abc",
      ),
    ).toBeUndefined();
  });

  it("ignores differences that are only URL normalization", () => {
    // The crawler reports the URL as the browser (or fetch) serializes it,
    // so a no-redirect input can come back with a lowercased host, a default
    // port dropped, or a "/" path added. None of that is a resolution.
    expect(
      resolveShortenedBookmarkUrl(
        "https://SEARCH.APP/abc",
        "https://search.app/abc",
      ),
    ).toBeUndefined();
    expect(
      resolveShortenedBookmarkUrl(
        "https://search.app:443/abc",
        "https://search.app/abc",
      ),
    ).toBeUndefined();
    expect(
      resolveShortenedBookmarkUrl(
        "https://share.google",
        "https://share.google/",
      ),
    ).toBeUndefined();
  });

  it("returns undefined when the resolved URL is not a safe web URL", () => {
    // A shortener must never be able to rewrite a bookmark to a dangerous scheme.
    expect(
      resolveShortenedBookmarkUrl(
        "https://search.app/abc",
        "javascript:alert(document.cookie)",
      ),
    ).toBeUndefined();
    expect(
      resolveShortenedBookmarkUrl(
        "https://search.app/abc",
        "file:///etc/passwd",
      ),
    ).toBeUndefined();
  });

  it("returns undefined for a lookalike shortener host", () => {
    expect(
      resolveShortenedBookmarkUrl(
        "https://search.app.evil.com/abc",
        "https://evil.com/payload",
      ),
    ).toBeUndefined();
  });
});

describe("addMissingScheme", () => {
  it.each([
    ["nytimes.com/some-article", "https://nytimes.com/some-article"],
    ["www.example.co.uk", "https://www.example.co.uk"],
    ["Example.com/a?b=c#d", "https://Example.com/a?b=c#d"],
    ["  example.com ", "https://example.com"],
  ])("adds https:// to %j", (text, expected) => {
    expect(addMissingScheme(text)).toBe(expected);
  });

  it.each([
    "http://example.com",
    "https://example.com/a",
    "javascript:alert(1)",
    "groceries",
    "read nytimes.com later",
    "e.g.",
    "1.2.3",
    "v1.2.3",
    "me@example.com",
    "- [ ] example.com",
    "example.com\nexample.org",
  ])("leaves %j alone", (text) => {
    expect(addMissingScheme(text)).toBe(text);
  });
});

describe("getDisplayDomain", () => {
  it("strips leading www. from hostnames", () => {
    expect(getDisplayDomain("https://www.example.com/path")).toBe(
      "example.com",
    );
    expect(getDisplayDomain("https://sub.example.com/path")).toBe(
      "sub.example.com",
    );
  });

  it("optionally includes non-default ports", () => {
    expect(getDisplayDomain("http://www.example.com:8080/path")).toBe(
      "example.com",
    );
    expect(
      getDisplayDomain("http://www.example.com:8080/path", {
        includePort: true,
      }),
    ).toBe("example.com:8080");
  });

  it("falls back to the original string for invalid URLs", () => {
    expect(getDisplayDomain("not-a-url")).toBe("not-a-url");
  });
});

describe("stripTrackingParams", () => {
  it("removes tracking params and keeps the rest", () => {
    expect(
      stripTrackingParams(
        "https://example.com/post?id=42&utm_source=newsletter&UTM_Medium=email&fbclid=abc#section",
      ),
    ).toBe("https://example.com/post?id=42#section");
  });

  it("drops the query string when only tracking params were present", () => {
    expect(
      stripTrackingParams("https://example.com/a?gclid=1&mc_cid=2&mc_eid=3"),
    ).toBe("https://example.com/a");
  });

  it("keeps the remaining params byte for byte", () => {
    expect(
      stripTrackingParams(
        "https://example.com/search?q=a%20b+c&flag&utm_campaign=x&x=%2F",
      ),
    ).toBe("https://example.com/search?q=a%20b+c&flag&x=%2F");
  });

  it("leaves the rest of the URL as written", () => {
    expect(stripTrackingParams("https://example.com?utm_source=rss")).toBe(
      "https://example.com",
    );
    expect(
      stripTrackingParams("HTTPS://Example.com:443/A?utm_source=rss&b=1"),
    ).toBe("HTTPS://Example.com:443/A?b=1");
  });

  it("ignores a ? inside the fragment", () => {
    const url = "https://example.com/#/route?utm_source=rss";
    expect(stripTrackingParams(url)).toBe(url);
  });

  it("returns URLs without tracking params unchanged", () => {
    for (const url of [
      "https://example.com",
      "https://example.com/path/?ref=home&source=rss&id=1",
      "https://example.com/?utm=1&gclid_like=2",
      "not a url",
    ]) {
      expect(stripTrackingParams(url)).toBe(url);
    }
  });
});
