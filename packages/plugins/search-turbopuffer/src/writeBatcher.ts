import type { Row } from "@turbopuffer/turbopuffer";

export type WriteFn = (
  namespace: string,
  upserts: Row[],
  deletes: string[],
) => Promise<void>;

interface PendingBatch {
  // Only the last operation on a document counts, so an id is either upserted
  // or deleted, never both.
  upserts: Map<string, Row>;
  deletes: Set<string>;
  waiters: { resolve: () => void; reject: (error: unknown) => void }[];
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Groups writes per namespace into a single request, sent when the batch is
 * full or `batchTimeoutMs` after its first operation. A namespace's writes
 * (batched or not) are sent one after the other, so a later delete can't land
 * before an earlier upsert of the same document.
 */
export class NamespaceWriteBatcher {
  private pending = new Map<string, PendingBatch>();
  private lastWrite = new Map<string, Promise<void>>();

  constructor(
    private write: WriteFn,
    private batchSize: number,
    private batchTimeoutMs: number,
  ) {}

  enqueue(
    namespace: string,
    ops: { upserts?: Row[]; deletes?: string[] },
  ): Promise<void> {
    let batch = this.pending.get(namespace);
    if (!batch) {
      batch = {
        upserts: new Map(),
        deletes: new Set(),
        waiters: [],
        timer: setTimeout(() => this.flush(namespace), this.batchTimeoutMs),
      };
      this.pending.set(namespace, batch);
    }
    for (const row of ops.upserts ?? []) {
      const id = String(row.id);
      batch.deletes.delete(id);
      batch.upserts.set(id, row);
    }
    for (const id of ops.deletes ?? []) {
      batch.upserts.delete(id);
      batch.deletes.add(id);
    }
    const done = new Promise<void>((resolve, reject) =>
      batch.waiters.push({ resolve, reject }),
    );
    if (batch.upserts.size + batch.deletes.size >= this.batchSize) {
      this.flush(namespace);
    }
    return done;
  }

  /**
   * Runs `fn` right away as its own request, after the namespace's queued and
   * in-flight writes, so it isn't overwritten by an older batch.
   */
  now(namespace: string, fn: () => Promise<void>): Promise<void> {
    this.flush(namespace);
    return this.chain(namespace, fn);
  }

  private flush(namespace: string) {
    const batch = this.pending.get(namespace);
    if (!batch) {
      return;
    }
    this.pending.delete(namespace);
    clearTimeout(batch.timer);

    this.chain(namespace, () =>
      this.write(namespace, [...batch.upserts.values()], [...batch.deletes]),
    ).then(
      () => batch.waiters.forEach((w) => w.resolve()),
      (error: unknown) => batch.waiters.forEach((w) => w.reject(error)),
    );
  }

  /** Runs `fn` once the namespace's previous write has settled. */
  private chain(namespace: string, fn: () => Promise<void>): Promise<void> {
    const result = (this.lastWrite.get(namespace) ?? Promise.resolve()).then(
      fn,
    );
    const settled = result
      .catch(() => undefined)
      .finally(() => {
        if (this.lastWrite.get(namespace) === settled) {
          this.lastWrite.delete(namespace);
        }
      });
    this.lastWrite.set(namespace, settled);
    return result;
  }
}
