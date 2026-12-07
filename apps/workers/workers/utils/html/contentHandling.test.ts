import { describe, expect, test } from "vitest";

import { resolveContentHandling } from "./contentHandling";

describe("resolveContentHandling", () => {
  test("real adapter content is kept even when the render looks blocked", () => {
    expect(
      resolveContentHandling({
        renderBlocked: true,
        contentProvidedByAdapter: true,
        previouslyCrawled: true,
      }),
    ).toEqual({
      discardBlockedContent: false,
      keepPreviousContent: false,
      skipContentUpdate: false,
    });
  });

  test("a blocked render with no adapter content is discarded", () => {
    for (const previouslyCrawled of [true, false]) {
      expect(
        resolveContentHandling({ renderBlocked: true, previouslyCrawled }),
      ).toMatchObject({
        discardBlockedContent: true,
        skipContentUpdate: true,
      });
    }
  });

  test("a stand-in is not recovered content on a blocked render", () => {
    expect(
      resolveContentHandling({
        renderBlocked: true,
        contentIsFallback: true,
        previouslyCrawled: true,
      }),
    ).toMatchObject({
      discardBlockedContent: true,
      skipContentUpdate: true,
    });
  });

  test("a stand-in never replaces content from an earlier crawl", () => {
    expect(
      resolveContentHandling({
        renderBlocked: false,
        contentIsFallback: true,
        previouslyCrawled: true,
      }),
    ).toEqual({
      discardBlockedContent: false,
      keepPreviousContent: true,
      skipContentUpdate: true,
    });
  });

  test("a stand-in is stored on a first crawl", () => {
    expect(
      resolveContentHandling({
        renderBlocked: false,
        contentIsFallback: true,
        previouslyCrawled: false,
      }),
    ).toEqual({
      discardBlockedContent: false,
      keepPreviousContent: false,
      skipContentUpdate: false,
    });
  });
});
