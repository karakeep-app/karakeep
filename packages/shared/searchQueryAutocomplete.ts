// Platform-neutral helpers for autocompleting the search query language. The
// hook that looks up names is in `@karakeep/shared-react/hooks/search-suggestions`.

import { parseSearchQuery } from "./searchQueryParser";

// The ones ending with a colon still need a value.
export const SEARCH_QUALIFIERS = [
  "is:fav",
  "is:archived",
  "is:tagged",
  "is:inlist",
  "has:notes",
  "has:highlights",
  "is:link",
  "is:text",
  "is:media",
  "is:broken",
  "url:",
  "title:",
  "list:",
  "after:",
  "before:",
  "feed:",
  "age:",
  "source:",
] as const;

export type SearchQualifier = (typeof SEARCH_QUALIFIERS)[number];

/**
 * Returns the token being typed at the end of the text: what comes after the
 * last space or opening paren that isn't inside a quoted value.
 */
export function getActiveSearchToken(text: string): {
  token: string;
  start: number;
} {
  let start = 0;
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      inQuotes = char !== '"';
    } else if (char === '"') {
      // Like in the parser, a quote in the middle of a word is just a character.
      inQuotes = /^[-!]?(#|[a-z]+:)?$/i.test(text.slice(start, index));
    } else if (/[\s(]/.test(char)) {
      start = index + 1;
    }
  }
  return { token: text.slice(start), start };
}

/** Whether the token is a filter that has no value yet, such as `list:`. */
export function isIncompleteFilter(token: string): boolean {
  const word = token.replace(/^-/, "").toLowerCase();
  return (
    word === "#" ||
    (word.endsWith(":") && SEARCH_QUALIFIERS.some((q) => q === word))
  );
}

/**
 * Writes a name the way the parser reads it back, quoting it if needed. Returns
 * null for the few names the query language can't express, as it has no way to
 * escape a quote.
 */
export function formatSearchValue(name: string): string | null {
  const readsBack = (value: string) => {
    const { matcher, result } = parseSearchQuery(`title:${value}`);
    return (
      result === "full" && matcher?.type === "title" && matcher.title === name
    );
  };
  return [name, `"${name}"`].find(readsBack) ?? null;
}

/**
 * Replaces the token being typed with the suggestion. The cursor is where the
 * token ends, and anything selected after it is replaced too.
 */
export function applySearchSuggestion(
  query: string,
  suggestion: { insertText: string; appendSpace: boolean },
  selectionStart: number = query.length,
  selectionEnd: number = selectionStart,
): { query: string; cursor: number } {
  const { start } = getActiveSearchToken(query.slice(0, selectionStart));
  const afterToken = query.slice(selectionEnd);
  const inserted =
    suggestion.appendSpace && !/^\s/.test(afterToken)
      ? `${suggestion.insertText} `
      : suggestion.insertText;
  return {
    query: `${query.slice(0, start)}${inserted}${afterToken}`,
    cursor: start + inserted.length,
  };
}
