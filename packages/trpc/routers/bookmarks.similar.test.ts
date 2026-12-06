import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookmarks } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { APICallerType, CustomTestContext, TestDB } from "../testUtils";
import { defaultBeforeEach } from "../testUtils";

const vectorMocks = vi.hoisted(() => ({
  getVectorStoreClient: vi.fn(),
  findSimilar: vi.fn(),
}));

vi.mock("@karakeep/shared/vectorStore", () => ({
  getVectorStoreClient: vectorMocks.getVectorStoreClient,
}));

beforeEach<CustomTestContext>(async (context) => {
  vi.clearAllMocks();
  await defaultBeforeEach(true)(context);
  vectorMocks.getVectorStoreClient.mockResolvedValue({
    findSimilar: vectorMocks.findSimilar,
  });
  vectorMocks.findSimilar.mockResolvedValue({
    hits: [],
    hasMore: false,
    processingTimeMs: 0,
  });
});

async function createBookmark(
  db: TestDB,
  api: APICallerType["bookmarks"],
  opts: { embeddingStatus?: "success" | "pending" | "failure" | null } = {},
) {
  const bookmark = await api.createBookmark({
    type: BookmarkTypes.TEXT,
    text: `Content for ${Math.random()}`,
  });
  if (opts.embeddingStatus !== undefined) {
    await db
      .update(bookmarks)
      .set({ embeddingStatus: opts.embeddingStatus })
      .where(eq(bookmarks.id, bookmark.id));
  }
  return bookmark;
}

