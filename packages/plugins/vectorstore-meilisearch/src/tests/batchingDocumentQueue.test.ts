import type { Index } from "meilisearch";
import { MeilisearchApiError } from "meilisearch";
import { describe, expect, test, vi } from "vitest";

import { isUncertainVectorWriteError } from "@karakeep/shared/vectorStore";

import {
  BatchingDocumentQueue,
  UncertainWriteError,
} from "../../../lib/batchingDocumentQueue";

interface Doc {
  id: string;
  version?: number;
}

function buildQueue(overrides?: {
  addDocuments?: (documents: Doc[]) => Promise<{ taskUid: number }>;
  deleteDocuments?: (ids: string[]) => Promise<{ taskUid: number }>;
  waitForTask?: (taskUid: number) => Promise<unknown>;
  getTask?: (taskUid: number) => Promise<unknown>;
  batchSize?: number;
}) {
  const addDocuments = vi.fn(
    overrides?.addDocuments ?? (async () => ({ taskUid: 1 })),
  );
  const deleteDocuments = vi.fn(
    overrides?.deleteDocuments ?? (async () => ({ taskUid: 1 })),
  );
  const waitForTask = vi.fn(
    overrides?.waitForTask ?? (async () => ({ status: "succeeded" })),
  );
  // Still processing by default: a failed wait leaves the outcome unknown.
  const getTask = vi.fn(
    overrides?.getTask ?? (async () => ({ status: "processing" })),
  );
  const index = {
    addDocuments,
    deleteDocuments,
    tasks: { waitForTask, getTask },
  } as unknown as Index<Doc>;
  const queue = new BatchingDocumentQueue<Doc>(
    index,
    60,
    overrides?.batchSize ?? 10,
    5,
    "test",
  );
  return { queue, addDocuments, deleteDocuments, waitForTask, getTask };
}

function apiError(status: number, message: string): MeilisearchApiError {
  return new MeilisearchApiError(new Response("", { status }), {
    message,
    code: "test",
    type: "test",
    link: "",
  });
}

