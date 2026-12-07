import type { Index } from "meilisearch";
import { describe, expect, test, vi } from "vitest";

import { isUncertainVectorWriteError } from "@karakeep/shared/vectorStore";

import {
  BatchingDocumentQueue,
  UncertainWriteError,
} from "../../../lib/batchingDocumentQueue";

interface Doc {
  id: string;
}

function buildQueue(overrides?: {
  addDocuments?: (documents: Doc[]) => Promise<{ taskUid: number }>;
  deleteDocuments?: (ids: string[]) => Promise<{ taskUid: number }>;
  waitForTask?: (taskUid: number) => Promise<unknown>;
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
  const index = {
    addDocuments,
    deleteDocuments,
    tasks: { waitForTask },
  } as unknown as Index<Doc>;
  const queue = new BatchingDocumentQueue<Doc>(
    index,
    60,
    overrides?.batchSize ?? 10,
    5,
    "test",
  );
  return { queue, addDocuments, deleteDocuments, waitForTask };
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
});
