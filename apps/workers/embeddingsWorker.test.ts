import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, test, vi } from "vitest";

import type { ZEmbeddingsRequest } from "@karakeep/shared-server";
import type { DequeuedJob } from "@karakeep/shared/queueing";
import type { VectorStoreClient } from "@karakeep/shared/vectorStore";
import { bookmarks, users } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { embeddingStatusUpdate, runIndex } from "./workers/embeddingsWorker";

const mocks = await vi.hoisted(async () => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return {
    db: getInMemoryDB(true),
    embeddingsEnqueue: vi.fn(),
    openaiEnqueue: vi.fn(),
  };
});

vi.mock("@karakeep/db", async (original) => ({
  ...(await original<typeof import("@karakeep/db")>()),
  db: mocks.db,
}));

vi.mock("@karakeep/shared-server", async (original) => ({
  ...(await original<typeof import("@karakeep/shared-server")>()),
  EmbeddingsQueue: { enqueue: mocks.embeddingsEnqueue },
  OpenAIQueue: { enqueue: mocks.openaiEnqueue },
}));

const db = mocks.db;

type IndexRequest = Extract<ZEmbeddingsRequest, { type: "index" }>;

function buildJob(data: ZEmbeddingsRequest): DequeuedJob<ZEmbeddingsRequest> {
  return {
    id: "job-1",
    data,
    priority: 0,
    runNumber: 0,
    abortSignal: new AbortController().signal,
  };
}

function buildIndexRequest(
  bookmarkId: string,
  overrides: Partial<IndexRequest> = {},
): IndexRequest {
  return {
    type: "index",
    bookmarkId,
    userId: "user-1",
    embedding: [0.1, 0.2],
    ...overrides,
  };
}

function buildVectorStore() {
  const addVectors = vi.fn(async () => undefined);
  const deleteVectors = vi.fn(async () => undefined);
  const client = {
    addVectors,
    deleteVectors,
    deleteUserVectors: vi.fn(),
    search: vi.fn(),
    findSimilar: vi.fn(),
    clearIndex: vi.fn(),
    getHealth: vi.fn(),
  } as unknown as VectorStoreClient;
  return { client, addVectors, deleteVectors };
}

async function createBookmark(embeddingIndexedGeneration?: number) {
  const [user] = await db
    .insert(users)
    .values({
      name: "Test",
      email: `${crypto.randomUUID()}@test.com`,
    })
    .returning();
  const [bookmark] = await db
    .insert(bookmarks)
    .values({
      userId: user.id,
      type: BookmarkTypes.TEXT,
      title: "bookmark",
      embeddingIndexedGeneration,
    })
    .returning();
  return bookmark;
}

async function readBookmark(bookmarkId: string) {
  const [row] = await db
    .select({
      embeddingStatus: bookmarks.embeddingStatus,
      embeddingIndexedGeneration: bookmarks.embeddingIndexedGeneration,
    })
    .from(bookmarks)
    .where(eq(bookmarks.id, bookmarkId));
  return row;
}

describe("runIndex", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("writes the vector and marks the embedding as successful", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 1 })),
      buildIndexRequest(bookmark.id, { generation: 1 }),
    );

    expect(addVectors).toHaveBeenCalledTimes(1);
    const row = await readBookmark(bookmark.id);
    expect(row.embeddingStatus).toBe("success");
    expect(row.embeddingIndexedGeneration).toBe(1);
  });

  test("skips an older generation that a newer vector already superseded", async () => {
    // The reported bug: a crawl-created run must not overwrite a vector that a
    // newer run already indexed.
    const bookmark = await createBookmark(5);
    const { client, addVectors } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 4 })),
      buildIndexRequest(bookmark.id, { generation: 4 }),
    );

    expect(addVectors).not.toHaveBeenCalled();
    const row = await readBookmark(bookmark.id);
    expect(row.embeddingIndexedGeneration).toBe(5);
    // A skipped index must not claim the bookmark is indexed.
    expect(row.embeddingStatus).not.toBe("success");
    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("writes a retry of the generation that is already recorded", async () => {
    const bookmark = await createBookmark(2);
    const { client, addVectors } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 2 })),
      buildIndexRequest(bookmark.id, { generation: 2 }),
    );

    expect(addVectors).toHaveBeenCalledTimes(1);
  });

  test("repairs when a newer run indexes while this one is writing", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    // Simulate a newer index job recording its generation between this run's
    // claim and its post-write read.
    addVectors.mockImplementation(async () => {
      await db
        .update(bookmarks)
        .set({ embeddingIndexedGeneration: 6 })
        .where(eq(bookmarks.id, bookmark.id));
    });

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 5 })),
      buildIndexRequest(bookmark.id, { generation: 5 }),
    );

    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "embed",
      bookmarkId: bookmark.id,
      runTaggingOnComplete: false,
      force: true,
    });
    const row = await readBookmark(bookmark.id);
    expect(row.embeddingStatus).not.toBe("success");
  });

  test("writes without a generation, as jobs from an older version do", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id)),
      buildIndexRequest(bookmark.id),
    );

    expect(addVectors).toHaveBeenCalledTimes(1);
    expect((await readBookmark(bookmark.id)).embeddingStatus).toBe("success");
  });

  test("removes the vector when the bookmark was deleted during indexing", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors, deleteVectors } = buildVectorStore();
    addVectors.mockImplementation(async () => {
      await db.delete(bookmarks).where(eq(bookmarks.id, bookmark.id));
    });

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 1 })),
      buildIndexRequest(bookmark.id, { generation: 1 }),
    );

    expect(deleteVectors).toHaveBeenCalledWith([bookmark.id], {
      userId: "user-1",
    });
  });
});

const embedJob: ZEmbeddingsRequest = {
  type: "embed",
  bookmarkId: "bookmark-1",
  runTaggingOnComplete: true,
};

const indexJob: ZEmbeddingsRequest = {
  type: "index",
  bookmarkId: "bookmark-1",
  userId: "user-1",
  embedding: [0.1, 0.2],
};

const deleteJob: ZEmbeddingsRequest = {
  type: "delete",
  bookmarkId: "bookmark-1",
  userId: "user-1",
};

const deleteUserJob: ZEmbeddingsRequest = {
  type: "delete_user",
  userId: "user-1",
};

describe("embeddingStatusUpdate", () => {
  it("marks success only once an index job persisted the vector", () => {
    expect(embeddingStatusUpdate(embedJob, "success")).toBeNull();
    expect(embeddingStatusUpdate(indexJob, "success")).toEqual({
      value: "success",
      onlyWhenPending: false,
    });
  });

  it("records failures only where the status is still pending", () => {
    expect(embeddingStatusUpdate(embedJob, "failure")).toEqual({
      value: "failure",
      onlyWhenPending: true,
    });
    expect(embeddingStatusUpdate(indexJob, "failure")).toEqual({
      value: "failure",
      onlyWhenPending: true,
    });
  });

  it("never touches the status of a delete job", () => {
    for (const status of ["success", "failure"] as const) {
      expect(embeddingStatusUpdate(deleteJob, status)).toBeNull();
      expect(embeddingStatusUpdate(deleteUserJob, status)).toBeNull();
    }
  });
});
