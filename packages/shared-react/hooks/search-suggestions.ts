import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import type { SearchQualifier } from "@karakeep/shared/searchQueryAutocomplete";
import {
  formatSearchValue,
  getActiveSearchToken,
  SEARCH_QUALIFIERS,
} from "@karakeep/shared/searchQueryAutocomplete";
import { zBookmarkSourceSchema } from "@karakeep/shared/types/bookmarks";

import { useTRPC } from "../trpc";
import { useBookmarkLists } from "./lists";
import { useTagAutocomplete } from "./tags";
import { useDebounce } from "./use-debounce";

const MAX_SUGGESTIONS = 5;

const NAME_FILTERS = [
  { type: "tag", prefix: "#" },
  { type: "list", prefix: "list:" },
  { type: "feed", prefix: "feed:" },
  { type: "source", prefix: "source:" },
] as const;

export type SearchSuggestion = {
  id: string;
  insertText: string;
  appendSpace: boolean;
  negated: boolean;
} & (
  | { type: (typeof NAME_FILTERS)[number]["type"]; name: string }
  | { type: "qualifier"; qualifier: SearchQualifier }
);

/**
 * Suggests completions for the token at the end of a search query. They're all
 * of the same type.
 */
export function useSearchSuggestions(query: string): SearchSuggestion[] {
  const api = useTRPC();
  const { token } = getActiveSearchToken(query);
  const negated = token.startsWith("-");
  const word = negated ? token.slice(1) : token;
  const filter = NAME_FILTERS.find(({ prefix }) =>
    word.toLowerCase().startsWith(prefix),
  );
  const typedName = filter
    ? word.slice(filter.prefix.length).replace(/^"|"$/g, "")
    : "";

  const { data: tags } = useTagAutocomplete({
    nameContains: useDebounce(filter?.type === "tag" ? typedName : "", 200),
    select: (data) => data.tags,
    enabled: filter?.type === "tag",
  });
  const { data: lists } = useBookmarkLists(undefined, {
    enabled: filter?.type === "list",
  });
  const { data: feeds } = useQuery(
    api.feeds.list.queryOptions(undefined, {
      enabled: filter?.type === "feed",
    }),
  );

  return useMemo(() => {
    const sign = negated ? "-" : "";

    const suggestNames = (items: { id: string; name: string }[]) => {
      const valid: SearchSuggestion[] = [];
      for (const { id, name } of items) {
        const value = formatSearchValue(name);
        if (!filter || value === null) {
          continue;
        }
        valid.push({
          type: filter.type,
          id: `${filter.type}-${id}`,
          name,
          negated,
          insertText: `${sign}${filter.prefix}${value}`,
          appendSpace: true,
        });
        // Checking a name isn't free, so don't go through all of them.
        if (valid.length === MAX_SUGGESTIONS) {
          break;
        }
      }
      return valid;
    };
    const matchesTyped = ({ name }: { name: string }) =>
      name.toLowerCase().includes(typedName.toLowerCase());

    let suggestions: SearchSuggestion[] = [];
    switch (filter?.type) {
      case "tag":
        suggestions = suggestNames(tags ?? []);
        break;
      case "list": {
        const seenNames = new Set<string>();
        suggestions = suggestNames(
          (lists?.data ?? []).filter(matchesTyped).filter((list) => {
            const name = list.name.trim().toLowerCase();
            const isNew = !seenNames.has(name);
            seenNames.add(name);
            return isNew;
          }),
        );
        break;
      }
      case "feed":
        suggestions = suggestNames((feeds?.feeds ?? []).filter(matchesTyped));
        break;
      case "source":
        suggestions = suggestNames(
          zBookmarkSourceSchema.options
            .filter((source) => source.startsWith(typedName.toLowerCase()))
            .map((source) => ({ id: source, name: source })),
        );
        break;
    }
    if (suggestions.length > 0 || word.length === 0) {
      return suggestions;
    }

    return SEARCH_QUALIFIERS.filter((qualifier) =>
      qualifier.startsWith(word.toLowerCase()),
    )
      .slice(0, MAX_SUGGESTIONS)
      .map((qualifier) => ({
        type: "qualifier",
        id: `qualifier-${qualifier}`,
        qualifier,
        negated,
        insertText: `${sign}${qualifier}`,
        appendSpace: !qualifier.endsWith(":"),
      }));
  }, [word, negated, filter, typedName, tags, lists, feeds]);
}
