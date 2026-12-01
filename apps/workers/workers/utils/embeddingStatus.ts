import { and, eq } from "drizzle-orm";

import { db } from "@karakeep/db";
import { bookmarks } from "@karakeep/db/schema";
import logger from "@karakeep/shared/logger";

/**
 * Clears a bookmark's `pending` embedding status when no embedding job will
 * produce a vector for it.
 *
 * `embeddingStatus = "pending"` means "an embedding job is queued or running",
 * not "this bookmark hasn't been embedded yet". That distinction matters:
 * - the UI polls bookmarks while a job is pending, and
 * - the admin "regenerate pending embeddings" action picks them up.
 *
 * A bookmark that is skipped for good (auto-indexing disabled, no vector store,
 * no embedding client, no embeddable content, ...) is therefore recorded as
 * `null`, mirroring how skipped summarizations are handled. Only `pending` is
 * cleared: an already-indexed bookmark keeps its `success` status and its
 * usable (possibly stale) vector.
 */
export async function clearPendingEmbeddingStatus(bookmarkId: string) {
  try {
    await db
      .update(bookmarks)
      .set({ embeddingStatus: null })
      .where(
        and(
          eq(bookmarks.id, bookmarkId),
          eq(bookmarks.embeddingStatus, "pending"),
        ),
      );
  } catch (e) {
    logger.error(
      `Something went wrong when clearing the pending embedding status: ${e}`,
    );
  }
}
