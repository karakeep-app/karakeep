import { describe, expect, it } from "vitest";

import { isValidMetadataValue, parseDateValue } from "./htmlMetadata";

describe("isValidMetadataValue", () => {
  it("rejects interstitial phrases as publisher names", () => {
    for (const bad of [
      "Prove your humanity",
      "Just a moment...",
      "One moment, please...",
      "Pardon Our Interruption",
      "Vercel Security Checkpoint",
      "Access Denied",
      "Are you a robot?",
      "Log in or sign up to view",
    ]) {
      expect(isValidMetadataValue(bad, { propName: "publisher" })).toBe(false);
    }
    expect(isValidMetadataValue("Reddit", { propName: "publisher" })).toBe(
      true,
    );
  });

  it("rejects numeric and UI-label author values", () => {
    expect(isValidMetadataValue("123456", { propName: "author" })).toBe(false);
    expect(isValidMetadataValue("Changes by", { propName: "author" })).toBe(
      false,
    );
    expect(isValidMetadataValue("Jane Doe", { propName: "author" })).toBe(true);
  });

  it("rejects placeholder images regardless of their file extension", () => {
    for (const bad of [
      "https://s0.wp.com/i/blank.jpg",
      "https://example.com/spacer.webp",
      "https://example.com/pixel.jpeg",
      "https://example.com/transparent.png",
      "https://example.com/1x1.gif",
      "https://example.com/favicon.ico",
    ]) {
      expect(isValidMetadataValue(bad, { propName: "image" })).toBe(false);
    }
    expect(
      isValidMetadataValue("https://example.com/images/photo.jpg", {
        propName: "image",
      }),
    ).toBe(true);
    expect(
      isValidMetadataValue("https://example.com/blank-slate.jpg", {
        propName: "image",
      }),
    ).toBe(true);
  });
});

describe("parseDateValue", () => {
  it("normalizes valid dates and ignores invalid values", () => {
    expect(parseDateValue("2009-10-24T23:57:33-07:00")).toBe(
      "2009-10-25T06:57:33.000Z",
    );
    expect(parseDateValue("")).toBeUndefined();
    expect(parseDateValue("not-a-date")).toBeUndefined();
    expect(parseDateValue("Chapter 7")).toBeUndefined();
    expect(parseDateValue(null)).toBeUndefined();
  });
});
