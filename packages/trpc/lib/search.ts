import {
  and,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  notExists,
  or,
  SQL,
  sql,
} from "drizzle-orm";

import { ciContains, ciNotContains, sqlFalse } from "@karakeep/db";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarkLists,
  bookmarks,
  bookmarksInLists,
  bookmarkTags,
  highlights,
  rssFeedImportsTable,
  rssFeedsTable,
  tagsOnBookmarks,
  users,
} from "@karakeep/db/schema";
import { parseSearchQuery } from "@karakeep/shared/searchQueryParser";
import { Matcher } from "@karakeep/shared/types/search";
import { toAbsoluteDate } from "@karakeep/shared/utils/relativeDateUtils";

import { AuthedContext } from "..";
import { startOfDayInTimeZone } from "./wrapped";

const MAX_VISITED_LISTS = 30;

// SQLite caps expression depth at 1000 and a flat chain of N ANDs/ORs nests N
// deep, so combine conditions as a balanced tree (depth log2(N)) instead.
function combineBalanced(op: typeof and | typeof or, conditions: SQL[]): SQL {
  if (conditions.length === 0) {
    return sqlFalse();
  }
  if (conditions.length === 1) {
    return conditions[0];
  }
  const mid = Math.ceil(conditions.length / 2);
  return op(
    combineBalanced(op, conditions.slice(0, mid)),
    combineBalanced(op, conditions.slice(mid)),
  )!;
}

export interface BookmarkConditionOptions {
  // When true, the caller scans bookmarks in index order with a LIMIT (e.g.
  // paginated getBookmarks), so correlated EXISTS on positive tagName and
  // hasHighlights avoids materializing a LIST SUBQUERY + TEMP B-TREE sort.
  // Unpaginated callers (COUNT(*), getBookmarkIdsFromMatcher) leave this false
  // so SQLite can drive from selective tag/highlight indexes via IN.
  preferOrderedScan?: boolean;
}

async function loadAccountTimeZone(ctx: AuthedContext): Promise<string> {
  const user = await ctx.db.query.users.findFirst({
    where: eq(users.id, ctx.user.id),
    columns: {
      timezone: true,
    },
  });
  const timeZone = user?.timezone;
  if (!timeZone) {
    return "UTC";
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

const accountTimeZones = new WeakMap<AuthedContext, Promise<string>>();

// Contexts live for a single request, so all the date qualifiers in a request
// (across nested smart lists and list counts) share one lookup.
function getAccountTimeZone(ctx: AuthedContext): Promise<string> {
  let timeZone = accountTimeZones.get(ctx);
  if (!timeZone) {
    timeZone = loadAccountTimeZone(ctx);
    accountTimeZones.set(ctx, timeZone);
  }
  return timeZone;
}

// Date-only qualifiers are parsed as UTC midnight, so read the calendar date
// with the UTC getters and resolve that day in the account timezone.
function startOfDayForDate(
  date: Date,
  dayOffset: number,
  timeZone: string,
): Date {
  const shifted = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate() + dayOffset,
    ),
  );
  return startOfDayInTimeZone(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    timeZone,
  );
}

