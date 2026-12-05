import { beforeEach, describe, expect, test, vi } from "vitest";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZEmbeddingsRequest } from "@karakeep/shared-server";
import type { DequeuedJob } from "@karakeep/shared/queueing";

vi.mock("metrics", () => ({
  workerStatsCounter: {
    labels: () => ({ inc: vi.fn() }),
  },
}));

vi.mock("workerTracing", () => ({
  withWorkerEventLog: () => (fn: unknown) => fn,
  withWorkerTracing: () => (fn: unknown) => fn,
}));

const dbMock = vi.hoisted(() => {
  const where = vi.fn();
  const set = vi.fn(() => ({ where }));
  const update = vi.fn(() => ({ set }));
  // Every backfill SELECT ends with `.limit()`, either after `.orderBy()` or
  // directly after `.where()` (the marker lookup).
  const selectLimit = vi.fn();
  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({
        orderBy: vi.fn(() => ({ limit: selectLimit })),
        limit: selectLimit,
      })),
    })),
  }));
  const insertValues = vi.fn(() => ({
    onConflictDoNothing: vi.fn(async () => undefined),
  }));
  const insert = vi.fn(() => ({ values: insertValues }));
  return {
    query: {
      bookmarks: {
        findFirst: vi.fn(),
      },
    },
    update,
    updateSet: set,
    updateWhere: where,
    select,
    selectLimit,
    insert,
    insertValues,
  };
});

// Tests decide whether embedding generation (and thus the upgrade backfill) is
// enabled; it is disabled by default in the test environment.
const configHolder = vi.hoisted(() => ({
  enableAutoIndexing: false,
  enableSimilarArticles: true,
}));

vi.mock("@karakeep/shared/config", async (original) => {
  const mod = (await original()) as {
    default: typeof import("@karakeep/shared/config").default;
  };
  return {
    default: {
      ...mod.default,
      embedding: {
        ...mod.default.embedding,
        get enableAutoIndexing() {
          return configHolder.enableAutoIndexing;
        },
        get enableSimilarArticles() {
          return configHolder.enableSimilarArticles;
        },
      },
    },
  };
});

const queueMock = vi.hoisted(() => ({
  embeddingsEnqueue: vi.fn(),
  openaiEnqueue: vi.fn(),
}));

const vectorStoreMock = vi.hoisted(() => ({
  addVectors: vi.fn(),
  deleteVectors: vi.fn(),
}));

// Mutable holder so tests can make the vector store unavailable.
const vectorStoreHolder = vi.hoisted(() => ({
  client: null as {
    addVectors: () => Promise<void>;
    deleteVectors: () => Promise<void>;
  } | null,
}));

vi.mock("@karakeep/db", () => ({
  db: dbMock,
}));

vi.mock("@karakeep/db/schema", async (original) => ({
  ...(await original<typeof import("@karakeep/db/schema")>()),
  bookmarks: {
    id: "id",
    embeddingStatus: "embeddingStatus",
    summarizationStatus: "summarizationStatus",
  },
  config: { key: "key" },
}));

vi.mock("@karakeep/shared/queueing", () => ({
  getQueueClient: vi.fn(async () => ({
    createQueue: (name: string) => ({
      name: () => name,
      opts: {},
      ensureInit: async () => undefined,
      enqueue:
        name === "embeddings_queue"
          ? queueMock.embeddingsEnqueue
          : queueMock.openaiEnqueue,
      stats: async () => ({
        pending: 0,
        pending_retry: 0,
        running: 0,
        failed: 0,
      }),
    }),
  })),
  QueueRetryAfterError: class extends Error {
    name = "QueueRetryAfterError";
  },
}));

vi.mock("@karakeep/shared/inference", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/inference")>()),
  EmbeddingClientFactory: {
    build: vi.fn(),
  },
}));

vi.mock("@karakeep/shared/vectorStore", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/vectorStore")>()),
  getVectorStoreClient: vi.fn(async () => vectorStoreHolder.client),
}));

vi.mock("@karakeep/trpc/models/bookmarks", async (original) => ({
  ...(await original<typeof import("@karakeep/trpc/models/bookmarks")>()),
  Bookmark: {
    getBookmarkPlainTextContent: vi.fn(),
  },
}));

