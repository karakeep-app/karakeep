import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, test, vi } from "vitest";

import type { ZEmbeddingsRequest } from "@karakeep/shared-server";
import type { DequeuedJob } from "@karakeep/shared/queueing";
import type { VectorStoreClient } from "@karakeep/shared/vectorStore";
import { bookmarks, users } from "@karakeep/db/schema";
import { QueueRetryAfterError } from "@karakeep/shared/queueing";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { EmbeddingClientFactory } from "@karakeep/shared/inference";
import { UncertainVectorWriteError } from "@karakeep/shared/vectorStore";

import {
  embeddingStatusUpdate,
  isStaleEmbeddingText,
  runEmbed,
  runIndex,
} from "./workers/embeddingsWorker";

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
  EmbeddingsQueue: {
    enqueue: mocks.embeddingsEnqueue,
    opts: { defaultJobArgs: { numRetries: 3 }, keepFailedJobs: false },
  },
  OpenAIQueue: { enqueue: mocks.openaiEnqueue },
}));

const db = mocks.db;

type IndexRequest = Extract<ZEmbeddingsRequest, { type: "index" }>;

function buildJob(
  data: ZEmbeddingsRequest,
  runNumber = 0,
): DequeuedJob<ZEmbeddingsRequest> {
  return {
    id: "job-1",
    data,
    priority: 0,
    runNumber,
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
      embeddingNeedsRefresh: bookmarks.embeddingNeedsRefresh,
    })
    .from(bookmarks)
    .where(eq(bookmarks.id, bookmarkId));
  return row;
}

