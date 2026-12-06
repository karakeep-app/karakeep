import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, test, vi } from "vitest";

import type { ZEmbeddingsRequest } from "@karakeep/shared-server";
import type { DequeuedJob } from "@karakeep/shared/queueing";
import type { VectorStoreClient } from "@karakeep/shared/vectorStore";
import { bookmarks, users } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  embeddingStatusUpdate,
  isStaleEmbeddingText,
  runIndex,
} from "./workers/embeddingsWorker";

const mocks = await vi.hoisted(async () => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return {
    db: getInMemoryDB(true),
    embeddingsEnqueue: vi.fn(),
    openaiEnqueue: vi.fn(),
    triggerEmbeddingRefresh: vi.fn(),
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
  triggerEmbeddingRefresh: mocks.triggerEmbeddingRefresh,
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
    // A skipped index must not claim the bookmark is indexed, nor queue more
    // work: a newer run owns the vector.
    expect(row.embeddingStatus).not.toBe("success");
    expect(mocks.triggerEmbeddingRefresh).not.toHaveBeenCalled();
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

    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();
    expect(mocks.triggerEmbeddingRefresh).toHaveBeenCalledWith(bookmark.id, {
      groupId: "user-1",
      priority: 0,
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
  it("never confirms an embedding on job completion", () => {
    // Only the index run that persisted the vector marks it as successful, so
    // a skipped index (stale text, deleted bookmark) cannot claim otherwise.
    expect(embeddingStatusUpdate(embedJob, "success")).toBeNull();
    expect(embeddingStatusUpdate(indexJob, "success")).toBeNull();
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

describe("isStaleEmbeddingText", () => {
  it("writes jobs enqueued by an older version as before", () => {
    expect(isStaleEmbeddingText("anything", undefined)).toBe(false);
  });

  it("accepts text that still matches the fingerprint", () => {
    // sha256 of "Title: Hello".
    const hash =
      "41730adf9110f975a446adb425cadb74266084b323ba2fc9e5c12edc17c6f7e3";
    expect(isStaleEmbeddingText("Title: Hello", hash)).toBe(false);
  });

  it("rejects text that changed after the embedding was generated", () => {
    expect(isStaleEmbeddingText("Title: Edited", "not-the-hash")).toBe(true);
  });

  it("rejects a missing text", () => {
    expect(isStaleEmbeddingText(null, "not-the-hash")).toBe(true);
  });

  it("is not stale without current text when there is no fingerprint", () => {
    expect(isStaleEmbeddingText(null, undefined)).toBe(false);
  });
});