describe("BatchingDocumentQueue error reporting", () => {
  test("resolves once the store confirms the batch", async () => {
    const { queue, addDocuments, waitForTask } = buildQueue();

    await expect(queue.addDocument({ id: "a" })).resolves.toBeUndefined();

    expect(addDocuments).toHaveBeenCalledWith([{ id: "a" }], {
      primaryKey: "id",
    });
    expect(waitForTask).toHaveBeenCalledTimes(1);
  });

  test("reports an unknown outcome when the submission fails", async () => {
    // The request may have reached the store before the connection dropped.
    const failure = new Error("ECONNRESET");
    const { queue, waitForTask } = buildQueue({
      addDocuments: async () => {
        throw failure;
      },
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(error).toBeInstanceOf(UncertainWriteError);
    expect(isUncertainVectorWriteError(error)).toBe(true);
    expect((error as Error & { cause?: unknown }).cause).toBe(failure);
    expect(waitForTask).not.toHaveBeenCalled();
  });

  test("reports an unknown outcome when the completion check fails", async () => {
    // The task was accepted, so only the wait failed: the write may have
    // completed.
    const { queue } = buildQueue({
      waitForTask: async () => {
        throw new Error("timeout");
      },
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(error).toBeInstanceOf(UncertainWriteError);
    expect(isUncertainVectorWriteError(error)).toBe(true);
    expect((error as Error).message).toContain("may have completed");
  });

  test("reports a definite failure when the store failed the task", async () => {
    // The store told us the task failed, so nothing was written.
    const { queue } = buildQueue({
      waitForTask: async () => ({
        status: "failed",
        error: { message: "invalid vector" },
      }),
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UncertainWriteError);
    expect(isUncertainVectorWriteError(error)).toBe(false);
    expect((error as Error).message).toContain("invalid vector");
  });

  test("reports a rejected request as a definite failure", async () => {
    // The store rejected the request, so no task was created.
    const { queue, getTask } = buildQueue({
      addDocuments: async () => {
        throw apiError(400, "invalid document");
      },
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(error).not.toBeInstanceOf(UncertainWriteError);
    expect(isUncertainVectorWriteError(error)).toBe(false);
    expect((error as Error).message).toContain("invalid document");
    // Nothing to resolve: the write never became a task.
    expect(getTask).not.toHaveBeenCalled();
  });

  test("reports a server error as an unknown outcome", async () => {
    // The server may have accepted the write before failing to answer.
    const { queue } = buildQueue({
      addDocuments: async () => {
        throw apiError(503, "unavailable");
      },
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(isUncertainVectorWriteError(error)).toBe(true);
  });

  test("resolves when the completion check fails but the task succeeded", async () => {
    const { queue, getTask } = buildQueue({
      waitForTask: async () => {
        throw new Error("timeout");
      },
      getTask: async () => ({ status: "succeeded" }),
    });

    await expect(queue.addDocument({ id: "a" })).resolves.toBeUndefined();
    expect(getTask).toHaveBeenCalledTimes(1);
  });

  test("reports a definite failure when the settled task failed", async () => {
    const { queue } = buildQueue({
      waitForTask: async () => {
        throw new Error("timeout");
      },
      getTask: async () => ({
        status: "failed",
        error: { message: "invalid vector" },
      }),
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(error).not.toBeInstanceOf(UncertainWriteError);
    expect(isUncertainVectorWriteError(error)).toBe(false);
    expect((error as Error).message).toContain("invalid vector");
  });

  test("stays unknown when the task cannot be read", async () => {
    const { queue } = buildQueue({
      waitForTask: async () => {
        throw new Error("timeout");
      },
      getTask: async () => {
        throw new Error("unreachable");
      },
    });

    const error = await queue.addDocument({ id: "a" }).catch((e) => e);

    expect(isUncertainVectorWriteError(error)).toBe(true);
  });
});

describe("BatchingDocumentQueue ordering", () => {
  test("sends every write for the same document in arrival order", async () => {
    // Dropping the earlier write and settling it with the later one's outcome
    // lets a caller believe its own document was written.
    const { queue, addDocuments } = buildQueue();

    const first = queue.addDocument({ id: "a", version: 1 });
    const second = queue.addDocument({ id: "a", version: 2 });
    await Promise.all([first, second]);

    expect(addDocuments.mock.calls).toEqual([
      [[{ id: "a", version: 1 }], { primaryKey: "id" }],
      [[{ id: "a", version: 2 }], { primaryKey: "id" }],
    ]);
  });

  test("applies an add and a later delete for the same document in order", async () => {
    const events: string[] = [];
    const { queue } = buildQueue({
      addDocuments: async () => {
        events.push("add");
        return { taskUid: 1 };
      },
      deleteDocuments: async (ids) => {
        events.push(`delete:${ids.join(",")}`);
        return { taskUid: 1 };
      },
    });

    const added = queue.addDocument({ id: "a" });
    const deleted = queue.deleteDocument("a");
    await Promise.all([added, deleted]);

    expect(events).toEqual(["add", "delete:a"]);
  });

  test("batches writes for distinct documents together", async () => {
    const { queue, addDocuments } = buildQueue();

    await Promise.all([
      queue.addDocument({ id: "a" }),
      queue.addDocument({ id: "b" }),
    ]);

    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(addDocuments.mock.calls[0]![0]).toEqual([{ id: "a" }, { id: "b" }]);
  });

  test("rejects only the writes in the batch that failed", async () => {
    let calls = 0;
    const { queue } = buildQueue({
      waitForTask: async () => {
        calls++;
        return calls === 1
          ? { status: "failed", error: { message: "boom" } }
          : { status: "succeeded" };
      },
    });

    const first = queue.addDocument({ id: "a" });
    const second = queue.addDocument({ id: "a" });
    const results = await Promise.allSettled([first, second]);

    expect(results.map((result) => result.status)).toEqual([
      "rejected",
      "fulfilled",
    ]);
  });
});
