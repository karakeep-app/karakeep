import { and, eq, gt, gte, sql } from "drizzle-orm";

import type { KarakeepDBTransaction } from "@karakeep/db";
import { db } from "@karakeep/db";
import { bookmarks } from "@karakeep/db/schema";

/**
 * Claims the next embedding generation for a bookmark and reads what the
 * embedding is built from in the same transaction.
 *
 * Claiming and reading together is what makes claim order equal read order:
 * SQLite serializes writers, so a run holding a lower generation read before a
 * run holding a higher generation even claimed. Claiming and reading
 * separately would let a run that claimed first read text older than one that
 * claimed later, and the older-text run would then win the write gate.
 *
 * Returns null when the bookmark no longer exists.
 */
export async function claimEmbeddingGenerationAndRead<T>(
  bookmarkId: string,
  read: (tx: KarakeepDBTransaction) => T,
): Promise<{ generation: number; value: T } | null> {
  // Reserves the writer slot before the read takes its WAL snapshot, so the
  // read cannot be paired with text written in between.
  return db.transaction(
    (tx) => {
      const [row] = tx
        .update(bookmarks)
        .set({
          embeddingGeneration: sql`COALESCE(${bookmarks.embeddingGeneration}, 0) + 1`,
        })
        .where(eq(bookmarks.id, bookmarkId))
        .returning({ generation: bookmarks.embeddingGeneration })
        .all();
      if (!row || row.generation === null) {
        return null;
      }
      return { generation: row.generation, value: read(tx) };
    },
    { behavior: "immediate" },
  );
}

export type VectorWriteClaim =
  | {
      claimed: true;
      /**
       * Generation recorded before this claim, which `releaseVectorWrite`
       * restores when the write fails.
       */
      previous: number | null;
    }
  | {
      claimed: false;
      reason: "superseded";
      /** Generation of the vector already in the store. */
      recorded: number;
    }
  | {
      claimed: false;
      reason: "missing";
    };

/**
 * Reserves the right to write a vector of `generation`, recording it as the
 * generation of the vector in the store.
 *
 * Fails when a vector from a newer generation is already recorded, which is
 * what keeps an older run from overwriting a newer one. The comparison is `<=`
 * so a retried index job stays idempotent. It deliberately ignores
 * `embeddingGeneration`, the latest claim: a newer run that fails before it
 * indexes must not block an older run from storing the best vector available.
 *
 * Also reports the generation displaced by the claim, so a run whose store
 * write fails can hand the record back with `releaseVectorWrite`, and tells a
 * superseded write apart from a bookmark that no longer exists.
 */
export async function claimVectorWrite(
  bookmarkId: string,
  generation: number,
): Promise<VectorWriteClaim> {
  // Reads before writing, so reserve the writer slot before taking a WAL
  // snapshot that another connection could invalidate.
  return db.transaction(
    (tx): VectorWriteClaim => {
      const [row] = tx
        .select({ indexed: bookmarks.embeddingIndexedGeneration })
        .from(bookmarks)
        .where(eq(bookmarks.id, bookmarkId))
        .all();
      if (!row) {
        return { claimed: false, reason: "missing" };
      }
      if (row.indexed !== null && row.indexed > generation) {
        return {
          claimed: false,
          reason: "superseded",
          recorded: row.indexed,
        };
      }
      tx.update(bookmarks)
        .set({ embeddingIndexedGeneration: generation })
        .where(eq(bookmarks.id, bookmarkId))
        .run();
      return { claimed: true, previous: row.indexed };
    },
    { behavior: "immediate" },
  );
}

/**
 * Hands the write claim back when the vector never reached the store, so a
 * queued older run can still store the best vector available. Conditional on
 * the claim still being ours: a newer run that claimed in the meantime keeps
 * its record.
 */
export async function releaseVectorWrite(
  bookmarkId: string,
  generation: number,
  previous: number | null,
) {
  await db
    .update(bookmarks)
    .set({ embeddingIndexedGeneration: previous })
    .where(
      and(
        eq(bookmarks.id, bookmarkId),
        eq(bookmarks.embeddingIndexedGeneration, generation),
      ),
    );
}

/**
 * Records that the bookmark's vector may need a re-embed because a write of
 * `generation` may have overwritten a newer one. Durable so a failed repair
 * enqueue can be retried; cleared by the next index run that persists a vector.
 */
export async function markNeedsRefresh(bookmarkId: string, generation: number) {
  await db
    .update(bookmarks)
    .set({ embeddingNeedsRefresh: true })
    .where(
      and(
        eq(bookmarks.id, bookmarkId),
        gt(bookmarks.embeddingIndexedGeneration, generation),
      ),
    );
}

/**
 * Records that the vector in the store may not be the one this run wrote: the
 * write was submitted but its outcome is unknown. Unlike `markNeedsRefresh`,
 * this also matches the bookmark's own record, because the claim is
 * deliberately kept so an older queued run cannot overwrite the possible new
 * vector.
 */
export async function markWriteUncertain(
  bookmarkId: string,
  generation: number,
) {
  await db
    .update(bookmarks)
    .set({ embeddingNeedsRefresh: true })
    .where(
      and(
        eq(bookmarks.id, bookmarkId),
        gte(bookmarks.embeddingIndexedGeneration, generation),
      ),
    );
}

/** Whether the bookmark's vector still needs a re-embed to repair it. */
export async function needsRefresh(bookmarkId: string) {
  const [row] = await db
    .select({ needsRefresh: bookmarks.embeddingNeedsRefresh })
    .from(bookmarks)
    .where(eq(bookmarks.id, bookmarkId));
  return row?.needsRefresh === true;
}
