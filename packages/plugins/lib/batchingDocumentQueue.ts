import type { Index } from "meilisearch";
import { MeilisearchApiError } from "meilisearch";
import { Mutex } from "async-mutex";

import logger from "@karakeep/shared/logger";

interface MeiliDocument {
  id: string;
}

type PendingOperation<TDocument extends MeiliDocument> =
  | {
      type: "add";
      document: TDocument;
      resolve: () => void;
      reject: (error: Error) => void;
    }
  | {
      type: "delete";
      id: string;
      resolve: () => void;
      reject: (error: Error) => void;
    };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function documentId<TDocument extends MeiliDocument>(
  op: PendingOperation<TDocument>,
): string {
  return op.type === "add" ? op.document.id : op.id;
}

/**
 * Whether the store rejected the request outright, so no task was created and
 * nothing was written. 5xx and 408 are excluded: the server may have accepted
 * the write before failing to answer.
 */
function isRejectedRequest(error: unknown): boolean {
  return (
    error instanceof MeilisearchApiError &&
    error.response.status >= 400 &&
    error.response.status < 500 &&
    error.response.status !== 408
  );
}

/**
 * Thrown when a write's outcome is unknown: the request was submitted but its
 * completion could not be confirmed, so the store may or may not have applied
 * it. Callers must not assume nothing was written.
 *
 * Shares the `writeOutcomeUnknown` brand with `UncertainVectorWriteError` from
 * `@karakeep/shared/vectorStore`, so `isUncertainVectorWriteError` recognises
 * it across package boundaries.
 */
export class UncertainWriteError extends Error {
  readonly writeOutcomeUnknown = true as const;
  // Declared here rather than passed to `Error`'s options, which older lib
  // targets don't have.
  readonly cause?: unknown;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = "UncertainWriteError";
    this.cause = options?.cause;
  }
}

export class BatchingDocumentQueue<TDocument extends MeiliDocument> {
  private pendingOperations: PendingOperation<TDocument>[] = [];
  private flushTimeout: ReturnType<typeof setTimeout> | null = null;
  private mutex = new Mutex();

  constructor(
    private index: Index<TDocument>,
    private jobTimeoutSec: number,
    private batchSize: number,
    private batchTimeoutMs: number,
    private logPrefix: string,
  ) {}

  async addDocument(document: TDocument): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pendingOperations.push({ type: "add", document, resolve, reject });
      this.scheduleFlush();

