import { describe, expect, it } from "vitest";

import type { ZBookmark } from "../types/bookmarks";
import { BookmarkTypes } from "../types/bookmarks";
import {
  getBookmarkDisplayTitle,
  getBookmarkRefreshInterval,
  getTextDisplayTitle,
} from "./bookmarkUtils";

describe("getTextDisplayTitle", () => {
  it("uses the first non-empty line", () => {
    expect(getTextDisplayTitle("\n\n  \nFirst line\nSecond line")).toBe(
      "First line",
    );
  });

  it.each([
    ["# Heading", "Heading"],
    ["### Sub heading", "Sub heading"],
    ["> quoted", "quoted"],
    ["- item", "item"],
    ["* item", "item"],
    ["1. item", "item"],
    ["- [ ] todo", "todo"],
    ["- [x] done", "done"],
    ["**bold** and *italic*", "bold and italic"],
    ["__bold__ and _italic_", "bold and italic"],
    ["some `code` here", "some code here"],
    ["~~gone~~ kept", "gone kept"],
    ["[a link](https://example.com) here", "a link here"],
    ["![alt text](https://example.com/a.png)", "alt text"],
  ])("strips markers from %s", (input, expected) => {
    expect(getTextDisplayTitle(input)).toBe(expected);
  });

  it("leaves underscores and asterisks inside words alone", () => {
    expect(getTextDisplayTitle("snake_case_name and 2*3*4")).toBe(
      "snake_case_name and 2*3*4",
    );
  });

  it("skips fences and horizontal rules", () => {
    expect(getTextDisplayTitle("```ts\nconst a = 1;\n```")).toBe(
      "const a = 1;",
    );
    expect(getTextDisplayTitle("---\nAfter the rule")).toBe("After the rule");
  });

  it("truncates long lines with an ellipsis", () => {
    expect(getTextDisplayTitle("a".repeat(200), 10)).toBe(`${"a".repeat(10)}…`);
  });

  it("returns null when there's no text", () => {
    expect(getTextDisplayTitle("")).toBeNull();
    expect(getTextDisplayTitle("  \n\n---\n")).toBeNull();
  });
});

describe("getBookmarkDisplayTitle", () => {
  const withContent = (content: unknown, title: string | null = null) =>
    ({ title, content }) as unknown as ZBookmark;

  it("prefers the bookmark's own title", () => {
    expect(
      getBookmarkDisplayTitle(
        withContent({ type: BookmarkTypes.TEXT, text: "First line" }, "Mine"),
      ),
    ).toBe("Mine");
  });

  it("names an untitled note after its first line", () => {
    expect(
      getBookmarkDisplayTitle(
        withContent({
          type: BookmarkTypes.TEXT,
          text: "# UX review g6qqdx\nThe rest of it",
        }),
      ),
    ).toBe("UX review g6qqdx");
  });

  it("treats a blank title as no title", () => {
    expect(
      getBookmarkDisplayTitle(
        withContent({ type: BookmarkTypes.TEXT, text: "First line" }, "   "),
      ),
    ).toBe("First line");
    expect(
      getBookmarkDisplayTitle(
        withContent(
          { type: BookmarkTypes.LINK, url: "https://example.com" },
          "   ",
        ),
      ),
    ).toBe("https://example.com");
  });

  it("is null for a note with no text in it", () => {
    expect(
      getBookmarkDisplayTitle(
        withContent({ type: BookmarkTypes.TEXT, text: "" }),
      ),
    ).toBeNull();
  });

  it("falls back on a link's own title, then its URL", () => {
    expect(
      getBookmarkDisplayTitle(
        withContent({
          type: BookmarkTypes.LINK,
          title: "Crawled title",
          url: "https://example.com",
        }),
      ),
    ).toBe("Crawled title");
    expect(
      getBookmarkDisplayTitle(
        withContent({ type: BookmarkTypes.LINK, url: "https://example.com" }),
      ),
    ).toBe("https://example.com");
  });

  it("falls back on an asset's file name", () => {
    expect(
      getBookmarkDisplayTitle(
        withContent({ type: BookmarkTypes.ASSET, fileName: "scan.pdf" }),
      ),
    ).toBe("scan.pdf");
  });
});

