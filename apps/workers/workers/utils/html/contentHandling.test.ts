import { describe, expect, test } from "vitest";

import { resolveContentHandling } from "./contentHandling";
import { isLikelyChallengePage } from "./interstitials";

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

  test("a stand-in from a page that was read keeps the metadata on a blocked render", () => {
    const resolve = (previouslyCrawled: boolean) =>
      resolveContentHandling({
        renderBlocked: true,
        contentProvidedByAdapter: true,
        contentIsFallback: true,
        previouslyCrawled,
      });

    expect(resolve(false)).toEqual({
      discardBlockedContent: false,
      keepPreviousContent: false,
      skipContentUpdate: false,
    });
    expect(resolve(true)).toEqual({
      discardBlockedContent: false,
      keepPreviousContent: true,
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

  describe("a Reddit login wall as the final URL", () => {
    const wallUrl =
      "https://www.reddit.com/login/?reason=tacfl&dest=https%3A%2F%2Fwww.reddit.com%2Fr%2Fcpp%2Fcomments%2Fabc123%2Fslug%2F";
    // Nothing on the page says it is a wall.
    const wallHtml =
      "<html><body><p>Join Reddit to read more</p></body></html>";
    const renderBlocked = isLikelyChallengePage({
      title: "Log in to Reddit",
      htmlContent: wallHtml,
      url: wallUrl,
    });

    test("counts as a blocked render by URL alone", () => {
      expect(renderBlocked).toBe(true);
      expect(
        isLikelyChallengePage({
          title: "Log in to Reddit",
          htmlContent: wallHtml,
        }),
      ).toBe(false);
    });

    test("a post page that merely talks about logging in is not blocked", () => {
      expect(
        isLikelyChallengePage({
          title: "Log in to Reddit",
          htmlContent: wallHtml,
          url: "https://www.reddit.com/r/cpp/comments/abc123/log_in/",
        }),
      ).toBe(false);
    });

    test("a recrawl keeps the previous content", () => {
      expect(
        resolveContentHandling({ renderBlocked, previouslyCrawled: true }),
      ).toEqual({
        discardBlockedContent: true,
        keepPreviousContent: false,
        skipContentUpdate: true,
      });
    });

    test("a first crawl stores no content from the wall", () => {
      expect(
        resolveContentHandling({ renderBlocked, previouslyCrawled: false }),
      ).toMatchObject({
        discardBlockedContent: true,
        skipContentUpdate: true,
      });
    });

    test("recovered post content is still kept", () => {
      expect(
        resolveContentHandling({
          renderBlocked,
          contentProvidedByAdapter: true,
          previouslyCrawled: true,
        }).skipContentUpdate,
      ).toBe(false);
    });
  });
});