      if (this.pendingOperations.length >= this.batchSize) {
        void this.flush();
      }
    });
  }

  async deleteDocument(id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pendingOperations.push({ type: "delete", id, resolve, reject });
      this.scheduleFlush();

      if (this.pendingOperations.length >= this.batchSize) {
        void this.flush();
      }
    });
  }

  private scheduleFlush(): void {
    if (this.flushTimeout === null) {
      this.flushTimeout = setTimeout(() => {
        void this.flush();
      }, this.batchTimeoutMs);
    }
  }

  private async flush(): Promise<void> {
    await this.mutex.runExclusive(async () => {
      if (this.flushTimeout) {
        clearTimeout(this.flushTimeout);
        this.flushTimeout = null;
      }

      if (this.pendingOperations.length === 0) return;

      const operations = this.pendingOperations;
      this.pendingOperations = [];

      // Pack the operations in arrival order, without letting a batch contain
      // two operations for the same document. Applying the batches in order
      // then keeps each document's operations in arrival order, and every
      // caller learns the fate of its own operation instead of another
      // operation's outcome for the same document.
      const batches: PendingOperation<TDocument>[][] = [];
      for (const op of operations) {
        const docId = documentId(op);
        let batch = batches.find(
          (candidate) =>
            candidate.length < this.batchSize &&
            !candidate.some((queued) => documentId(queued) === docId),
        );
        if (!batch) {
          batch = [];
          batches.push(batch);
        }
        batch.push(op);
      }

      // Sequential: a later batch may touch a document an earlier one did.
      for (const batch of batches) {
        const deletes = batch.filter(
          (
            op,
          ): op is Extract<PendingOperation<TDocument>, { type: "delete" }> =>
            op.type === "delete",
        );
        const adds = batch.filter(
          (op): op is Extract<PendingOperation<TDocument>, { type: "add" }> =>
            op.type === "add",
        );
        // A batch never holds the same document twice, so the two groups
        // cannot affect each other's order.
        if (deletes.length > 0) {
          logger.debug(
            `[${this.logPrefix}] Flushing delete batch: size=${deletes.length}`,
          );
          await this.flushDeleteBatch(deletes);
        }
        if (adds.length > 0) {
          logger.debug(
            `[${this.logPrefix}] Flushing add batch: size=${adds.length}`,
          );
          await this.flushAddBatch(adds);
        }
      }
    });
  }

  private async flushAddBatch(
    batch: Extract<PendingOperation<TDocument>, { type: "add" }>[],
  ): Promise<void> {
    if (batch.length === 0) return;

    const documents = batch.map((p) => p.document);
    let taskUid: number;
    try {
      const task = await this.index.addDocuments(documents, {
        primaryKey: "id",
      });
      taskUid = task.taskUid;
    } catch (error) {
      if (isRejectedRequest(error)) {
        // The store rejected the request, so nothing was written.
        batch.forEach((p) =>
          p.reject(
            new Error(
              `${this.logPrefix} add request rejected: ${errorMessage(error)}`,
            ),
          ),
        );
        return;
      }
      // The request may have reached the store before it failed.
      batch.forEach((p) =>
        p.reject(
          new UncertainWriteError(
            `${this.logPrefix} add request failed: ${errorMessage(error)}`,
            { cause: error },
          ),
        ),
      );
      return;
    }

    let task;
    try {
      task = await this.waitForTask(taskUid);
    } catch (error) {
      // The task was accepted, so ask once what happened to it instead of
      // assuming the write did not land.
      const settled = await this.getTask(taskUid);
      if (settled?.status === "succeeded") {
        batch.forEach((p) => p.resolve());
        return;
      }
      if (settled?.status === "failed" || settled?.status === "canceled") {
        const message = settled.error?.message ?? settled.status;
        batch.forEach((p) =>
          p.reject(
            new Error(`${this.logPrefix} task ${settled.status}: ${message}`),
          ),
        );
        return;
      }
      // Still enqueued/processing, or unreachable: the write may have landed.
      batch.forEach((p) =>
        p.reject(
          new UncertainWriteError(
            `${this.logPrefix} add task ${taskUid} may have completed: ${errorMessage(error)}`,
            { cause: error },
          ),
        ),
      );
      return;
    }

    // The store reported the task as failed: nothing was written.
    if (task.error) {
      const message = task.error.message;
      batch.forEach((p) =>
        p.reject(new Error(`${this.logPrefix} task failed: ${message}`)),
      );
      return;
    }

    batch.forEach((p) => p.resolve());
  }

  private async flushDeleteBatch(
    batch: Extract<PendingOperation<TDocument>, { type: "delete" }>[],
  ): Promise<void> {
    if (batch.length === 0) return;

    try {
      const ids = batch.map((p) => p.id);
      const task = await this.index.deleteDocuments(ids);
      await this.ensureTaskSuccess(task.taskUid);
      batch.forEach((p) => p.resolve());
    } catch (error) {
      batch.forEach((p) => p.reject(error as Error));
    }
  }

  private waitForTask(taskUid: number) {
    return this.index.tasks.waitForTask(taskUid, {
      interval: 200,
      timeout: this.jobTimeoutSec * 1000 * 0.9,
    });
  }

  private async getTask(taskUid: number) {
    try {
      return await this.index.tasks.getTask(taskUid);
    } catch {
      // Unreachable store: the outcome stays unknown.
      return null;
    }
  }

  private async ensureTaskSuccess(taskUid: number): Promise<void> {
    const task = await this.waitForTask(taskUid);
    if (task.error) {
      throw new Error(`${this.logPrefix} task failed: ${task.error.message}`);
    }
  }
}
