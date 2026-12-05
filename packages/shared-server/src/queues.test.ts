import { describe, expect, it } from "vitest";

import serverConfig from "@karakeep/shared/config";

import { buildCrawlIdempotencyKey, getAffectedEmbeddingSlots } from "./queues";

describe("buildCrawlIdempotencyKey", () => {
  it("gives the same key whether a flag is left out or set to its default", () => {
    expect(
      buildCrawlIdempotencyKey({
        bookmarkId: "b1",
        archiveFullPage: true,
        offlineCopiesOnly: true,
      }),
    ).toBe(
      buildCrawlIdempotencyKey({
        offlineCopiesOnly: true,
        storePdf: false,
        archiveFullPage: true,
        bookmarkId: "b1",
      }),
    );
  });

  it("gives different keys for different crawls", () => {
    const base = { bookmarkId: "b1", archiveFullPage: true };
    expect(buildCrawlIdempotencyKey(base)).not.toBe(
      buildCrawlIdempotencyKey({ ...base, offlineCopiesOnly: true }),
    );
    expect(buildCrawlIdempotencyKey(base)).not.toBe(
      buildCrawlIdempotencyKey({ ...base, runInference: false }),
    );
  });
});

describe("getAffectedEmbeddingSlots", () => {
  it("only refreshes the search profile for a note edit", () => {
    expect(getAffectedEmbeddingSlots({ note: true })).toEqual(["search"]);
  });

  it("only refreshes the search profile for tag and link metadata changes", () => {
    expect(getAffectedEmbeddingSlots({ tags: true })).toEqual(["search"]);
    expect(getAffectedEmbeddingSlots({ linkMetadata: true })).toEqual([
      "search",
    ]);
  });

  it("refreshes both vectors for title, summary and content changes", () => {
    expect(getAffectedEmbeddingSlots({ title: true })).toEqual([
      "search",
      "similar",
    ]);
    expect(getAffectedEmbeddingSlots({ summary: true })).toEqual([
      "search",
      "similar",
    ]);
    expect(getAffectedEmbeddingSlots({ content: true })).toEqual([
      "search",
      "similar",
    ]);
  });

  it("only refreshes the search profile when similar articles are disabled", () => {
    const original = serverConfig.embedding.enableSimilarArticles;
    serverConfig.embedding.enableSimilarArticles = false;
    try {
      expect(getAffectedEmbeddingSlots({ title: true })).toEqual(["search"]);
      expect(getAffectedEmbeddingSlots({ summary: true })).toEqual(["search"]);
      expect(getAffectedEmbeddingSlots({ content: true })).toEqual(["search"]);
    } finally {
      serverConfig.embedding.enableSimilarArticles = original;
    }
  });

  it("returns nothing when no embedding input changed", () => {
    expect(getAffectedEmbeddingSlots({})).toEqual([]);
    // Archiving/favouriting doesn't feed any embedding text.
    expect(
      getAffectedEmbeddingSlots({ title: false, note: false, tags: false }),
    ).toEqual([]);
  });
});