import { EmbeddingClientFactory } from "@karakeep/shared/inference";
import { QueuePriority } from "@karakeep/shared-server";
import { Bookmark } from "@karakeep/trpc/models/bookmarks";
import type { EmbeddableBookmark } from "./workers/embeddingsWorker";
import {
  backfillSimilarEmbeddings,
  buildEmbeddingTexts,
  buildSimilarEmbeddingText,
  embeddingStatusUpdate,
  runEmbeddings,
} from "./workers/embeddingsWorker";

function embeddableBookmark(
  overrides: Partial<EmbeddableBookmark>,
): EmbeddableBookmark {
  return {
    id: "bookmark-1",
    userId: "user-1",
    title: null,
    summary: null,
    link: null,
    text: null,
    asset: null,
    ...overrides,
  } as unknown as EmbeddableBookmark;
}

describe("buildSimilarEmbeddingText", () => {
  test("uses Title + Summary once a summary exists", async () => {
    const text = await buildSimilarEmbeddingText(
      embeddableBookmark({
        title: "Async Rust",
        summary: "  Futures, pinning\n\nand executors explained.  ",
        text: { text: "raw content should be ignored" } as never,
      }),
    );

    expect(text).toBe(
      "Title: Async Rust\n\nSummary: Futures, pinning and executors explained.",
    );
  });

  test("uses only the summary when the title is missing", async () => {
    const text = await buildSimilarEmbeddingText(
      embeddableBookmark({
        summary: "A short summary.",
      }),
    );

    expect(text).toBe("Summary: A short summary.");
  });

  test("uses the crawled page title when no user title is set", async () => {
    const text = await buildSimilarEmbeddingText(
      embeddableBookmark({
        summary: "Summary text.",
        link: { title: "Crawled Page Title" } as never,
      }),
    );

    expect(text).toBe("Title: Crawled Page Title\n\nSummary: Summary text.");
  });

  test("falls back to the crawled content for links without a summary", async () => {
    vi.mocked(Bookmark.getBookmarkPlainTextContent).mockResolvedValue(
      "Hello world" as never,
    );
    const text = await buildSimilarEmbeddingText(
      embeddableBookmark({
        title: "Link",
        link: {
          contentAssetId: null,
          htmlContent: "<p>Hello world</p>",
        } as never,
      }),
    );

    expect(text).toBe("Title: Link\n\nContent excerpt: Hello world");
  });

  test("falls back to Title + Content excerpt without a summary", async () => {
    const text = await buildSimilarEmbeddingText(
      embeddableBookmark({
        title: "My note",
        text: { text: "  Some\n\nnote   content " } as never,
      }),
    );

    expect(text).toBe("Title: My note\n\nContent excerpt: Some note content");
  });

  test("returns null when there is nothing to embed", async () => {
    const text = await buildSimilarEmbeddingText(embeddableBookmark({}));

    expect(text).toBeNull();
  });
});

describe("buildEmbeddingTexts", () => {
  test("the search profile is richer than the similar-articles text", async () => {
    vi.mocked(Bookmark.getBookmarkPlainTextContent).mockResolvedValue(
      "Some article body" as never,
    );
    const texts = await buildEmbeddingTexts(
      embeddableBookmark({
        type: BookmarkTypes.LINK,
        title: "Async Rust",
        summary: "Futures explained.",
        link: {
          contentAssetId: null,
          htmlContent: "<p>Some article body</p>",
          url: "https://example.com/rust?page=1",
          author: "Jane Doe",
        } as never,
        tagsOnBookmarks: [
          { tag: { name: "rust" } },
          { tag: { name: "async" } },
        ] as never,
      }),
    );

    // Lean similar-articles text: only title + summary.
    expect(texts.similar).toBe(
      "Title: Async Rust\n\nSummary: Futures explained.",
    );
    // Rich search profile: tags, domain, description, author, content.
    expect(texts.search).toContain("Type: link");
    expect(texts.search).toContain("Tags: async, rust");
    expect(texts.search).toContain("Domain: example.com");
    expect(texts.search).toContain("Author: Jane Doe");
    expect(texts.search).toContain("Content excerpt: Some article body");
    // The URL is stripped of query params and not part of the lean text.
    expect(texts.search).toContain("https://example.com/rust");
    expect(texts.similar).not.toContain("example.com");
  });
});

