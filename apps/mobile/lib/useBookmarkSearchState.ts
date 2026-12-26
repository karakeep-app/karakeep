import { useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { useSearchHistory } from "@karakeep/shared-react/hooks/search-history";
import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";
import {
  getActiveSearchToken,
  isIncompleteFilter,
} from "@karakeep/shared/searchQueryAutocomplete";
import { parseSearchQuery } from "@karakeep/shared/searchQueryParser";

import type {
  ZBookmarkSearchMode,
  ZSortOrder,
} from "@karakeep/shared/types/bookmarks";

import { useClientConfig } from "./client-config";

const MAX_DISPLAY_SUGGESTIONS = 5;
const DEBOUNCE_MS = 10;

/** Drops a trailing filter that has no value yet, which would match nothing. */
function withoutIncompleteFilter(search: string) {
  const { token, start } = getActiveSearchToken(search);
  return isIncompleteFilter(token) ? search.slice(0, start) : search;
}

export function useBookmarkSearchState(rawSearch: string) {
  const searchText = withoutIncompleteFilter(rawSearch);
  const query = useDebounce(searchText, DEBOUNCE_MS);
  const { semanticSearchEnabled, warmOnFocus } = useClientConfig().search;
  const [searchMode, setSearchMode] = useState<ZBookmarkSearchMode>("fts");
  const [sortOrder, setSortOrder] = useState<ZSortOrder>("relevance");
  const parsedQuery = useMemo(() => parseSearchQuery(query), [query]);
  const effectiveSearchMode =
    semanticSearchEnabled && parsedQuery.text.trim().length > 0
      ? searchMode
      : "fts";
  // The server can only sort keyword searches.
  const canSort = effectiveSearchMode === "fts";

  const { history, addTerm, clearHistory } = useSearchHistory({
    getItem: (k: string) => AsyncStorage.getItem(k),
    setItem: (k: string, v: string) => AsyncStorage.setItem(k, v),
    removeItem: (k: string) => AsyncStorage.removeItem(k),
  });

  const api = useTRPC();
  const queryClient = useQueryClient();

  const warmSearch = () => {
    if (!warmOnFocus) {
      return;
    }
    // Fire an empty search so the search backend is warm by the time the
    // user types. The result isn't used, so drop it once it arrives.
    void queryClient.prefetchQuery(
      api.bookmarks.searchBookmarks.queryOptions(
        { text: "", searchMode: "fts", limit: 1 },
        { gcTime: 0, retry: false },
      ),
    );
  };

  const onRefresh = () => {
    queryClient.invalidateQueries(api.bookmarks.searchBookmarks.pathFilter());
  };

  const {
    data,
    error,
    refetch,
    isPending,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
  } = useInfiniteQuery(
    api.bookmarks.searchBookmarks.infiniteQueryOptions(
      {
        text: query,
        searchMode: effectiveSearchMode,
        sortOrder: canSort ? sortOrder : "relevance",
      },
      {
        enabled: query.trim().length > 0,
        // Retrying a server with no search set up only delays telling people.
        retry: (failureCount, error) =>
          !error.message.toLowerCase().includes("not configured") &&
          failureCount < 3,
        placeholderData: keepPreviousData,
        gcTime: 0,
        initialCursor: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
      },
    ),
  );

  const onEndReached = () => {
    if (!hasNextPage || isFetching) {
      return;
    }
    void fetchNextPage({ cancelRefetch: false });
  };

  const filteredHistory = useMemo(() => {
    if (searchText.trim().length === 0) {
      return history.slice(0, MAX_DISPLAY_SUGGESTIONS);
    }
    return history
      .filter((item) => item.toLowerCase().includes(searchText.toLowerCase()))
      .slice(0, MAX_DISPLAY_SUGGESTIONS);
  }, [searchText, history]);

  const commitTerm = (term: string) => {
    const normalized = withoutIncompleteFilter(term).trim();
    if (normalized.length > 0 && !error) {
      addTerm(normalized);
    }
  };

  return {
    searchText,
    query,
    searchMode,
    setSearchMode,
    sortOrder,
    setSortOrder,
    canSort,
    semanticSearchEnabled,
    history,
    filteredHistory,
    addTerm,
    commitTerm,
    clearHistory,
    data,
    error,
    refetch,
    isPending,
    onEndReached,
    isFetchingNextPage,
    onRefresh,
    warmSearch,
  };
}

export type BookmarkSearchState = ReturnType<typeof useBookmarkSearchState>;
