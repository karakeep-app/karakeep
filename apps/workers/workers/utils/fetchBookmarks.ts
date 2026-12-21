import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import type { ZCursor } from "@karakeep/shared/types/pagination";
import type { AuthedContext } from "@karakeep/trpc";
import { Bookmark } from "@karakeep/trpc/models/bookmarks";

/**
 * Fetches bookmarks in batches using cursor-based pagination from the Bookmark model
 * This is memory-efficient for large datasets as it only loads one batch at a time
 */
export async function* fetchBookmarksInBatches(
  ctx: AuthedContext,
  batchSize = 1000,
): AsyncGenerator<ZBookmark[], number, undefined> {
  let cursor: ZCursor | null = null;
  let totalFetched = 0;

  while (true) {
    const result = await Bookmark.loadMulti(ctx, {
      limit: batchSize,
      cursor: cursor,
      sortOrder: "asc",
      includeContent: false, // We don't need full content for export
    });

    if (result.bookmarks.length === 0) {
      break;
    }

    // Convert Bookmark instances to ZBookmark
    const batch = result.bookmarks.map((b) => b.asZBookmark());
    yield batch;

    totalFetched += batch.length;
    cursor = result.nextCursor;

    // If there's no next cursor, we've reached the end
    if (!cursor) {
      break;
    }
  }

  return totalFetched;
}