// Builds a condition on the `bookmarks` table that matches the bookmarks
// selected by `matcher`. The condition doesn't scope by user, so it must be
// applied to a query that already filters on `bookmarks.userId`.
export async function getBookmarksConditionFromMatcher(
  ctx: AuthedContext,
  matcher: Matcher,
  visitedListIds = new Set<string>(),
  options: BookmarkConditionOptions = {},
): Promise<SQL> {
  const { db } = ctx;
  const userId = ctx.user.id;

  switch (matcher.type) {
    case "tagName": {
      // Resolve tag IDs up front to avoid joining bookmarkTags inside the
      // subquery and to short-circuit missing tags.
      const matchingTags = await db
        .select({ id: bookmarkTags.id })
        .from(bookmarkTags)
        .where(
          and(
            eq(bookmarkTags.userId, userId),
            // Case-insensitive match. It can't use the (userId, name) index
            // for the name part, but scanning a single user's tags is cheap.
            sql`lower(${bookmarkTags.name}) = lower(${matcher.tagName})`,
          ),
        );

      if (matchingTags.length === 0) {
        return matcher.inverse ? sql`true` : sqlFalse();
      }

      const tagIds = matchingTags.map((t) => t.id);
      const tagCondition =
        tagIds.length === 1
          ? eq(tagsOnBookmarks.tagId, tagIds[0])
          : inArray(tagsOnBookmarks.tagId, tagIds);

      if (matcher.inverse || options.preferOrderedScan) {
        const comp = matcher.inverse ? notExists : exists;
        return comp(
          db
            .select({ id: tagsOnBookmarks.bookmarkId })
            .from(tagsOnBookmarks)
            .where(
              and(eq(tagsOnBookmarks.bookmarkId, bookmarks.id), tagCondition),
            ),
        );
      }

      return inArray(
        bookmarks.id,
        db
          .select({ id: tagsOnBookmarks.bookmarkId })
          .from(tagsOnBookmarks)
          .where(tagCondition),
      );
    }
    case "tagged": {
      const comp = matcher.tagged ? exists : notExists;
      return comp(
        db
          .select()
          .from(tagsOnBookmarks)
          .where(eq(tagsOnBookmarks.bookmarkId, bookmarks.id)),
      );
    }
    case "listName": {
      // First, look up the list by name
      const lists = await db.query.bookmarkLists.findMany({
        where: and(
          eq(bookmarkLists.userId, userId),
          eq(bookmarkLists.name, matcher.listName),
        ),
      });

      if (lists.length === 0) {
        // No matching lists
        return sqlFalse();
      }

      // For negated manual lists, NOT EXISTS avoids materializing a LIST
      // SUBQUERY + Bloom filter while keeping positive manual list lookups on
      // IN so small manual lists don't scan all of the user's bookmarks.
      if (matcher.inverse && lists.every((l) => l.type === "manual")) {
        const listIds = lists.map((l) => l.id);
        const listCondition =
          listIds.length === 1
            ? eq(bookmarksInLists.listId, listIds[0])
            : inArray(bookmarksInLists.listId, listIds);
        return notExists(
          db
            .select({ id: bookmarksInLists.bookmarkId })
            .from(bookmarksInLists)
            .where(
              and(eq(bookmarksInLists.bookmarkId, bookmarks.id), listCondition),
            ),
        );
      }

      const conditions = await Promise.all(
        lists.map((list) =>
          getBookmarksConditionForList(ctx, list, visitedListIds, options),
        ),
      );
      const inLists = combineBalanced(or, conditions);
      // Smart list conditions can evaluate to NULL (e.g. LIKE on a NULL
      // column), so coalesce before negating.
      return matcher.inverse ? sql`NOT COALESCE(${inLists}, false)` : inLists;
    }
    case "inlist": {
      const comp = matcher.inList ? exists : notExists;
      return comp(
        db
          .select()
          .from(bookmarksInLists)
          .where(eq(bookmarksInLists.bookmarkId, bookmarks.id)),
      );
    }
    case "rssFeedName": {
      const matchingFeeds = await db
        .select({ id: rssFeedsTable.id })
        .from(rssFeedsTable)
        .where(
          and(
            eq(rssFeedsTable.userId, userId),
            eq(rssFeedsTable.name, matcher.feedName),
          ),
        );

      if (matchingFeeds.length === 0) {
        return matcher.inverse ? sql`true` : sqlFalse();
      }

      const feedIds = matchingFeeds.map((f) => f.id);
      const feedCondition =
        feedIds.length === 1
          ? eq(rssFeedImportsTable.rssFeedId, feedIds[0])
          : inArray(rssFeedImportsTable.rssFeedId, feedIds);

      // Negated feeds use NOT EXISTS to avoid materializing a LIST SUBQUERY +
      // Bloom filter (and NULL bookmarkIds naturally fail the equality).
      // Positive feeds keep IN so small feeds don't scan all bookmarks.
      if (matcher.inverse) {
        return notExists(
          db
            .select({ id: rssFeedImportsTable.bookmarkId })
            .from(rssFeedImportsTable)
            .where(
              and(
                eq(rssFeedImportsTable.bookmarkId, bookmarks.id),
                feedCondition,
              ),
            ),
        );
      }

      return inArray(
        bookmarks.id,
        db
          .select({ id: rssFeedImportsTable.bookmarkId })
          .from(rssFeedImportsTable)
          .where(and(isNotNull(rssFeedImportsTable.bookmarkId), feedCondition)),
      );
    }
    case "archived": {
      return eq(bookmarks.archived, matcher.archived);
    }
    case "url": {
      const comp = matcher.inverse ? ciNotContains : ciContains;
      return or(
        exists(
          db
            .select()
            .from(bookmarkLinks)
            .where(
              and(
                eq(bookmarkLinks.id, bookmarks.id),
                comp(bookmarkLinks.url, matcher.url),
              ),
            ),
        ),
        exists(
          db
            .select()
            .from(bookmarkAssets)
            .where(
              and(
                eq(bookmarkAssets.id, bookmarks.id),
                // When a user is asking for a link, the inverse matcher should match only assets with URLs.
                isNotNull(bookmarkAssets.sourceUrl),
                comp(bookmarkAssets.sourceUrl, matcher.url),
              ),
            ),
        ),
      )!;
    }
    case "title": {
      const linkTitleMatches = exists(
        db
          .select()
          .from(bookmarkLinks)
          .where(
            and(
              eq(bookmarkLinks.id, bookmarks.id),
              ciContains(bookmarkLinks.title, matcher.title),
            ),
          ),
      );
      if (matcher.inverse) {
        return and(
          or(
            isNull(bookmarks.title),
            ciNotContains(bookmarks.title, matcher.title),
          ),
          not(linkTitleMatches),
        )!;
      }
      return or(ciContains(bookmarks.title, matcher.title), linkTitleMatches)!;
    }
    case "favourited": {
      return eq(bookmarks.favourited, matcher.favourited);
    }
    case "hasNotes": {
      return matcher.hasNotes
        ? and(isNotNull(bookmarks.note), ne(bookmarks.note, ""))!
        : or(isNull(bookmarks.note), eq(bookmarks.note, ""))!;
    }
    case "hasHighlights": {
      if (!matcher.hasHighlights || options.preferOrderedScan) {
        const comp = matcher.hasHighlights ? exists : notExists;
        return comp(
          db
            .select({ id: highlights.bookmarkId })
            .from(highlights)
            .where(
              and(
                eq(highlights.bookmarkId, bookmarks.id),
                eq(highlights.userId, userId),
              ),
            ),
        );
      }

      return inArray(
        bookmarks.id,
        db
          .select({ id: highlights.bookmarkId })
          .from(highlights)
          .where(eq(highlights.userId, userId)),
      );
    }
    case "dateAfter": {
      const timeZone = await getAccountTimeZone(ctx);
      const startOfDay = startOfDayForDate(matcher.dateAfter, 0, timeZone);
      const comp = matcher.inverse ? lt : gte;
      return comp(bookmarks.createdAt, startOfDay);
    }
    case "dateBefore": {
      const timeZone = await getAccountTimeZone(ctx);
      // `before:<date>` is inclusive of the whole day, so compare against
      // the start of the following day. The next day is not always 24 hours
      // away when the account timezone observes DST.
      const endOfDay = startOfDayForDate(matcher.dateBefore, 1, timeZone);
      const comp = matcher.inverse ? gte : lt;
      return comp(bookmarks.createdAt, endOfDay);
    }
    case "age": {
      const comp = matcher.relativeDate.direction === "newer" ? gte : lt;
      return comp(bookmarks.createdAt, toAbsoluteDate(matcher.relativeDate));
    }
    case "type": {
      const comp = matcher.inverse ? ne : eq;
      return comp(bookmarks.type, matcher.typeName);
    }
    case "brokenLinks": {
      // Only applies to bookmarks of type LINK
      return exists(
        db
          .select()
          .from(bookmarkLinks)
          .where(
            and(
              eq(bookmarkLinks.id, bookmarks.id),
              matcher.brokenLinks
                ? or(
                    eq(bookmarkLinks.crawlStatus, "failure"),
                    lt(bookmarkLinks.crawlStatusCode, 200),
                    gt(bookmarkLinks.crawlStatusCode, 299),
                  )
                : and(
                    eq(bookmarkLinks.crawlStatus, "success"),
                    gte(bookmarkLinks.crawlStatusCode, 200),
                    lte(bookmarkLinks.crawlStatusCode, 299),
                  ),
            ),
          ),
      );
    }
    case "source": {
      return matcher.inverse
        ? or(ne(bookmarks.source, matcher.source), isNull(bookmarks.source))!
        : eq(bookmarks.source, matcher.source);
    }
    case "and": {
      const conditions = await Promise.all(
        matcher.matchers.map((m) =>
          getBookmarksConditionFromMatcher(ctx, m, visitedListIds, options),
        ),
      );
      return combineBalanced(and, conditions);
    }
    case "or": {
      const conditions = await Promise.all(
        matcher.matchers.map((m) =>
          getBookmarksConditionFromMatcher(ctx, m, visitedListIds, options),
        ),
      );
      return combineBalanced(or, conditions);
    }
    default: {
      const _exhaustiveCheck: never = matcher;
      throw new Error("Unknown matcher type");
    }
  }
}

export async function getBookmarksConditionForList(
  ctx: AuthedContext,
  list: { id: string; type: "manual" | "smart"; query?: string | null },
  visitedListIds = new Set<string>(),
  options?: BookmarkConditionOptions,
): Promise<SQL> {
  if (list.type === "manual") {
    return inArray(
      bookmarks.id,
      ctx.db
        .select({ id: bookmarksInLists.bookmarkId })
        .from(bookmarksInLists)
        .where(eq(bookmarksInLists.listId, list.id)),
    );
  }

  if (visitedListIds.size >= MAX_VISITED_LISTS || visitedListIds.has(list.id)) {
    return sqlFalse();
  }

  if (!list.query) {
    throw new Error("Invalid smart list query");
  }

  const parsedQuery = parseSearchQuery(list.query);
  if (parsedQuery.result !== "full") {
    throw new Error("Invalid smart list query");
  }
  if (!parsedQuery.matcher) {
    return sqlFalse();
  }

  const newVisitedListIds = new Set(visitedListIds);
  newVisitedListIds.add(list.id);

  return await getBookmarksConditionFromMatcher(
    ctx,
    parsedQuery.matcher,
    newVisitedListIds,
    options,
  );
}