describe("getBookmarkRefreshInterval", () => {
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const link = (opts: {
    createdAt: Date;
    modifiedAt: Date | null;
    crawlStatus: "pending" | "success";
    embeddingStatus?: "pending" | "success" | "failure";
  }) =>
    ({
      id: "bookmark",
      createdAt: opts.createdAt,
      modifiedAt: opts.modifiedAt,
      taggingStatus: "success",
      summarizationStatus: "success",
      embeddingStatus: opts.embeddingStatus ?? "success",
      content: {
        type: BookmarkTypes.LINK,
        url: "https://example.com",
        crawlStatus: opts.crawlStatus,
      },
    }) as unknown as ZBookmark;

  it("polls a freshly created bookmark every second", () => {
    const now = new Date();
    expect(
      getBookmarkRefreshInterval(
        link({ createdAt: now, modifiedAt: now, crawlStatus: "pending" }),
      ),
    ).toBe(1000);
  });

  it("stops polling a bookmark that hasn't changed in a long time", () => {
    const longAgo = new Date(Date.now() - WEEK);
    expect(
      getBookmarkRefreshInterval(
        link({ createdAt: longAgo, modifiedAt: null, crawlStatus: "pending" }),
      ),
    ).toBe(false);
  });

  it("polls an old bookmark that was just modified (e.g. recrawled)", () => {
    expect(
      getBookmarkRefreshInterval(
        link({
          createdAt: new Date(Date.now() - WEEK),
          modifiedAt: new Date(),
          crawlStatus: "pending",
        }),
      ),
    ).toBe(1000);
  });

  it("doesn't poll a bookmark that's done loading", () => {
    const now = new Date();
    expect(
      getBookmarkRefreshInterval(
        link({ createdAt: now, modifiedAt: now, crawlStatus: "success" }),
      ),
    ).toBe(false);
  });

  it("doesn't poll for a pending embedding by default", () => {
    const now = new Date();
    expect(
      getBookmarkRefreshInterval(
        link({
          createdAt: now,
          modifiedAt: now,
          crawlStatus: "success",
          embeddingStatus: "pending",
        }),
      ),
    ).toBe(false);
  });

  it("polls a pending embedding only when explicitly asked to", () => {
    const now = new Date();
    expect(
      getBookmarkRefreshInterval(
        link({
          createdAt: now,
          modifiedAt: now,
          crawlStatus: "success",
          embeddingStatus: "pending",
        }),
        { includeEmbedding: true },
      ),
    ).toBe(1000);
  });

  it("back off while only the embedding is still pending", () => {
    const createdAt = new Date(Date.now() - 45 * 1000);
    expect(
      getBookmarkRefreshInterval(
        link({
          createdAt,
          modifiedAt: createdAt,
          crawlStatus: "success",
          embeddingStatus: "pending",
        }),
        { includeEmbedding: true },
      ),
    ).toBe(10_000);
  });

  it("keeps polling a pending embedding past the one-minute mark", () => {
    // Indexing can lag behind the rest of the pipeline (slow crawl, queue
    // backlog, Meilisearch catch-up). Stopping early would leave the preview
    // and reader without related articles until a manual reload.
    const createdAt = new Date(Date.now() - 2 * 60 * 1000);
    expect(
      getBookmarkRefreshInterval(
        link({
          createdAt,
          modifiedAt: createdAt,
          crawlStatus: "success",
          embeddingStatus: "pending",
        }),
        { includeEmbedding: true },
      ),
    ).toBe(10_000);
  });

  it("stops polling a pending embedding after the normal six-hour window", () => {
    const createdAt = new Date(Date.now() - 7 * 60 * 60 * 1000);
    expect(
      getBookmarkRefreshInterval(
        link({
          createdAt,
          modifiedAt: createdAt,
          crawlStatus: "success",
          embeddingStatus: "pending",
        }),
        { includeEmbedding: true },
      ),
    ).toBe(false);
  });

  it("keeps polling while other statuses are pending too", () => {
    const createdAt = new Date(Date.now() - 2 * 60 * 1000);
    const bookmark = link({
      createdAt,
      modifiedAt: createdAt,
      crawlStatus: "success",
      embeddingStatus: "pending",
    });
    // Polling continues normally while the bookmark is still being tagged.
    (bookmark as { taggingStatus: string }).taggingStatus = "pending";
    expect(
      getBookmarkRefreshInterval(bookmark, { includeEmbedding: true }),
    ).toBe(10_000);
  });
});
