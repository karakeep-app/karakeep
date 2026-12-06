import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, not, or, sql } from "drizzle-orm";

import type { DB } from "@karakeep/db";
import type {
  FilterQuery,
  SearchIndexClient,
  SearchOptions,
  SearchResponse,
} from "@karakeep/shared/search";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarkTexts,
} from "@karakeep/db/schema";
import logger from "@karakeep/shared/logger";

const SEARCHED_COLUMNS = [
  bookmarks.title,
  bookmarks.note,
  bookmarks.summary,
  bookmarkLinks.title,
  bookmarkLinks.url,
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

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function termCondition(term: SearchTerm): SQL {
  const pattern = `%${escapeLikePattern(term.text)}%`;
  // COALESCE keeps NULL columns from turning an exclusion into NULL, which
  // would drop the row instead of keeping it.
  const matches = or(
    ...SEARCHED_COLUMNS.map(
      (column) => sql`COALESCE(${column}, '') LIKE ${pattern} ESCAPE '\\'`,
    ),
  )!;
  return term.exclude ? not(matches) : matches;
}

function filterCondition(filter: FilterQuery): SQL | null {
  switch (filter.type) {
    case "eq":
      return eq(bookmarks.id, filter.value);
    case "in":
      if (filter.values.length === 0) {
        return null;
      }
      return sql`${bookmarks.id} IN (SELECT value FROM json_each(${JSON.stringify(filter.values)}))`;
    default: {
      const exhaustiveCheck: never = filter;
      throw new Error(`Unhandled filter type: ${exhaustiveCheck}`);
    }
  }
}

// Searches the primary database directly, matching each query term against
// titles, URLs, notes, summaries, text bookmark bodies and asset file names.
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
    conditions.push(...terms.map(termCondition));

    const order = options.sort?.[0]?.order === "asc" ? asc : desc;
    let query = this.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
      .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
      .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
      .where(and(...conditions))
      .orderBy(order(bookmarks.createdAt), order(bookmarks.id))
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
      hits: rows.map((row) => ({ id: row.id })),
      processingTimeMs,
    };
  }
}
