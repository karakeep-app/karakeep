import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  notExists,
  or,
  sql,
} from "drizzle-orm";

import type { DB } from "@karakeep/db";
import type {
  FilterQuery,
  SearchIndexClient,
  SearchOptions,
  SearchResponse,
} from "@karakeep/shared/search";
import { ciContains, ciNotContains } from "@karakeep/db/helpers";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarkTags,
  bookmarkTexts,
  tagsOnBookmarks,
} from "@karakeep/db/schema";
import logger from "@karakeep/shared/logger";

const SEARCHED_COLUMNS = [
  bookmarks.title,
  bookmarks.note,
  bookmarks.summary,
  bookmarkLinks.title,
  bookmarkLinks.url,
  bookmarkLinks.description,
  bookmarkTexts.text,
  bookmarkAssets.fileName,
];

// Every term adds a condition to the query, so these keep a pasted wall of
// text within SQLite's expression depth and LIKE pattern limits.
export const MAX_TERMS = 20;
export const MAX_TERM_LENGTH = 200;

// A quoted phrase (closing quote optional) or a bare word, either one
// optionally prefixed with "-" to exclude it.
const TERM_REGEX = /(-?)"([^"]*)"?|(-?)(\S+)/g;

interface SearchTerm {
  text: string;
  exclude: boolean;
}

export function parseTerms(query: string): SearchTerm[] {
  const terms: SearchTerm[] = [];
  for (const match of query.matchAll(TERM_REGEX)) {
    const [, phraseMinus, phrase, wordMinus, word] = match;
    const text = (phrase ?? word ?? "").trim();
    if (text.length === 0) {
      continue;
    }
    terms.push({
      text: text.slice(0, MAX_TERM_LENGTH),
      exclude: (phraseMinus ?? wordMinus) === "-",
    });
  }
  return terms;
}

function termCondition(db: DB, term: SearchTerm): SQL {
  // A subquery rather than a join, so bookmarks with several tags aren't
  // returned more than once.
  const matchingTags = db
    .select({ id: tagsOnBookmarks.tagId })
    .from(tagsOnBookmarks)
    .innerJoin(bookmarkTags, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
    .where(
      and(
        eq(tagsOnBookmarks.bookmarkId, bookmarks.id),
        ciContains(bookmarkTags.name, term.text),
      ),
    );
  if (term.exclude) {
    return and(
      ...SEARCHED_COLUMNS.map((column) =>
        or(isNull(column), ciNotContains(column, term.text)),
      ),
      notExists(matchingTags),
    )!;
  }
  return or(
    ...SEARCHED_COLUMNS.map((column) => ciContains(column, term.text)),
    exists(matchingTags),
  )!;
}

function filterCondition(filter: FilterQuery): SQL | null {
  switch (filter.type) {
    case "eq":
      return eq(bookmarks.id, filter.value);
    case "in":
      if (filter.values.length === 0) {
        return null;
      }
      // The ids go in as one JSON parameter, as there can be more of them than
      // the number of parameters SQLite allows in a query.
      return inArray(
        bookmarks.id,
        sql`(SELECT value FROM json_each(${JSON.stringify(filter.values)}))`,
      );
    default: {
      const exhaustiveCheck: never = filter;
      throw new Error(`Unhandled filter type: ${exhaustiveCheck}`);
    }
  }
}

// Searches the primary database directly, matching each query term against
// titles, URLs, link descriptions, notes, summaries, text bookmark bodies,
// asset file names and tag names.
// It's the fallback used when no dedicated search engine is configured, so
// there's no separate index to maintain.
export class DatabaseSearchIndexClient implements SearchIndexClient {
  readonly skipsIndexing = true;

  constructor(private db: DB) {}

  // The database is the index, so there's nothing to maintain.
  addDocuments(): Promise<void> {
    return Promise.resolve();
  }

  deleteDocuments(): Promise<void> {
    return Promise.resolve();
  }

  deleteUserDocuments(): Promise<void> {
    return Promise.resolve();
  }

  clearIndex(): Promise<void> {
    return Promise.resolve();
  }

  async search(options: SearchOptions): Promise<SearchResponse> {
    const startMs = Date.now();
    const allTerms = parseTerms(options.query);
    const terms = allTerms.slice(0, MAX_TERMS);
    if (allTerms.length > terms.length) {
      logger.debug(
        `[search-database] Ignoring terms beyond the limit userId=${options.userId} terms=${allTerms.length} maxTerms=${MAX_TERMS}`,
      );
    }

    const conditions: SQL[] = [eq(bookmarks.userId, options.userId)];
    for (const filter of options.filter ?? []) {
      const condition = filterCondition(filter);
      if (!condition) {
        return { hits: [], processingTimeMs: Date.now() - startMs };
      }
      conditions.push(condition);
    }
    conditions.push(...terms.map((term) => termCondition(this.db, term)));

    const order = options.sort?.[0]?.order === "asc" ? asc : desc;
    // Count each positive term at most once, even if both titles match.
    const titleMatches = terms
      .filter((term) => !term.exclude)
      .map(
        ({ text }) =>
          sql`CASE WHEN ${or(ciContains(bookmarks.title, text), ciContains(bookmarkLinks.title, text))} THEN 1 ELSE 0 END`,
      );
    const rank = options.rankByRelevance && titleMatches.length > 0;
    let query = this.db
      .select({
        id: bookmarks.id,
        score: (titleMatches.length ? sql.join(titleMatches, sql` + `) : sql`0`)
          .mapWith(Number)
          .as("score"),
      })
      .from(bookmarks)
      .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
      .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
      .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
      .where(and(...conditions))
      .orderBy(({ score }) => [
        ...(rank ? [desc(score)] : []),
        order(bookmarks.createdAt),
        order(bookmarks.id),
      ])
      .$dynamic();
    if (options.limit !== undefined) {
      query = query.limit(options.limit);
    }
    if (options.offset !== undefined) {
      query = query.offset(options.offset);
    }
    const rows = await query;

    const processingTimeMs = Date.now() - startMs;
    logger.debug(
      `[search-database] Searched userId=${options.userId} terms=${terms.length} hits=${rows.length} processingTimeMs=${processingTimeMs}`,
    );
    return {
      hits: rows,
      processingTimeMs,
    };
  }
}