describe("runIndex", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Earlier tests leave a rejected implementation behind; clearAllMocks only
    // drops call history.
    mocks.embeddingsEnqueue.mockReset();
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

  test("releases the write claim when the vector store write fails", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(new Error("store is down"));

    await expect(
      runIndex(
        client,
        buildJob(buildIndexRequest(bookmark.id, { generation: 2 })),
        buildIndexRequest(bookmark.id, { generation: 2 }),
      ),
    ).rejects.toThrow("store is down");

    const row = await readBookmark(bookmark.id);
    expect(row.embeddingIndexedGeneration).toBeNull();
    expect(row.embeddingStatus).not.toBe("success");
    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();

    // The released claim lets an older queued run store the best vector we have.
    addVectors.mockResolvedValue(undefined);
    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 1 })),
      buildIndexRequest(bookmark.id, { generation: 1 }),
    );
    expect(addVectors).toHaveBeenCalledTimes(2);
    expect((await readBookmark(bookmark.id)).embeddingIndexedGeneration).toBe(
      1,
    );
  });

  test("keeps the claim and flags the vector when the write outcome is unknown", async () => {
    // The store may have accepted the write even though its completion check
    // failed, so an older queued run must not be allowed to overwrite it.
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(
      new UncertainVectorWriteError("task may have completed"),
    );

    await expect(
      runIndex(
        client,
        buildJob(buildIndexRequest(bookmark.id, { generation: 2 })),
        buildIndexRequest(bookmark.id, { generation: 2 }),
      ),
    ).rejects.toThrow("task may have completed");

    const row = await readBookmark(bookmark.id);
    expect(row.embeddingIndexedGeneration).toBe(2);
    expect(row.embeddingNeedsRefresh).toBe(true);
    expect(row.embeddingStatus).not.toBe("success");
    // The retry re-writes the same vector, so nothing is re-embedded yet.
    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();

    // The older queued run is rejected at the claim and repairs the store
    // instead of overwriting the possible newer vector.
    addVectors.mockResolvedValue(undefined);
    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 1 })),
      buildIndexRequest(bookmark.id, { generation: 1 }),
    );
    expect(addVectors).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect((await readBookmark(bookmark.id)).embeddingIndexedGeneration).toBe(
      2,
    );
  });

  test("retries the same vector when the unknown write was the last attempt", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(
      new UncertainVectorWriteError("task may have completed"),
    );

    await expect(
      runIndex(
        client,
        buildJob(buildIndexRequest(bookmark.id, { generation: 2 }), 3),
        buildIndexRequest(bookmark.id, { generation: 2 }),
      ),
    ).rejects.toThrow("task may have completed");

    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "index",
      bookmarkId: bookmark.id,
      userId: "user-1",
      embedding: [0.1, 0.2],
      generation: 2,
      repairAttempt: 1,
    });
    // Repairing a write must not pay for another embedding.
    expect(mocks.embeddingsEnqueue.mock.calls[0]![1]).toMatchObject({
      delayMs: 60_000,
    });
    const row = await readBookmark(bookmark.id);
    expect(row.embeddingIndexedGeneration).toBe(2);
    expect(row.embeddingNeedsRefresh).toBe(true);
    expect(row.embeddingStatus).not.toBe("success");
  });

  test("carries the text fingerprint into the write repair", async () => {
    // The text can change while the repair waits out its delay, and an edit's
    // own refresh does nothing when automatic indexing is off. Without the
    // fingerprint the repair would store the old vector and report success.
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(
      new UncertainVectorWriteError("task may have completed"),
    );

    const request = buildIndexRequest(bookmark.id, {
      generation: 2,
      // sha256 of the text built for this bookmark: "Title: bookmark\n\nType: text".
      textHash:
        "f4c01c8e5dbed2c5815c9d9bb0fc4db9345b46ac1497fec874400f1acd2e7488",
    });
    await expect(
      runIndex(client, buildJob(request, 3), request),
    ).rejects.toThrow("task may have completed");

    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "index",
      bookmarkId: bookmark.id,
      generation: 2,
      textHash:
        "f4c01c8e5dbed2c5815c9d9bb0fc4db9345b46ac1497fec874400f1acd2e7488",
      repairAttempt: 1,
    });
  });

  test("retries the same vector when a definite write fails out of attempts", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(new Error("store rejected the write"));

    await expect(
      runIndex(
        client,
        buildJob(buildIndexRequest(bookmark.id, { generation: 2 }), 3),
        buildIndexRequest(bookmark.id, { generation: 2 }),
      ),
    ).rejects.toThrow("store rejected the write");

    // The claim is released, but the usable vector is not thrown away.
    expect(
      (await readBookmark(bookmark.id)).embeddingIndexedGeneration,
    ).toBeNull();
    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "index",
      bookmarkId: bookmark.id,
      embedding: [0.1, 0.2],
      generation: 2,
      repairAttempt: 1,
    });
  });

  test("stops the repair chain once the attempt cap is reached", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(
      new UncertainVectorWriteError("task may have completed"),
    );

    await expect(
      runIndex(
        client,
        buildJob(
          buildIndexRequest(bookmark.id, { generation: 2, repairAttempt: 3 }),
          3,
        ),
        buildIndexRequest(bookmark.id, { generation: 2, repairAttempt: 3 }),
      ),
    ).rejects.toThrow("task may have completed");

    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();
    const row = await readBookmark(bookmark.id);
    // The durable flag keeps the bookmark repairable by the next natural run.
    expect(row.embeddingNeedsRefresh).toBe(true);
    expect(row.embeddingIndexedGeneration).toBe(2);
  });

  test("confirms the vector when a retry after an unknown write succeeds", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValueOnce(
      new UncertainVectorWriteError("task may have completed"),
    );

    await expect(
      runIndex(
        client,
        buildJob(buildIndexRequest(bookmark.id, { generation: 2 })),
        buildIndexRequest(bookmark.id, { generation: 2 }),
      ),
    ).rejects.toThrow("task may have completed");

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 2 }), 1),
      buildIndexRequest(bookmark.id, { generation: 2 }),
    );

    const row = await readBookmark(bookmark.id);
    expect(row.embeddingStatus).toBe("success");
    expect(row.embeddingNeedsRefresh).toBe(false);
    expect(row.embeddingIndexedGeneration).toBe(2);
  });

  test("keeps the vector already in the store when a newer write fails", async () => {
    const bookmark = await createBookmark(1);
    const { client, addVectors } = buildVectorStore();
    addVectors.mockRejectedValue(new Error("store is down"));

    await expect(
      runIndex(
        client,
        buildJob(buildIndexRequest(bookmark.id, { generation: 3 })),
        buildIndexRequest(bookmark.id, { generation: 3 }),
      ),
    ).rejects.toThrow("store is down");

    const row = await readBookmark(bookmark.id);
    expect(row.embeddingIndexedGeneration).toBe(1);
    expect(row.embeddingStatus).not.toBe("success");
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

  test("retries the repair when enqueueing the refresh fails", async () => {
    const bookmark = await createBookmark();
    const { client, addVectors } = buildVectorStore();
    addVectors.mockImplementation(async () => {
      await db
        .update(bookmarks)
        .set({ embeddingIndexedGeneration: 6 })
        .where(eq(bookmarks.id, bookmark.id));
    });
    mocks.embeddingsEnqueue.mockRejectedValueOnce(new Error("queue is down"));

    const error = await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 5 })),
      buildIndexRequest(bookmark.id, { generation: 5 }),
    ).catch((e) => e);

    // Retried after a delay without counting against the job's attempt limit.
    expect(error).toBeInstanceOf(QueueRetryAfterError);
    expect((error as QueueRetryAfterError).delayMs).toBe(60_000);
    expect((error as Error).message).toContain("queue is down");

    // The repair is recorded before the enqueue, so it survives the failure.
    expect((await readBookmark(bookmark.id)).embeddingNeedsRefresh).toBe(true);

    // The retried job is rejected at the claim but still enqueues the repair.
    mocks.embeddingsEnqueue.mockResolvedValue(undefined);
    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 5 })),
      buildIndexRequest(bookmark.id, { generation: 5 }),
    );
    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(2);
    expect(mocks.embeddingsEnqueue.mock.calls[1]![0]).toMatchObject({
      type: "embed",
      bookmarkId: bookmark.id,
      runTaggingOnComplete: false,
      force: true,
    });
  });

  test("does not enqueue a refresh for a superseded run that needs none", async () => {
    const bookmark = await createBookmark(5);
    const { client } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 4 })),
      buildIndexRequest(bookmark.id, { generation: 4 }),
    );

    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("carries the repair attempt into the refresh", async () => {
    const bookmark = await createBookmark(5);
    await db
      .update(bookmarks)
      .set({ embeddingNeedsRefresh: true })
      .where(eq(bookmarks.id, bookmark.id));
    const { client } = buildVectorStore();

    await runIndex(
      client,
      buildJob(
        buildIndexRequest(bookmark.id, { generation: 4, repairAttempt: 1 }),
      ),
      buildIndexRequest(bookmark.id, { generation: 4, repairAttempt: 1 }),
    );

    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "embed",
      bookmarkId: bookmark.id,
      runTaggingOnComplete: false,
      force: true,
      repairAttempt: 2,
    });
  });

  test("stops the refresh chain at the attempt cap", async () => {
    const bookmark = await createBookmark(5);
    await db
      .update(bookmarks)
      .set({ embeddingNeedsRefresh: true })
      .where(eq(bookmarks.id, bookmark.id));
    const { client } = buildVectorStore();

    await runIndex(
      client,
      buildJob(
        buildIndexRequest(bookmark.id, { generation: 4, repairAttempt: 3 }),
      ),
      buildIndexRequest(bookmark.id, { generation: 4, repairAttempt: 3 }),
    );

    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("retries the repair from the superseded path without consuming an attempt", async () => {
    const bookmark = await createBookmark(5);
    await db
      .update(bookmarks)
      .set({ embeddingNeedsRefresh: true })
      .where(eq(bookmarks.id, bookmark.id));
    const { client, addVectors } = buildVectorStore();
    mocks.embeddingsEnqueue.mockRejectedValue(new Error("queue is down"));

    const error = await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 4 })),
      buildIndexRequest(bookmark.id, { generation: 4 }),
    ).catch((e) => e);

    expect(error).toBeInstanceOf(QueueRetryAfterError);
    expect(addVectors).not.toHaveBeenCalled();
  });

  test("clears the repair flag once a vector is persisted", async () => {
    const bookmark = await createBookmark();
    await db
      .update(bookmarks)
      .set({ embeddingNeedsRefresh: true })
      .where(eq(bookmarks.id, bookmark.id));
    const { client } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 1 })),
      buildIndexRequest(bookmark.id, { generation: 1 }),
    );

    const row = await readBookmark(bookmark.id);
    expect(row.embeddingNeedsRefresh).toBe(false);
    expect(row.embeddingStatus).toBe("success");
  });

  test("keeps the repair flag when a job without a generation writes", async () => {
    // A job from an older version bypasses the generation ordering, so it can
    // overwrite a newer vector without knowing it. It must not clear the flag
    // that keeps the repair pending.
    const bookmark = await createBookmark(5);
    await db
      .update(bookmarks)
      .set({ embeddingNeedsRefresh: true })
      .where(eq(bookmarks.id, bookmark.id));
    const { client, addVectors } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id)),
      buildIndexRequest(bookmark.id),
    );

    expect(addVectors).toHaveBeenCalledTimes(1);
    const row = await readBookmark(bookmark.id);
    expect(row.embeddingStatus).toBe("success");
    expect(row.embeddingNeedsRefresh).toBe(true);

    // The superseded run that needed the repair still enqueues it.
    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 4 })),
      buildIndexRequest(bookmark.id, { generation: 4 }),
    );

    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "embed",
      bookmarkId: bookmark.id,
      runTaggingOnComplete: false,
      force: true,
    });
  });

  test("refreshes instead of writing when the text changed before the repair runs", async () => {
    const bookmark = await createBookmark();
    await db
      .update(bookmarks)
      .set({ embeddingNeedsRefresh: true })
      .where(eq(bookmarks.id, bookmark.id));
    const { client, addVectors } = buildVectorStore();

    const request = buildIndexRequest(bookmark.id, {
      generation: 2,
      repairAttempt: 1,
      textHash: "the-hash-of-the-text-before-the-edit",
    });
    await runIndex(client, buildJob(request), request);

    expect(addVectors).not.toHaveBeenCalled();
    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "embed",
      bookmarkId: bookmark.id,
      runTaggingOnComplete: false,
      force: true,
      repairAttempt: 0,
    });
    const row = await readBookmark(bookmark.id);
    expect(row.embeddingStatus).not.toBe("success");
    expect(row.embeddingNeedsRefresh).toBe(true);
  });

  test("skips indexing when the bookmark is already gone", async () => {
    const bookmark = await createBookmark();
    await db.delete(bookmarks).where(eq(bookmarks.id, bookmark.id));
    const { client, addVectors } = buildVectorStore();

    await runIndex(
      client,
      buildJob(buildIndexRequest(bookmark.id, { generation: 1 })),
      buildIndexRequest(bookmark.id, { generation: 1 }),
    );

    // A deleted bookmark is not a superseded write: nothing is written and no
    // repair is queued for a row that is gone.
    expect(addVectors).not.toHaveBeenCalled();
    expect(mocks.embeddingsEnqueue).not.toHaveBeenCalled();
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

describe("runEmbed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Earlier tests leave a rejected implementation behind; clearAllMocks only
    // drops call history.
    mocks.embeddingsEnqueue.mockReset();
  });

  test("carries the repair attempt into the index job", async () => {
    // A re-embed triggered by a repair must not reset the repair bound.
    const build = vi.spyOn(EmbeddingClientFactory, "build").mockReturnValue({
      generateEmbeddingFromText: async () => ({
        embeddings: [[0.1, 0.2]],
        promptTokens: 1,
        totalTokens: 2,
      }),
    });
    const bookmark = await createBookmark();
    const data = {
      type: "embed" as const,
      bookmarkId: bookmark.id,
      force: true,
      runTaggingOnComplete: false,
      repairAttempt: 2,
    };

    await runEmbed(buildJob(data), data);

    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(mocks.embeddingsEnqueue.mock.calls[0]![0]).toMatchObject({
      type: "index",
      bookmarkId: bookmark.id,
      userId: bookmark.userId,
      generation: 1,
      repairAttempt: 2,
    });
    build.mockRestore();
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