describe("embeddingStatusUpdate", () => {
  const indexJob = {
    type: "index" as const,
    bookmarkId: "b",
    userId: "u",
    embedding: [1],
  };
  const embedJob = {
    type: "embed" as const,
    bookmarkId: "b",
    runTaggingOnComplete: true,
  };
  const deleteJob = { type: "delete" as const, bookmarkId: "b" };
  const deleteUserJob = { type: "delete_user" as const, userId: "u" };

  test("only index jobs that write the search vector confirm success", () => {
    expect(embeddingStatusUpdate(indexJob, "success")).toEqual({
      value: "success",
      onlyWhenPending: false,
    });
    // A similar-only run must not mark a bookmark without a search vector as
    // embedded.
    expect(
      embeddingStatusUpdate(
        { ...indexJob, slots: ["similar"], embedding: undefined },
        "success",
      ),
    ).toBeNull();
    expect(embeddingStatusUpdate(embedJob, "success")).toBeNull();
    expect(embeddingStatusUpdate(deleteJob, "success")).toBeNull();
    expect(embeddingStatusUpdate(deleteUserJob, "success")).toBeNull();
  });

  test("failures only apply to still-pending bookmarks", () => {
    expect(embeddingStatusUpdate(embedJob, "failure")).toEqual({
      value: "failure",
      onlyWhenPending: true,
    });
    expect(embeddingStatusUpdate(indexJob, "failure")).toEqual({
      value: "failure",
      onlyWhenPending: true,
    });
    expect(embeddingStatusUpdate(deleteJob, "failure")).toBeNull();
    expect(embeddingStatusUpdate(deleteUserJob, "failure")).toBeNull();
  });

  test("similar-only jobs never change the search-vector status", () => {
    // A similar-only failure must not mark bookmarks that have no search
    // vector yet, and a similar-only success must not confirm one.
    expect(
      embeddingStatusUpdate({ ...embedJob, slots: ["similar"] }, "failure"),
    ).toBeNull();
    expect(
      embeddingStatusUpdate(
        { ...indexJob, slots: ["similar"], embedding: undefined },
        "failure",
      ),
    ).toBeNull();
    expect(
      embeddingStatusUpdate(
        { ...indexJob, slots: ["similar"], embedding: undefined },
        "success",
      ),
    ).toBeNull();
  });
});

