import type { Filter, Row } from "@turbopuffer/turbopuffer";
import type { RankByText } from "@turbopuffer/turbopuffer/resources/custom";

import type { BookmarkSearchDocument } from "@karakeep/shared/search";

/**
 * A bookmark's searchable text is stored in two full-text attributes:
 *
 * - `_body`: the page content, which only changes when the page is crawled.
 * - `_meta`: every other searchable field (title, tags, note, summary, url,
 *   ...), which is small and changes often.
 *
 * A word matches when it's in either attribute. In our evaluation this
 * returned exactly the same results as a clause per field, was as fast as a
 * single combined attribute, and lets metadata-only updates rewrite a few
 * hundred bytes instead of the whole content. Unlike one combined attribute,
 * a quoted phrase can't match across the boundary of two fields.
 */
export const BODY_ATTRIBUTE = "_body";
export const META_ATTRIBUTE = "_meta";
export const TEXT_ATTRIBUTES = [BODY_ATTRIBUTE, META_ATTRIBUTE] as const;
export const CREATED_AT_ATTRIBUTE = "createdAt";

const FULL_TEXT_FIELD = { type: "string", full_text_search: true } as const;

export const FULL_TEXT_SCHEMA = {
  [BODY_ATTRIBUTE]: FULL_TEXT_FIELD,
  [META_ATTRIBUTE]: FULL_TEXT_FIELD,
  [CREATED_AT_ATTRIBUTE]: { type: "int" },
} as const;

export interface FullTextRow extends Row {
  id: string;
  [CREATED_AT_ATTRIBUTE]: number;
  [BODY_ATTRIBUTE]: string;
  [META_ATTRIBUTE]: string;
}

/** The metadata text of a bookmark: every searchable field but the content. */
export function toMetaText(doc: BookmarkSearchDocument): string {
  return [
    doc.url,
    doc.linkTitle,
    doc.description,
    doc.publisher,
    doc.author,
    doc.metadata,
    doc.note,
    doc.summary,
    doc.title,
    doc.fileName,
    ...(doc.tags ?? []),
  ]
    .filter((p): p is string => !!p && p.length > 0)
    .join("\n");
}

export function toFullTextRow(doc: BookmarkSearchDocument): FullTextRow {
  const createdAt = doc.createdAt ? Date.parse(doc.createdAt) : NaN;
  return {
    id: doc.id,
    [CREATED_AT_ATTRIBUTE]: Number.isNaN(createdAt) ? 0 : createdAt,
    [BODY_ATTRIBUTE]: doc.content ?? "",
    [META_ATTRIBUTE]: toMetaText(doc),
  };
}

export interface ParsedQueryText {
  words: string[];
  phrases: string[];
  // Whether the last word should also match as a prefix (the user may still
  // be typing it).
  lastWordIsPrefix: boolean;
}

const HAS_WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Splits the query text into words and quoted phrases. Unbalanced quotes are
 * ignored, and tokens without any letter or digit are dropped since they
 * can't match anything.
 */
export function parseQueryText(text: string): ParsedQueryText {
  const words: string[] = [];
  const phrases: string[] = [];
  let lastWordIsPrefix = false;

  for (const match of text.matchAll(/"([^"]*)"|[^\s"]+/g)) {
    const isPhrase = match[1] !== undefined;
    const value = (isPhrase ? match[1] : match[0]).trim();
    const endsQuery = match.index + match[0].length === text.length;
    if (!HAS_WORD_CHARACTER.test(value)) {
      if (endsQuery) {
        lastWordIsPrefix = false;
      }
      continue;
    }
    if (isPhrase) {
      phrases.push(value);
    } else {
      words.push(value);
    }
    // A trailing space or closing quote means the last word is complete.
    lastWordIsPrefix = !isPhrase && endsQuery;
  }

  return { words, phrases, lastWordIsPrefix };
}

/**
 * Mirrors Meilisearch's `matchingStrategy: "all"`: every word (and phrase)
 * of the query must be present, in either text attribute. There's no typo
 * tolerance: turbopuffer's fuzzy matching takes seconds on libraries with
 * tens of thousands of bookmarks.
 */
export function buildTextFilters(parsed: ParsedQueryText): Filter[] {
  const clauses: Filter[] = [];
  parsed.words.forEach((word, idx) => {
    const isPrefix = idx === parsed.words.length - 1 && parsed.lastWordIsPrefix;
    clauses.push([
      "Or",
      TEXT_ATTRIBUTES.map((attr): Filter =>
        isPrefix
          ? [attr, "ContainsAllTokens", word, { last_as_prefix: true }]
          : [attr, "ContainsAllTokens", word],
      ),
    ]);
  });
  for (const phrase of parsed.phrases) {
    clauses.push([
      "Or",
      TEXT_ATTRIBUTES.map((attr): Filter => [
        attr,
        "ContainsTokenSequence",
        phrase,
      ]),
    ]);
  }
  return clauses;
}

/**
 * How well a document matches the query: its BM25 score, with matches in the
 * metadata (title, tags, ...) counting twice as much as in the content. Pages
 * are ordered by date, and callers sort each page by this score for the
 * "relevance" order.
 *
 * turbopuffer gives a prefix only a flat score per attribute it matches, so
 * the last word is scored both as a whole word (it may be complete) and as a
 * prefix (the user may still be typing it).
 */
export function buildScoreExpression(
  parsed: ParsedQueryText,
): RankByText | undefined {
  const text = [...parsed.phrases, ...parsed.words].join(" ");
  if (!text) {
    return undefined;
  }
  const lastWord = parsed.words[parsed.words.length - 1];
  const clauses: RankByText[] = [];
  for (const attr of TEXT_ATTRIBUTES) {
    const weight = attr === META_ATTRIBUTE ? 2 : 1;
    clauses.push(["Product", weight, [attr, "BM25", text]]);
    if (parsed.lastWordIsPrefix && lastWord) {
      clauses.push([
        "Product",
        weight,
        [attr, "BM25", lastWord, { last_as_prefix: true }],
      ]);
    }
  }
  return ["Sum", clauses];
}
