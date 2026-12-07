import { and, asc, eq, inArray, max, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import { aliasTable } from "@karakeep/db";
import { importSessions, importStagingBookmarks } from "@karakeep/db/schema";

/**
 * Picks the ids of the next pending staged bookmarks to import, round-robin
 * across users so that every user with pending items gets an equal share of
 * each batch, no matter how many sessions or items they have.
 *
 * - Users take turns: each user's items are ranked, and the batch takes
 *   everyone's first item, then everyone's second, and so on. Ties go to the
 *   user served least recently, across all of their sessions.
 * - Within a user, their least recently served session goes first, and items
 *   within a session come out oldest first.
 *
 * To keep this cheap with large imports, only the oldest `limit` pending items
 * of each active session are considered (via the
 * (importSessionId, status, createdAt) index): a user can't get more than
 * `limit` items in one batch anyway.
 *
 * Returns only ids: the caller claims the rows atomically.
 */
export async function selectNextImportBatch(
  db: DB,
  limit: number,
): Promise<string[]> {
  // The oldest `limit` pending items of a session, correlated on the outer
  // session row. Aliased so it doesn't bind to the outer staging table.
  const oldest = aliasTable(importStagingBookmarks, "oldest");
  const oldestPendingOfSession = db
    .select({ id: oldest.id })
    .from(oldest)
    .where(
      and(
        eq(oldest.importSessionId, importSessions.id),
        eq(oldest.status, "pending"),
      ),
    )
    .orderBy(oldest.createdAt)
    .limit(limit);

  // When the user was last served, across all of their sessions. This can't
  // be taken from the candidate rows below: a session drops out of those as
  // soon as it has no pending items left, and the user would then look like
  // they were never served.
  const userSession = aliasTable(importSessions, "userSession");
  const userLastServedAt = db
    .select({ at: max(userSession.lastProcessedAt) })
    .from(userSession)
    .where(eq(userSession.userId, importSessions.userId));

  // drizzle has no window function API, so the rank is an sql fragment.
  // Explicit NULLS FIRST ensures never-served users (NULL lastProcessedAt) go
  // first on both SQLite (default NULLS FIRST) and Postgres (default NULLS LAST).
  const ranked = db
    .select({
      id: importStagingBookmarks.id,
      createdAt: importStagingBookmarks.createdAt,
      userRank: sql<number>`ROW_NUMBER() OVER (
        PARTITION BY ${importSessions.userId}
        ORDER BY ${importSessions.lastProcessedAt} ASC NULLS FIRST, ${importStagingBookmarks.createdAt}
      )`.as("userRank"),
      userLastServedAt: sql<number | null>`(${userLastServedAt})`.as(
        "userLastServedAt",
      ),
    })
    .from(importSessions)
    .innerJoin(
      importStagingBookmarks,
      inArray(importStagingBookmarks.id, oldestPendingOfSession),
    )
    .where(inArray(importSessions.status, ["pending", "running"]))
    .as("ranked");

  const rows = await db
    .select({ id: ranked.id })
    .from(ranked)
    .orderBy(
      asc(ranked.userRank),
      sql`${ranked.userLastServedAt} ASC NULLS FIRST`,
      asc(ranked.createdAt),
    )
    .limit(limit);

  return rows.map((r) => r.id);
}
