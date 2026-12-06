import { and, eq, isNull, lte, or, sql } from "drizzle-orm";

import { db } from "@karakeep/db";
import { bookmarks } from "@karakeep/db/schema";

/**
 * Claims the next embedding generation for a bookmark.
 *
 * Must be called *before* the bookmark's text is read. The order in which runs
 * claim is then the order in which they read, so a run that read older text
 * can never hold a higher generation than one that read newer text. Returns
 * null when the bookmark no longer exists.
 */
export async function claimEmbeddingGeneration(bookmarkId: string) {
  const rows = await db
    .update(bookmarks)
    .set({
      embeddingGeneration: sql`COALESCE(${bookmarks.embeddingGeneration}, 0) + 1`,
    })
    .where(eq(bookmarks.id, bookmarkId))
    .returning({ generation: bookmarks.embeddingGeneration });
  return rows[0]?.generation ?? null;
}

/**
 * Reserves the right to write a vector of `generation`, recording it as the
 * generation of the vector in the store.
 *
 * Fails when a vector from a newer generation is already recorded, which is
 * what keeps an older run from overwriting a newer one. The comparison is `<=`
 * so a retried index job stays idempotent. It deliberately ignores
 * `embeddingGeneration`, the latest claim: a newer run that fails before it
 * indexes must not block an older run from storing the best vector available.
 */
export async function claimVectorWrite(
  bookmarkId: string,
  generation: number,
): Promise<boolean> {
  const rows = await db
    .update(bookmarks)
    .set({ embeddingIndexedGeneration: generation })
    .where(
      and(
        eq(bookmarks.id, bookmarkId),
        or(
          isNull(bookmarks.embeddingIndexedGeneration),
          lte(bookmarks.embeddingIndexedGeneration, generation),
        ),
      ),
    )
    .returning({ id: bookmarks.id });
  return rows.length > 0;
}
