import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useClientConfig } from "@/lib/clientConfig";
import { useInBookmarkGridStore } from "@/lib/store/useInBookmarkGridStore";
import { useSortOrderStore } from "@/lib/store/useSortOrderStore";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";

import type {
  ZBookmarkSearchMode,
  ZBookmarkSearchScope,
  ZGetBookmarksRequest,
} from "@karakeep/shared/types/bookmarks";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { parseSearchQuery } from "@karakeep/shared/searchQueryParser";

import { useInSearchPageStore } from "../store/useInSearchPageStore";

const DEFAULT_SEARCH_MODE: ZBookmarkSearchMode = "fts";
// Semantic searches embed the query, so wait for a pause in typing.
const SEARCH_DEBOUNCE_MS: Record<ZBookmarkSearchMode, number> = {
  fts: 10,
  semantic: 300,
  hybrid: 300,
};

function parseSearchMode(value: string | null): ZBookmarkSearchMode {
  if (value === "semantic" || value === "hybrid") {
    return value;
  }
  return DEFAULT_SEARCH_MODE;
}

function getGridScope(
  query?: Partial<ZGetBookmarksRequest>,
): ZBookmarkSearchScope | undefined {
  if (!query) {
    return undefined;
  }
  const includeArchived = query.archived !== false;
  if (query.listId) {
    return { type: "list", id: query.listId, includeArchived };
  }
  if (query.tagId) {
    return { type: "tag", id: query.tagId, includeArchived };
  }
  if (query.rssFeedId) {
    return { type: "feed", id: query.rssFeedId };
  }
  if (query.favourited) {
    return { type: "favourites" };
  }
  if (query.archived) {
    return { type: "archive" };
  }
  // Home hides archived bookmarks but remains the global search entry point.
  return undefined;
}

function buildSearchHref(
  query: string,
  mode: ZBookmarkSearchMode,
  scope?: ZBookmarkSearchScope,
) {
  const params = new URLSearchParams();
  if (query) {
    params.set("q", query);
  }
  if (mode !== DEFAULT_SEARCH_MODE) {
    params.set("mode", mode);
  }
  if (scope) {
    if ("id" in scope) {
      params.set(`${scope.type}Id`, scope.id);
    } else {
      params.set("scope", scope.type);
    }
    if ("includeArchived" in scope && scope.includeArchived === false) {
      params.set("includeArchived", "false");
    }
  }
  const queryString = params.toString();
  return `/dashboard/search${queryString ? `?${queryString}` : ""}`;
}

export function useBookmarkSearchState() {
  const { semanticSearchEnabled } = useClientConfig().search;
  const searchParams = useSearchParams();
  const searchQuery = searchParams.get("q") ?? "";
  const searchMode = parseSearchMode(searchParams.get("mode"));
  const pathname = usePathname();
  const scopeType = searchParams.get("scope");
  const scope: ZBookmarkSearchScope | undefined =
    scopeType === "favourites" || scopeType === "archive"
      ? { type: scopeType }
      : getGridScope({
          listId: searchParams.get("listId") ?? undefined,
          tagId: searchParams.get("tagId") ?? undefined,
          rssFeedId: searchParams.get("feedId") ?? undefined,
          archived:
            searchParams.get("includeArchived") === "false" ? false : undefined,
        });
  const isSearchPath = pathname.startsWith("/dashboard/search");
  // Other pages use `q` for their own filters (e.g. tags), so start empty there.
  const lastSearch = useRef(
    isSearchPath
      ? { searchQuery, searchMode, scope }
      : { searchQuery: "", searchMode: DEFAULT_SEARCH_MODE, scope: undefined },
  );

  // Only update the effective search state when on the search page.
  // This prevents the query or mode from resetting when intercepting routes
  // change the URL (e.g., opening a bookmark preview dialog).
  if (isSearchPath) {
    lastSearch.current = { searchQuery, searchMode, scope };
  }

  const effectiveSearch = lastSearch.current;
  const parsed = useMemo(
    () => parseSearchQuery(effectiveSearch.searchQuery),
    [effectiveSearch.searchQuery],
  );
  const selectedSearchMode = semanticSearchEnabled
    ? effectiveSearch.searchMode
    : DEFAULT_SEARCH_MODE;

  // A query with no text (e.g. one made up entirely of qualifiers like
  // `is:fav`) has nothing to embed, so it can only be served by full-text
  // search. Keep the selected mode around for the UI, but search with fts.
  const hasQueryText = parsed.text.trim().length > 0;

  return {
    scope: effectiveSearch.scope,
    searchQuery: effectiveSearch.searchQuery,
    searchMode: selectedSearchMode,
    effectiveSearchMode: hasQueryText
      ? selectedSearchMode
      : DEFAULT_SEARCH_MODE,
    parsedSearchQuery: parsed,
  };
}

