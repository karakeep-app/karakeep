import { describe, expect, it } from "vitest";

import {
  addMissingScheme,
  getDisplayDomain,
  isAllowedBookmarkUrl,
  setUrlHostnameFromResolvedAddress,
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
