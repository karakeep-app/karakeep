import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { CustomTestContext } from "../testUtils";
import { defaultBeforeEach } from "../testUtils";
import { createSemanticSearchRateLimitMiddleware } from "./bookmarks";

const searchMocks = vi.hoisted(() => ({
  search: vi.fn(),
  vectorSearch: vi.fn(),
  buildEmbeddingClient: vi.fn(),
  getVectorStoreClient: vi.fn(),
  getRateLimitClient: vi.fn(),
  checkRateLimit: vi.fn(),
}));
const originalSemanticSearchFeature =
  serverConfig.experimentalFeatures.semanticSearch;
const originalEmbeddingAutoIndexing = serverConfig.embedding.enableAutoIndexing;

vi.mock("@karakeep/shared-server/inference", () => ({
  EmbeddingClientFactory: {
    build: searchMocks.buildEmbeddingClient,
  },
}));

vi.mock("@karakeep/shared/search", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/search")>()),
  getSearchClient: vi.fn(async () => ({ search: searchMocks.search })),
}));

vi.mock("@karakeep/shared/vectorStore", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/vectorStore")>()),
  getVectorStoreClient: searchMocks.getVectorStoreClient,
}));

vi.mock("@karakeep/shared/ratelimiting", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/ratelimiting")>()),
  getRateLimitClient: searchMocks.getRateLimitClient,
}));

beforeEach<CustomTestContext>(async (context) => {
  await defaultBeforeEach(true)(context);
  searchMocks.search.mockReset();
  searchMocks.vectorSearch.mockReset();
  searchMocks.buildEmbeddingClient.mockReset();
  searchMocks.getVectorStoreClient.mockReset();
  searchMocks.getRateLimitClient.mockReset();
  searchMocks.checkRateLimit.mockReset();
  searchMocks.getVectorStoreClient.mockResolvedValue({
    search: searchMocks.vectorSearch,
  });
  searchMocks.getRateLimitClient.mockResolvedValue(null);
  serverConfig.experimentalFeatures.semanticSearch = true;
  serverConfig.embedding.enableAutoIndexing = true;
});

afterAll(() => {
  serverConfig.experimentalFeatures.semanticSearch =
    originalSemanticSearchFeature;
  serverConfig.embedding.enableAutoIndexing = originalEmbeddingAutoIndexing;
});

function mockEmbeddingInfra() {
  const generateEmbeddingFromText = vi.fn(async () => ({
    embeddings: [[0.1, 0.2]],
    promptTokens: 1,
    totalTokens: 1,
  }));
  searchMocks.buildEmbeddingClient.mockReturnValue({
    generateEmbeddingFromText,
  });
  return generateEmbeddingFromText;
}