describe("bookmarks.getSimilarBookmarks", () => {
  test<CustomTestContext>("returns neighbours in similarity order and skips the anchor", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].bookmarks;
    const source = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    const first = await createBookmark(db, api, { embeddingStatus: "success" });
    const second = await createBookmark(db, api, {
      embeddingStatus: "success",
    });

    vectorMocks.findSimilar.mockResolvedValue({
      hits: [
        { id: second.id, score: 0.9 },
        // The anchor should never be shown even if a store returns it.
        { id: source.id, score: 0.8 },
        { id: first.id, score: 0.7 },
      ],
      hasMore: false,
      processingTimeMs: 1,
    });

    const res = await api.getSimilarBookmarks({ bookmarkId: source.id });

    expect(vectorMocks.findSimilar).toHaveBeenCalledWith({
      userId: source.userId,
      id: source.id,
      limit: 20,
      offset: 0,
      rankingScoreThreshold: 0.6,
    });
    expect(res.bookmarks.map((b) => b.id)).toEqual([second.id, first.id]);
    expect(res.nextCursor).toBeNull();
  });

  test<CustomTestContext>("pages through vector-store offsets", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].bookmarks;
    const source = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    const first = await createBookmark(db, api, { embeddingStatus: "success" });
    const second = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    const third = await createBookmark(db, api, { embeddingStatus: "success" });

    vectorMocks.findSimilar.mockResolvedValueOnce({
      hits: [
        { id: first.id, score: 0.9 },
        { id: second.id, score: 0.8 },
      ],
      hasMore: true,
      processingTimeMs: 1,
    });

    const firstPage = await api.getSimilarBookmarks({
      bookmarkId: source.id,
      limit: 2,
    });
    expect(vectorMocks.findSimilar).toHaveBeenLastCalledWith({
      userId: source.userId,
      id: source.id,
      limit: 2,
      offset: 0,
      rankingScoreThreshold: 0.6,
    });
    expect(firstPage.bookmarks.map((b) => b.id)).toEqual([first.id, second.id]);
    expect(firstPage.nextCursor).toEqual({ offset: 2 });

    vectorMocks.findSimilar.mockResolvedValueOnce({
      hits: [{ id: third.id, score: 0.7 }],
      hasMore: false,
      processingTimeMs: 1,
    });
    const secondPage = await api.getSimilarBookmarks({
      bookmarkId: source.id,
      limit: 2,
      cursor: firstPage.nextCursor,
    });
    expect(vectorMocks.findSimilar).toHaveBeenLastCalledWith({
      userId: source.userId,
      id: source.id,
      limit: 2,
      offset: 2,
      rankingScoreThreshold: 0.6,
    });
    expect(secondPage.bookmarks.map((b) => b.id)).toEqual([third.id]);
    expect(secondPage.nextCursor).toBeNull();
  });

  test<CustomTestContext>("scans past a page that only contained archived bookmarks", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].bookmarks;
    const source = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    const archived = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    const visible = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    await api.updateBookmark({ bookmarkId: archived.id, archived: true });

    vectorMocks.findSimilar
      .mockResolvedValueOnce({
        hits: [
          { id: archived.id, score: 0.9 },
          { id: visible.id, score: 0.8 },
        ],
        hasMore: true,
        processingTimeMs: 1,
      })
      .mockResolvedValueOnce({
        hits: [],
        hasMore: false,
        processingTimeMs: 1,
      });

    const res = await api.getSimilarBookmarks({
      bookmarkId: source.id,
      limit: 2,
    });

    expect(vectorMocks.findSimilar).toHaveBeenNthCalledWith(1, {
      userId: source.userId,
      id: source.id,
      limit: 2,
      offset: 0,
      rankingScoreThreshold: 0.6,
    });
    expect(vectorMocks.findSimilar).toHaveBeenNthCalledWith(2, {
      userId: source.userId,
      id: source.id,
      limit: 1,
      offset: 2,
      rankingScoreThreshold: 0.6,
    });
    expect(res.bookmarks.map((b) => b.id)).toEqual([visible.id]);
    expect(res.nextCursor).toBeNull();
  });

  test<CustomTestContext>("returns nothing without a successful embedding", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].bookmarks;

    for (const embeddingStatus of ["pending", "failure", null] as const) {
      const source = await createBookmark(db, api, { embeddingStatus });
      const res = await api.getSimilarBookmarks({ bookmarkId: source.id });
      expect(res).toEqual({ bookmarks: [], nextCursor: null });
    }
    expect(vectorMocks.findSimilar).not.toHaveBeenCalled();
    expect(vectorMocks.getVectorStoreClient).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("degrades to empty when the vector store is unavailable", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].bookmarks;
    const source = await createBookmark(db, api, {
      embeddingStatus: "success",
    });

    vectorMocks.getVectorStoreClient.mockResolvedValueOnce(null);
    expect(await api.getSimilarBookmarks({ bookmarkId: source.id })).toEqual({
      bookmarks: [],
      nextCursor: null,
    });

    vectorMocks.getVectorStoreClient.mockRejectedValueOnce(
      new Error("meilisearch is down"),
    );
    expect(await api.getSimilarBookmarks({ bookmarkId: source.id })).toEqual({
      bookmarks: [],
      nextCursor: null,
    });

    vectorMocks.getVectorStoreClient.mockResolvedValueOnce({
      findSimilar: vectorMocks.findSimilar,
    });
    vectorMocks.findSimilar.mockRejectedValueOnce(new Error("query failed"));
    expect(await api.getSimilarBookmarks({ bookmarkId: source.id })).toEqual({
      bookmarks: [],
      nextCursor: null,
    });
  });

  test<CustomTestContext>("refuses to rank another user's bookmark", async ({
    apiCallers,
    db,
  }) => {
    const ownerApi = apiCallers[0].bookmarks;
    const otherApi = apiCallers[1].bookmarks;
    const source = await createBookmark(db, ownerApi, {
      embeddingStatus: "success",
    });

    await expect(
      otherApi.getSimilarBookmarks({ bookmarkId: source.id }),
    ).rejects.toThrow("Bookmark not found");
    expect(vectorMocks.findSimilar).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("drops hits that belong to another user", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0].bookmarks;
    const otherApi = apiCallers[1].bookmarks;
    const source = await createBookmark(db, api, {
      embeddingStatus: "success",
    });
    const own = await createBookmark(db, api, { embeddingStatus: "success" });
    const foreign = await createBookmark(db, otherApi, {
      embeddingStatus: "success",
    });

    vectorMocks.findSimilar.mockResolvedValueOnce({
      hits: [
        { id: foreign.id, score: 0.95 },
        { id: own.id, score: 0.8 },
      ],
      hasMore: false,
      processingTimeMs: 1,
    });

    const res = await api.getSimilarBookmarks({ bookmarkId: source.id });
    expect(res.bookmarks.map((b) => b.id)).toEqual([own.id]);
  });
});