describe("runEmbeddings", () => {
  const embeddingClient = { generateEmbeddingFromText: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    configHolder.enableAutoIndexing = false;
    configHolder.enableSimilarArticles = true;
    vectorStoreHolder.client = {
      addVectors: vectorStoreMock.addVectors,
      deleteVectors: vectorStoreMock.deleteVectors,
    };
    embeddingClient.generateEmbeddingFromText.mockResolvedValue({
      embeddings: [
        [0.1, 0.2, 0.3],
        [0.4, 0.5, 0.6],
      ],
      promptTokens: 2,
      totalTokens: 5,
    });
    vi.mocked(EmbeddingClientFactory.build).mockReturnValue(
      embeddingClient as never,
    );
    dbMock.query.bookmarks.findFirst.mockResolvedValue({
      id: "bookmark-1",
      userId: "user-1",
      type: BookmarkTypes.TEXT,
      title: "A note",
      summary: null,
      note: null,
      embeddingStatus: "success",
      link: null,
      text: { text: "note content" },
      asset: null,
      tagsOnBookmarks: [],
    });
    vi.mocked(Bookmark.getBookmarkPlainTextContent).mockResolvedValue(
      "unused" as never,
    );
  });

  function embeddingsJob(
    data: ZEmbeddingsRequest,
  ): DequeuedJob<ZEmbeddingsRequest> {
    return {
      id: "job-1",
      data,
      priority: 0,
      runNumber: 1,
      abortSignal: new AbortController().signal,
    } as DequeuedJob<ZEmbeddingsRequest>;
  }

  test("embed success dispatches an index job and a tag job with the search vector", async () => {
    // Auto-indexing is disabled in the test env, so the job must be forced.
    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: true,
      }),
    );

    expect(queueMock.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.type).toBe("index");
    expect(indexPayload.userId).toBe("user-1");
    expect(indexPayload.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(indexPayload.similarEmbedding).toEqual([0.4, 0.5, 0.6]);
    // The forced flag must survive so a stale run can re-embed.
    expect(indexPayload.force).toBe(true);
    expect(indexPayload.fingerprints.search).toMatch(/^[0-9a-f]{64}$/);
    expect(indexPayload.fingerprints.similar).toMatch(/^[0-9a-f]{64}$/);

    expect(queueMock.openaiEnqueue).toHaveBeenCalledTimes(1);
    const tagPayload = queueMock.openaiEnqueue.mock.calls[0]![0]!;
    expect(tagPayload).toEqual({
      bookmarkId: "bookmark-1",
      type: "tag",
      embedding: [0.1, 0.2, 0.3],
    });

    // The embed run itself never writes vectors.
    expect(vectorStoreMock.addVectors).not.toHaveBeenCalled();
  });

  test("only generates the search vector when similar articles are disabled", async () => {
    configHolder.enableAutoIndexing = true;
    configHolder.enableSimilarArticles = false;
    embeddingClient.generateEmbeddingFromText.mockResolvedValue({
      embeddings: [[0.1, 0.2, 0.3]],
      promptTokens: 1,
      totalTokens: 2,
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: false,
      }),
    );

    expect(embeddingClient.generateEmbeddingFromText).toHaveBeenCalledWith([
      "Title: A note\n\nType: text\n\nContent excerpt: note content",
    ]);
    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.slots).toEqual(["search"]);
    expect(indexPayload.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(indexPayload.similarEmbedding).toBeUndefined();
    expect(indexPayload.fingerprints.search).toMatch(/^[0-9a-f]{64}$/);
    expect(indexPayload.fingerprints.similar).toBeUndefined();
  });

  test("skips similar-only embed jobs when similar articles are disabled", async () => {
    configHolder.enableSimilarArticles = false;

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: false,
        slots: ["similar"],
      }),
    );

    expect(embeddingClient.generateEmbeddingFromText).not.toHaveBeenCalled();
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("embedding refreshes don't re-run tagging", async () => {
    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: false,
      }),
    );

    expect(queueMock.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    expect(queueMock.openaiEnqueue).not.toHaveBeenCalled();
  });

  test("a slot-scoped refresh only embeds the requested profile", async () => {
    // Only the search profile changed (e.g. a note edit), so the similar
    // vector is neither recomputed nor rewritten.
    embeddingClient.generateEmbeddingFromText.mockResolvedValue({
      embeddings: [[0.1, 0.2, 0.3]],
      promptTokens: 1,
      totalTokens: 2,
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: false,
        slots: ["search"],
      }),
    );

    expect(embeddingClient.generateEmbeddingFromText).toHaveBeenCalledTimes(1);
    const inputs = embeddingClient.generateEmbeddingFromText.mock
      .calls[0]![0] as string[];
    expect(inputs).toEqual([
      "Title: A note\n\nType: text\n\nContent excerpt: note content",
    ]);

    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.type).toBe("index");
    expect(indexPayload.slots).toEqual(["search"]);
    expect(indexPayload.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(indexPayload.similarEmbedding).toBeUndefined();
    expect(indexPayload.fingerprints.search).toMatch(/^[0-9a-f]{64}$/);
    expect(indexPayload.fingerprints.similar).toBeUndefined();
  });

  test("a slot-scoped refresh still embeds both vectors for unindexed bookmarks", async () => {
    // A bookmark that was never successfully indexed must not end up with only
    // a search vector, so the missing slots are generated as well.
    configHolder.enableAutoIndexing = true;
    dbMock.query.bookmarks.findFirst.mockResolvedValue({
      id: "bookmark-1",
      userId: "user-1",
      type: BookmarkTypes.TEXT,
      title: "A note",
      summary: null,
      note: null,
      embeddingStatus: "pending",
      link: null,
      text: { text: "note content" },
      asset: null,
      tagsOnBookmarks: [],
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: false,
        slots: ["search"],
      }),
    );

    const inputs = embeddingClient.generateEmbeddingFromText.mock
      .calls[0]![0] as string[];
    expect(inputs).toHaveLength(2);
    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.slots).toEqual(["search", "similar"]);
    expect(indexPayload.similarEmbedding).toEqual([0.4, 0.5, 0.6]);
  });

  test("a forced similar-only regeneration repairs an unindexed bookmark's search vector", async () => {
    // A similar-only rebuild of a bookmark without a search vector would leave
    // it permanently without one (and it would never reach "success"), so the
    // missing search slot is computed as well.
    dbMock.query.bookmarks.findFirst.mockResolvedValue({
      id: "bookmark-1",
      userId: "user-1",
      type: BookmarkTypes.TEXT,
      title: "A note",
      summary: null,
      note: null,
      embeddingStatus: "pending",
      link: null,
      text: { text: "note content" },
      asset: null,
      tagsOnBookmarks: [],
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: false,
        slots: ["similar"],
      }),
    );

    const inputs = embeddingClient.generateEmbeddingFromText.mock
      .calls[0]![0] as string[];
    expect(inputs).toHaveLength(2);
    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.slots).toEqual(["search", "similar"]);
    expect(indexPayload.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(indexPayload.similarEmbedding).toEqual([0.4, 0.5, 0.6]);
  });

  test("a forced search-only regeneration honors the requested slot on unindexed bookmarks", async () => {
    // Admins can still rebuild a single slot when they asked for the search
    // profile: the similar vector is deliberately left alone.
    dbMock.query.bookmarks.findFirst.mockResolvedValue({
      id: "bookmark-1",
      userId: "user-1",
      type: BookmarkTypes.TEXT,
      title: "A note",
      summary: null,
      note: null,
      embeddingStatus: "pending",
      link: null,
      text: { text: "note content" },
      asset: null,
      tagsOnBookmarks: [],
    });
    embeddingClient.generateEmbeddingFromText.mockResolvedValue({
      embeddings: [[0.1, 0.2, 0.3]],
      promptTokens: 1,
      totalTokens: 2,
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: false,
        slots: ["search"],
      }),
    );

    const inputs = embeddingClient.generateEmbeddingFromText.mock
      .calls[0]![0] as string[];
    expect(inputs).toHaveLength(1);
    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.slots).toEqual(["search"]);
    expect(indexPayload.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(indexPayload.similarEmbedding).toBeUndefined();
  });

  test("without a vector store only tagging is enqueued", async () => {
    vectorStoreHolder.client = null;

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: true,
      }),
    );

    expect(queueMock.openaiEnqueue).toHaveBeenCalledTimes(1);
    expect(
      queueMock.openaiEnqueue.mock.calls[0]![0]!.embedding,
    ).toBeUndefined();
    expect(embeddingClient.generateEmbeddingFromText).not.toHaveBeenCalled();
  });

  test("without an embedding client only tagging is enqueued", async () => {
    vi.mocked(EmbeddingClientFactory.build).mockReturnValue(null as never);

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: true,
      }),
    );

    expect(queueMock.openaiEnqueue).toHaveBeenCalledTimes(1);
    expect(
      queueMock.openaiEnqueue.mock.calls[0]![0]!.embedding,
    ).toBeUndefined();
  });

  test("without auto-indexing and force only tagging is enqueued", async () => {
    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: true,
      }),
    );

    expect(queueMock.openaiEnqueue).toHaveBeenCalledTimes(1);
    expect(embeddingClient.generateEmbeddingFromText).not.toHaveBeenCalled();
    // Nothing is queued any more, so the bookmark must not stay "pending".
    expect(dbMock.updateSet).toHaveBeenCalledWith({ embeddingStatus: null });
  });

  test("a skipped embed clears the pending status without a vector store", async () => {
    vectorStoreHolder.client = null;

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: false,
      }),
    );

    expect(dbMock.updateSet).toHaveBeenCalledWith({ embeddingStatus: null });
  });

  test("a skipped embed clears the pending status without an embedding client", async () => {
    configHolder.enableAutoIndexing = true;
    vi.mocked(EmbeddingClientFactory.build).mockReturnValue(null as never);

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: false,
      }),
    );

    expect(dbMock.updateSet).toHaveBeenCalledWith({ embeddingStatus: null });
  });

  test("a skipped embed clears the pending status when nothing is embeddable", async () => {
    configHolder.enableAutoIndexing = true;
    // The search profile always includes the bookmark type, so only the
    // similar slot can be missing its text. The search slot is still computed,
    // which must not clear the pending status.
    dbMock.query.bookmarks.findFirst.mockResolvedValue({
      id: "bookmark-1",
      userId: "user-1",
      type: BookmarkTypes.TEXT,
      title: null,
      summary: null,
      note: null,
      embeddingStatus: "pending",
      link: null,
      text: { text: "" },
      asset: null,
      tagsOnBookmarks: [],
    });
    embeddingClient.generateEmbeddingFromText.mockResolvedValue({
      embeddings: [[0.1, 0.2, 0.3]],
      promptTokens: 1,
      totalTokens: 2,
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        runTaggingOnComplete: false,
      }),
    );

    // A vector is queued for indexing, so the status must stay pending.
    expect(dbMock.updateSet).not.toHaveBeenCalledWith({
      embeddingStatus: null,
    });
  });

  test("index dispatch persists both vectors when the texts still match", async () => {
    const { createHash } = await import("node:crypto");
    const sha256 = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    // Text bookmark with title + content → predictable texts.
    // similar: "Title: A note\n\nContent excerpt: note content"
    // search: "Title: A note\n\nType: text\n\nContent excerpt: note content"

    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
        similarEmbedding: [0.4],
        fingerprints: {
          search: sha256(
            "Title: A note\n\nType: text\n\nContent excerpt: note content",
          ),
          similar: sha256("Title: A note\n\nContent excerpt: note content"),
        },
      }),
    );

    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { search: [0.1], similar: [0.4] },
      },
    ]);
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
    // Persisting the vectors is what confirms the embedding status.
    expect(dbMock.updateSet).toHaveBeenCalledWith({
      embeddingStatus: "success",
    });
  });

  test("index dispatch drops the similar vector when similar articles are disabled", async () => {
    configHolder.enableSimilarArticles = false;

    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
        similarEmbedding: [0.4],
      }),
    );

    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { search: [0.1] },
      },
    ]);
  });

  test("legacy index jobs only write the search vector and schedule the similar one", async () => {
    // Jobs enqueued before the split carry neither `slots` nor
    // `similarEmbedding`. Treating them as "both" would clear the similar
    // vector (`undefined` is coerced to `null`), including one the upgrade
    // backfill had just written.
    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
      }),
    );

    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { search: [0.1] },
      },
    ]);
    expect(dbMock.updateSet).toHaveBeenCalledWith({
      embeddingStatus: "success",
    });
    // The startup backfill may have skipped the bookmarked while its status
    // was still pending, so the legacy job repairs the missing vector itself.
    expect(queueMock.embeddingsEnqueue).toHaveBeenCalledWith(
      {
        bookmarkId: "bookmark-1",
        type: "embed",
        runTaggingOnComplete: false,
        slots: ["similar"],
      },
      {
        priority: 0,
        groupId: "user-1",
        idempotencyKey: "embed-refresh:bookmark-1:similar",
      },
    );
  });

  test("legacy index jobs don't schedule the similar backfill when similar articles are disabled", async () => {
    configHolder.enableSimilarArticles = false;

    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
      }),
    );

    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { search: [0.1] },
      },
    ]);
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("index jobs without slots but with a similar vector write both", async () => {
    // Jobs from between the split and the slot list carried the similar vector
    // without naming the slots; they must keep writing both.
    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
        similarEmbedding: [0.4],
      }),
    );

    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { search: [0.1], similar: [0.4] },
      },
    ]);
    // Nothing is missing, so no follow-up refresh is scheduled.
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("index dispatch skips stale vectors and re-enqueues an embed", async () => {
    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
        fingerprints: { search: "no-longer-current" },
      }),
    );

    expect(vectorStoreMock.addVectors).not.toHaveBeenCalled();
    expect(queueMock.embeddingsEnqueue).toHaveBeenCalledTimes(1);
    const refreshPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(refreshPayload).toEqual({
      bookmarkId: "bookmark-1",
      type: "embed",
      runTaggingOnComplete: false,
    });
    // The refresh coalesces on a bookmark-derived idempotency key.
    expect(queueMock.embeddingsEnqueue.mock.calls[0]![1]!.idempotencyKey).toBe(
      "embed-refresh:bookmark-1",
    );
    // Skipping the index must not report a persisted vector.
    expect(dbMock.updateSet).not.toHaveBeenCalled();
  });

  test("index dispatch only writes the slots it computed", async () => {
    const { createHash } = await import("node:crypto");
    const sha256 = (text: string) =>
      createHash("sha256").update(text).digest("hex");

    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        slots: ["search"],
        embedding: [0.1],
        // The similar text is untouched, so its fingerprint is not part of the
        // job — even a stale one must not make this run look stale.
        fingerprints: {
          search: sha256(
            "Title: A note\n\nType: text\n\nContent excerpt: note content",
          ),
        },
      }),
    );

    // Omitting the similar vector tells the vector store to keep the stored
    // one; the search vector is updated in place.
    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { search: [0.1] },
      },
    ]);
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
    expect(dbMock.updateSet).toHaveBeenCalledWith({
      embeddingStatus: "success",
    });
  });

  test("stale slot-scoped index jobs re-enqueue the same slots", async () => {
    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        slots: ["search"],
        embedding: [0.1],
        fingerprints: { search: "no-longer-current" },
      }),
    );

    expect(vectorStoreMock.addVectors).not.toHaveBeenCalled();
    const refreshPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(refreshPayload).toEqual({
      bookmarkId: "bookmark-1",
      type: "embed",
      runTaggingOnComplete: false,
      slots: ["search"],
    });
    expect(queueMock.embeddingsEnqueue.mock.calls[0]![1]!.idempotencyKey).toBe(
      "embed-refresh:bookmark-1:search",
    );
  });

  test("stale forced index jobs re-enqueue a forced refresh", async () => {
    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        force: true,
        slots: ["search"],
        embedding: [0.1],
        fingerprints: { search: "no-longer-current" },
      }),
    );

    expect(vectorStoreMock.addVectors).not.toHaveBeenCalled();
    const refreshPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(refreshPayload).toEqual({
      bookmarkId: "bookmark-1",
      type: "embed",
      runTaggingOnComplete: false,
      slots: ["search"],
      // Losing the flag would make the replacement a no-op when automatic
      // indexing is disabled.
      force: true,
    });
  });

  test("index dispatch skips bookmarks that were deleted in the meantime", async () => {
    dbMock.query.bookmarks.findFirst.mockResolvedValue(null);

    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        embedding: [0.1],
      }),
    );

    expect(vectorStoreMock.addVectors).not.toHaveBeenCalled();
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
    expect(dbMock.updateSet).not.toHaveBeenCalled();
  });

  test("a similar-only index dispatch writes only the similar vector", async () => {
    const { createHash } = await import("node:crypto");
    const sha256 = (text: string) =>
      createHash("sha256").update(text).digest("hex");

    await runEmbeddings(
      embeddingsJob({
        type: "index",
        bookmarkId: "bookmark-1",
        userId: "user-1",
        slots: ["similar"],
        similarEmbedding: [0.4],
        fingerprints: {
          similar: sha256("Title: A note\n\nContent excerpt: note content"),
        },
      }),
    );

    expect(vectorStoreMock.addVectors).toHaveBeenCalledWith([
      {
        id: "bookmark-1",
        userId: "user-1",
        vectors: { similar: [0.4] },
      },
    ]);
    // The embedding status tracks the search-profile vector, so a similar-only
    // run doesn't confirm it.
    expect(dbMock.updateSet).not.toHaveBeenCalled();
  });

  test("a similar-only embed job only embeds the similar text", async () => {
    embeddingClient.generateEmbeddingFromText.mockResolvedValue({
      embeddings: [[0.4, 0.5, 0.6]],
      promptTokens: 1,
      totalTokens: 2,
    });

    await runEmbeddings(
      embeddingsJob({
        type: "embed",
        bookmarkId: "bookmark-1",
        force: true,
        runTaggingOnComplete: false,
        slots: ["similar"],
      }),
    );

    expect(embeddingClient.generateEmbeddingFromText).toHaveBeenCalledWith([
      "Title: A note\n\nContent excerpt: note content",
    ]);
    const indexPayload = queueMock.embeddingsEnqueue.mock.calls[0]![0]!;
    expect(indexPayload.type).toBe("index");
    expect(indexPayload.slots).toEqual(["similar"]);
    expect(indexPayload.embedding).toBeUndefined();
    expect(indexPayload.similarEmbedding).toEqual([0.4, 0.5, 0.6]);
    expect(indexPayload.fingerprints.similar).toMatch(/^[0-9a-f]{64}$/);
    expect(indexPayload.fingerprints.search).toBeUndefined();
  });

  test("delete dispatch deletes the vector", async () => {
    await runEmbeddings(
      embeddingsJob({ type: "delete", bookmarkId: "bookmark-1" }),
    );

    expect(vectorStoreMock.deleteVectors).toHaveBeenCalledWith(["bookmark-1"]);
  });
});