export function useDoBookmarkSearch() {
  const router = useRouter();
  const {
    searchQuery,
    searchMode,
    scope: searchScope,
  } = useBookmarkSearchState();
  const pathname = usePathname();
  const gridQuery = useInBookmarkGridStore((state) => state.query);
  const inSearchPage = useInSearchPageStore((val) => val.inSearchPage);
  const isInSearchPage = pathname === "/dashboard/search" || inSearchPage;
  const activeScope = isInSearchPage ? searchScope : getGridScope(gridQuery);
  // Edits made before the URL catches up must already search globally.
  // Stop overriding the scope once the URL clears it or we leave the page.
  const [dismissedOn, setDismissedOn] = useState<string>();
  if (
    dismissedOn &&
    (dismissedOn !== pathname || (isInSearchPage && !searchScope))
  ) {
    setDismissedOn(undefined);
  }
  const scope = dismissedOn ? undefined : activeScope;
  const timeoutId = useRef<ReturnType<typeof setTimeout>>(null);
  const [isNavigating, startTransition] = useTransition();

  const cancelPendingSearch = useCallback(() => {
    if (timeoutId.current !== null) {
      clearTimeout(timeoutId.current);
      timeoutId.current = null;
    }
  }, []);

  useEffect(() => cancelPendingSearch, [cancelPendingSearch]);

  const navigateToSearch = useCallback(
    (
      query: string,
      mode: ZBookmarkSearchMode,
      nextScope?: ZBookmarkSearchScope,
    ) => {
      cancelPendingSearch();
      const href = buildSearchHref(query, mode, nextScope);
      // The first search may have replaced the grid while this edit was
      // debounced. Only push while we're still on the collection.
      startTransition(() => {
        if (getGridScope(useInBookmarkGridStore.getState().query)) {
          router.push(href);
        } else {
          router.replace(href);
        }
      });
    },
    [router, cancelPendingSearch],
  );

  const doSearch = useCallback(
    (val: string) => navigateToSearch(val, searchMode, scope),
    [navigateToSearch, searchMode, scope],
  );

  function removeScope(value: string) {
    setDismissedOn(pathname);
    if (isInSearchPage || value) {
      navigateToSearch(value, searchMode);
    } else {
      cancelPendingSearch();
    }
  }

  const debounceSearch = useCallback(
    (val: string) => {
      cancelPendingSearch();
      timeoutId.current = setTimeout(() => {
        doSearch(val);
      }, SEARCH_DEBOUNCE_MS[searchMode]);
    },
    [cancelPendingSearch, doSearch, searchMode],
  );

  const setSearchMode = useCallback(
    (mode: ZBookmarkSearchMode, query = searchQuery) =>
      navigateToSearch(query, mode, scope),
    [navigateToSearch, searchQuery, scope],
  );

  return {
    scope,
    removeScope,
    doSearch,
    debounceSearch,
    setSearchMode,
    searchQuery: isInSearchPage ? searchQuery : "",
    searchMode,
    isInSearchPage,
    isNavigating,
  };
}

export function useBookmarkSearch() {
  const api = useTRPC();
  const { searchQuery, effectiveSearchMode, scope } = useBookmarkSearchState();
  const sortOrder = useSortOrderStore((state) => state.sortOrder);
  const effectiveSortOrder =
    effectiveSearchMode === "fts" ? sortOrder : ("relevance" as const);

  const {
    data,
    isPending,
    isPlaceholderData,
    error,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery(
    api.bookmarks.searchBookmarks.infiniteQueryOptions(
      {
        text: searchQuery,
        scope,
        searchMode: effectiveSearchMode,
        sortOrder: effectiveSortOrder,
      },
      {
        placeholderData: keepPreviousData,
        gcTime: 0,
        initialCursor: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
      },
    ),
  );

  return {
    error,
    data,
    isPending,
    isPlaceholderData,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  };
}