describe("bookmark search modes", () => {
  test<CustomTestContext>("rejects semantic modes when the experimental feature is disabled", async ({
    apiCallers,
  }) => {
    serverConfig.experimentalFeatures.semanticSearch = false;

    await expect(
      apiCallers[0].bookmarks.searchBookmarks({
        text: "query",
        searchMode: "semantic",
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Semantic search is not enabled",
    });
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled();
  });

  test.each(["semantic", "hybrid"] as const)(
    "rate limits %s search",
    async (searchMode) => {
      const next = vi.fn().mockResolvedValue("ok");
      searchMocks.checkRateLimit.mockResolvedValue({ allowed: true });
      searchMocks.getRateLimitClient.mockResolvedValue({
        checkRateLimit: searchMocks.checkRateLimit,
      });
      const wasRateLimitingEnabled = serverConfig.rateLimiting.enabled;
      serverConfig.rateLimiting.enabled = true;

      try {
        const result = await createSemanticSearchRateLimitMiddleware<string>()({
          path: "bookmarks.searchBookmarks",
          ctx: {
            req: { ip: "127.0.0.1" },
            user: { id: "user-123" },
          },
          input: { searchMode },
          next,
        });

        expect(result).toBe("ok");
        expect(searchMocks.checkRateLimit).toHaveBeenCalledWith(
          {
            name: "bookmarks.searchBookmarks.semantic",
            windowMs: 60_000,
            maxRequests: 300,
          },
          "user:user-123:bookmarks.searchBookmarks",
        );
      } finally {
        serverConfig.rateLimiting.enabled = wasRateLimitingEnabled;
      }
    },
  );

  test("does not apply the semantic search rate limit to full-text search", async () => {
    const next = vi.fn().mockResolvedValue("ok");
    const wasRateLimitingEnabled = serverConfig.rateLimiting.enabled;
    serverConfig.rateLimiting.enabled = true;

    try {
      const result = await createSemanticSearchRateLimitMiddleware<string>()({
        path: "bookmarks.searchBookmarks",
        ctx: {
          req: { ip: "127.0.0.1" },
          user: { id: "user-123" },
        },
        input: { searchMode: "fts" },
        next,
      });

      expect(result).toBe("ok");
      expect(searchMocks.getRateLimitClient).not.toHaveBeenCalled();
    } finally {
      serverConfig.rateLimiting.enabled = wasRateLimitingEnabled;
    }
  });

  test<CustomTestContext>("defaults to full-text search", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "full text result",
    });
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    });

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "result",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("scopes both hybrid searches before ranking", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];
    const list = await api.lists.create({ name: "Reading", icon: "📚" });
    const bookmark = await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "reading",
    });
    await api.lists.addToList({ listId: list.id, bookmarkId: bookmark.id });
    mockEmbeddingInfra();
    searchMocks.search.mockResolvedValue({ hits: [] });
    searchMocks.vectorSearch.mockResolvedValue({ hits: [] });

    await api.bookmarks.searchBookmarks({
      text: "reading",
      scope: { type: "list", id: list.id },
      searchMode: "hybrid",
    });

    const scoped = expect.objectContaining({
      filter: [{ type: "in", field: "id", values: [bookmark.id] }],
    });
    expect(searchMocks.search).toHaveBeenCalledWith(scoped);
    expect(searchMocks.vectorSearch).toHaveBeenCalledWith(scoped);
  });

  test<CustomTestContext>("never falls back to global search for empty or inaccessible collections", async ({
    apiCallers,
  }) => {
    const list = await apiCallers[0].lists.create({
      name: "Private",
      icon: "📚",
    });
    const input = {
      text: "query",
      scope: { type: "list" as const, id: list.id },
    };
    searchMocks.search.mockResolvedValue({ hits: [] });
    await apiCallers[0].bookmarks.searchBookmarks(input);
    expect(searchMocks.search).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: [{ type: "in", field: "id", values: [] }],
      }),
    );
    await expect(
      apiCallers[1].bookmarks.searchBookmarks(input),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(searchMocks.search).toHaveBeenCalledTimes(1);
  });

  test<CustomTestContext>("pages full-text results by asking for one extra hit", async ({
    apiCallers,
  }) => {
    const [first, second] = await Promise.all(
      ["paged one", "paged two"].map((text) =>
        apiCallers[0].bookmarks.createBookmark({
          type: BookmarkTypes.TEXT,
          text,
        }),
      ),
    );
    searchMocks.search.mockResolvedValueOnce({
      hits: [{ id: first.id }, { id: second.id }],
      processingTimeMs: 1,
    });
    const page1 = await apiCallers[0].bookmarks.searchBookmarks({
      text: "paged",
      limit: 1,
    });
    expect(searchMocks.search).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 2, offset: 0, rankByRelevance: true }),
    );
    expect(page1.bookmarks.map((item) => item.id)).toEqual([first.id]);
    expect(page1.nextCursor).toEqual({ ver: 1, offset: 1 });

    searchMocks.search.mockResolvedValueOnce({
      hits: [{ id: second.id }],
      processingTimeMs: 1,
    });
    const page2 = await apiCallers[0].bookmarks.searchBookmarks({
      text: "paged",
      limit: 1,
      cursor: page1.nextCursor!,
    });
    expect(page2.bookmarks.map((item) => item.id)).toEqual([second.id]);
    expect(page2.nextCursor).toBeNull();
  });

  test<CustomTestContext>("fuses full-text and semantic rankings", async ({
    apiCallers,
  }) => {
    const [ftsOnly, shared, semanticOnly] = await Promise.all(
      ["full text", "shared", "semantic"].map((text) =>
        apiCallers[0].bookmarks.createBookmark({
          type: BookmarkTypes.TEXT,
          text,
        }),
      ),
    );
    searchMocks.search.mockResolvedValue({
      hits: [
        { id: ftsOnly.id, score: 1 },
        { id: shared.id, score: 0.5 },
      ],
      totalHits: 2,
      processingTimeMs: 1,
    });
    searchMocks.vectorSearch.mockResolvedValue({
      hits: [
        { id: semanticOnly.id, score: 0.95 },
        { id: shared.id, score: 0.9 },
      ],
      processingTimeMs: 1,
    });
    const generateEmbeddingFromText = mockEmbeddingInfra();

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "meaningful query",
      searchMode: "hybrid",
    });

    expect(result.bookmarks[0]?.id).toBe(shared.id);
    expect(new Set(result.bookmarks.slice(1).map((item) => item.id))).toEqual(
      new Set([ftsOnly.id, semanticOnly.id]),
    );
    expect(generateEmbeddingFromText).toHaveBeenCalledWith([
      "meaningful query",
    ]);
    expect(searchMocks.vectorSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        vector: [0.1, 0.2],
        limit: 100,
        userId: expect.any(String),
        filter: [],
      }),
    );
    expect(searchMocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 100 }),
    );
  });

  test<CustomTestContext>("fuses full-text candidates in score order", async ({
    apiCallers,
  }) => {
    const [newer, better] = await Promise.all(
      ["newer match", "better match"].map((text) =>
        apiCallers[0].bookmarks.createBookmark({
          type: BookmarkTypes.TEXT,
          text,
        }),
      ),
    );
    // Returned in date order, as the turbopuffer plugin does.
    searchMocks.search.mockResolvedValue({
      hits: [
        { id: newer.id, score: 0.5 },
        { id: better.id, score: 2 },
      ],
      processingTimeMs: 1,
    });
    searchMocks.vectorSearch.mockResolvedValue({
      hits: [],
      processingTimeMs: 1,
    });
    mockEmbeddingInfra();

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "match",
      searchMode: "hybrid",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([
      better.id,
      newer.id,
    ]);
  });

  test<CustomTestContext>("falls back to full-text search when hybrid infrastructure is unavailable", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "fallback result",
    });
    searchMocks.buildEmbeddingClient.mockReturnValue(null);
    searchMocks.getVectorStoreClient.mockResolvedValue(null);
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    });

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "fallback",
      searchMode: "hybrid",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled();
    expect(searchMocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 21, offset: 0 }),
    );
  });

  test<CustomTestContext>("falls back when the hybrid vector store fails to initialize", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "vector initialization fallback",
    });
    mockEmbeddingInfra();
    searchMocks.getVectorStoreClient.mockRejectedValue(
      new Error("vector store unavailable"),
    );
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    });

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "fallback",
      searchMode: "hybrid",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.search).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 21, offset: 0 }),
    );
  });

  test<CustomTestContext>("falls back to a correctly paginated full-text page when hybrid vector search fails", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "runtime fallback",
    });
    mockEmbeddingInfra();
    searchMocks.vectorSearch.mockRejectedValue(
      new Error("vector query unavailable"),
    );
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 41,
      processingTimeMs: 1,
    });

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "fallback",
      searchMode: "hybrid",
      limit: 10,
      cursor: { ver: 1, offset: 40 },
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.search).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ limit: 100 }),
    );
    expect(searchMocks.search).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ limit: 11, offset: 40 }),
    );
  });

  test<CustomTestContext>("falls back when hybrid embedding generation fails", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "embedding fallback",
    });
    const generateEmbeddingFromText = mockEmbeddingInfra();
    generateEmbeddingFromText.mockRejectedValue(
      new Error("embedding provider unavailable"),
    );
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    });

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "fallback",
      searchMode: "hybrid",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.search).toHaveBeenCalledTimes(2);
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("falls back to full-text search for filter-only hybrid queries", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "favourited bookmark",
      favourited: true,
    });
    mockEmbeddingInfra();
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    });

    // A filter-only query has nothing to embed, so hybrid degrades to full-text
    // search, which also means date sorting is allowed again.
    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "is:fav",
      searchMode: "hybrid",
      sortOrder: "desc",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("rejects filter-only semantic queries", async ({
    apiCallers,
  }) => {
    mockEmbeddingInfra();

    await expect(
      apiCallers[0].bookmarks.searchBookmarks({
        text: "is:fav",
        searchMode: "semantic",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("rejects semantic search when its infrastructure is unavailable", async ({
    apiCallers,
  }) => {
    searchMocks.buildEmbeddingClient.mockReturnValue(null);
    searchMocks.getVectorStoreClient.mockResolvedValue(null);

    await expect(
      apiCallers[0].bookmarks.searchBookmarks({
        text: "semantic query",
        searchMode: "semantic",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test<CustomTestContext>("preserves semantic search runtime failures", async ({
    apiCallers,
  }) => {
    mockEmbeddingInfra();
    searchMocks.vectorSearch.mockRejectedValue(
      new Error("vector query unavailable"),
    );

    await expect(
      apiCallers[0].bookmarks.searchBookmarks({
        text: "semantic query",
        searchMode: "semantic",
      }),
    ).rejects.toThrow("vector query unavailable");
    expect(searchMocks.search).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("rejects date sorting for semantic and hybrid search", async ({
    apiCallers,
  }) => {
    mockEmbeddingInfra();

    await expect(
      apiCallers[0].bookmarks.searchBookmarks({
        text: "semantic query",
        searchMode: "hybrid",
        sortOrder: "desc",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test<CustomTestContext>("drops semantic hits below the similarity threshold", async ({
    apiCallers,
  }) => {
    const bookmark = await apiCallers[0].bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "semantic result",
    });
    mockEmbeddingInfra();
    searchMocks.vectorSearch.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 0.9 }],
      processingTimeMs: 1,
    });

    const result = await apiCallers[0].bookmarks.searchBookmarks({
      text: "meaningful query",
      searchMode: "semantic",
    });

    expect(result.bookmarks.map((item) => item.id)).toEqual([bookmark.id]);
    expect(searchMocks.vectorSearch).toHaveBeenCalledWith(
      expect.objectContaining({ rankingScoreThreshold: 0.6 }),
    );
    expect(searchMocks.search).not.toHaveBeenCalled();
  });
});
