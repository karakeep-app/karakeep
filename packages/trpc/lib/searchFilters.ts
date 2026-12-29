import { and, eq, inArray, isNotNull } from "drizzle-orm";

import {
  bookmarks,
  bookmarkTags,
  rssFeedImportsTable,
  rssFeedsTable,
  tagsOnBookmarks,
} from "@karakeep/db/schema";
import type { ZBookmarkSearchScope } from "@karakeep/shared/types/bookmarks";
import type { Matcher } from "@karakeep/shared/types/search";

import type { AuthedContext } from "..";
import { List } from "../models/lists";
import { getBookmarksConditionFromMatcher } from "./search";

async function getScopeCondition(
  ctx: AuthedContext,
  scope: ZBookmarkSearchScope,
) {
  switch (scope.type) {
    case "favourites":
      return eq(bookmarks.favourited, true);
    case "archive":
      return eq(bookmarks.archived, true);
    case "feed":
      return inArray(
        bookmarks.id,
        ctx.db
          .select({ id: rssFeedImportsTable.bookmarkId })
          .from(rssFeedImportsTable)
          .innerJoin(
            rssFeedsTable,
            eq(rssFeedImportsTable.rssFeedId, rssFeedsTable.id),
          )
          .where(
            and(
              isNotNull(rssFeedImportsTable.bookmarkId),
              eq(rssFeedsTable.id, scope.id),
              eq(rssFeedsTable.userId, ctx.user.id),
            ),
          ),
      );
    case "list": {
      const list = await List.fromId(ctx, scope.id);
      return list.getBookmarksCondition();
    }
    case "tag":
      return inArray(
        bookmarks.id,
        ctx.db
          .select({ id: tagsOnBookmarks.bookmarkId })
          .from(tagsOnBookmarks)
          .innerJoin(bookmarkTags, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
          .where(
            and(
              eq(bookmarkTags.id, scope.id),
              eq(bookmarkTags.userId, ctx.user.id),
            ),
          ),
      );
  }
}

export async function getBookmarkIdsFromMatcher(
  ctx: AuthedContext,
  matcher: Matcher | undefined,
  scope?: ZBookmarkSearchScope,
): Promise<string[]> {
  // Keep the collection outside the query expression, even for ORs and
  // partially typed qualifiers. Search indexes are private to each user.
  const condition = and(
    scope && (await getScopeCondition(ctx, scope)),
    scope && "includeArchived" in scope && scope.includeArchived === false
      ? eq(bookmarks.archived, false)
      : undefined,
    matcher && (await getBookmarksConditionFromMatcher(ctx, matcher)),
  );
  const results = await ctx.db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, ctx.user.id), condition));
  return results.map((r) => r.id);
}