describe("backfillSimilarEmbeddings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configHolder.enableAutoIndexing = true;
    configHolder.enableSimilarArticles = true;
    vectorStoreHolder.client = {
      addVectors: vectorStoreMock.addVectors,
      deleteVectors: vectorStoreMock.deleteVectors,
    };
  });

  test("enqueues a similar-only refresh for already embedded bookmarks", async () => {
    dbMock.selectLimit
      .mockResolvedValueOnce([]) // the one-time marker is absent
      .mockResolvedValueOnce([{ id: "bookmark-1" }, { id: "bookmark-2" }]);

    await backfillSimilarEmbeddings();

    expect(queueMock.embeddingsEnqueue).toHaveBeenCalledTimes(2);
    expect(queueMock.embeddingsEnqueue).toHaveBeenCalledWith(
      {
        bookmarkId: "bookmark-1",
        type: "embed",
        runTaggingOnComplete: false,
        slots: ["similar"],
      },
      {
        priority: QueuePriority.Low,
        groupId: "embeddings-backfill",
        idempotencyKey: "embed-refresh:bookmark-1:similar",
      },
    );
    // The marker is written so the backfill only runs once.
    expect(dbMock.insertValues).toHaveBeenCalledWith({
      key: "similar_embeddings_backfill_v1",
      value: "true",
    });
  });

  test("does nothing when the marker is already present", async () => {
    dbMock.selectLimit.mockResolvedValueOnce([
      { key: "similar_embeddings_backfill_v1" },
    ]);

    await backfillSimilarEmbeddings();

    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
    expect(dbMock.insertValues).not.toHaveBeenCalled();
  });

  test("does nothing when auto-indexing is disabled", async () => {
    configHolder.enableAutoIndexing = false;

    await backfillSimilarEmbeddings();

    expect(dbMock.select).not.toHaveBeenCalled();
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
  });

  test("does nothing when similar articles are disabled", async () => {
    configHolder.enableSimilarArticles = false;

    await backfillSimilarEmbeddings();

    expect(dbMock.select).not.toHaveBeenCalled();
    expect(queueMock.embeddingsEnqueue).not.toHaveBeenCalled();
  });
});

describe("clearPendingSummarizationStatus", () => {
  test("clears summarizationStatus back to null when skipped", async () => {
    const { clearPendingSummarizationStatus } =
      await import("./workers/utils/embeddingStatus");
    vi.clearAllMocks();

    await clearPendingSummarizationStatus("bookmark-404");

    expect(dbMock.updateSet).toHaveBeenCalledWith({
      summarizationStatus: null,
    });
  });
});
