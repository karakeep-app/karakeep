"use client";

import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useClientConfig } from "@/lib/clientConfig";
import { useDoBookmarkSearch } from "@/lib/hooks/bookmark-search";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Hash, Rss, Search, X } from "lucide-react";

import { useSearchHistory } from "@karakeep/shared-react/hooks/search-history";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { parseSearchQuery } from "@karakeep/shared/searchQueryParser";
import type { ZBookmarkSearchScope } from "@karakeep/shared/types/bookmarks";

import { EditListModal } from "../lists/EditListModal";
import QueryExplainerTooltip from "./QueryExplainerTooltip";
import { SearchModeSelector } from "./SearchModeSelector";
import { useSearchAutocomplete } from "./useSearchAutocomplete";

const SEARCH_PLACEHOLDERS = {
  fts: "search.keyword_placeholder",
  hybrid: "search.hybrid_placeholder",
  semantic: "search.semantic_placeholder",
} as const;

function useSearchScopeDetails(
  scope: ZBookmarkSearchScope | undefined,
  canSaveQuery: boolean,
) {
  const { t } = useTranslation();
  const api = useTRPC();
  const { data: lists } = useQuery(
    api.lists.list.queryOptions(undefined, { enabled: scope?.type === "list" }),
  );
  const { data: tag } = useQuery(
    api.tags.get.queryOptions(
      scope?.type === "tag" ? { tagId: scope.id } : skipToken,
    ),
  );
  // Relevance puts exact case-insensitive matches first. Two results are
  // enough to detect a collision without fetching the user's entire tag list.
  const { data: matches } = useQuery(
    api.tags.list.queryOptions(
      canSaveQuery && tag
        ? { nameContains: tag.name, sortBy: "relevance", limit: 2 }
        : skipToken,
    ),
  );
  const { data: feeds } = useQuery(
    api.feeds.list.queryOptions(undefined, { enabled: scope?.type === "feed" }),
  );

  // Smart lists refer to collections by name, so only offer Save when
  // the query language can represent this collection unambiguously.
  switch (scope?.type) {
    case "favourites":
      return { name: t("lists.favourites"), icon: "⭐️", qualifier: "is:fav" };
    case "archive":
      return {
        name: t("common.archive"),
        icon: "🗄️",
        qualifier: "is:archived",
      };
    case "feed": {
      const feed = feeds?.feeds.find((f) => f.id === scope.id);
      const unique =
        feed &&
        !feeds?.feeds.some((f) => f.id !== feed.id && f.name === feed.name);
      return {
        name: feed?.name ?? "…",
        icon: <Rss className="size-3.5 shrink-0" />,
        qualifier:
          unique && !feed.name.includes('"')
            ? `feed:"${feed.name}"`
            : undefined,
      };
    }
    case "tag": {
      const unique =
        tag &&
        matches?.tags[0]?.id === tag.id &&
        matches.tags[1]?.name.toLowerCase() !== tag.name.toLowerCase();
      return {
        name: tag?.name ?? "…",
        icon: <Hash className="size-3.5 shrink-0" />,
        qualifier:
          unique && !tag.name.includes('"') ? `tag:"${tag.name}"` : undefined,
      };
    }
    case "list": {
      const list = lists?.lists.find((l) => l.id === scope.id);
      const unique =
        list?.userRole === "owner" &&
        !lists?.lists.some(
          (l) =>
            l.id !== list.id && l.userRole === "owner" && l.name === list.name,
        );
      return {
        name: list?.name ?? "…",
        icon: list?.icon ?? "📁",
        shared: list?.hasCollaborators,
        qualifier:
          unique && !list.name.includes('"')
            ? `list:"${list.name}"`
            : undefined,
      };
    }
    case undefined:
      return {};
  }
}

function useFocusSearchOnKeyPress(
  inputRef: React.RefObject<HTMLInputElement | null>,
  value: string,
  setValue: (value: string) => void,
  setPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>,
) {
  useEffect(() => {
    function handleKeyPress(e: KeyboardEvent) {
      if (!inputRef.current) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.code === "KeyK") {
        e.preventDefault();
        inputRef.current.focus();
        // Move the cursor to the end of the input field, so you can continue typing
        const length = inputRef.current.value.length;
        inputRef.current.setSelectionRange(length, length);
        setPopoverOpen(true);
      }
      if (e.code === "Escape" && e.target == inputRef.current && value !== "") {
        e.preventDefault();
        inputRef.current.blur();
        setValue("");
      }
    }

    document.addEventListener("keydown", handleKeyPress);
    return () => {
      document.removeEventListener("keydown", handleKeyPress);
    };
  }, [inputRef, value, setValue, setPopoverOpen]);
}

const SearchInput = React.forwardRef<
  HTMLInputElement,
  React.HTMLAttributes<HTMLInputElement> & { loading?: boolean }
>(({ className, onKeyDown, ...props }, ref) => {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { semanticSearchEnabled, warmOnFocus } = useClientConfig().search;
  const {
    scope,
    removeScope,
    debounceSearch,
    searchQuery,
    doSearch,
    setSearchMode,
    searchMode,
    isInSearchPage,
    isNavigating,
  } = useDoBookmarkSearch();
  const { addTerm, history } = useSearchHistory({
    getItem: (k: string) => localStorage.getItem(k),
    setItem: (k: string, v: string) => localStorage.setItem(k, v),
    removeItem: (k: string) => localStorage.removeItem(k),
  });

  const [value, setValue] = useState(searchQuery);
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [newNestedListModalOpen, setNewNestedListModalOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const isHistorySelected = useRef(false);
  const isComposing = useRef(false);
  // What was typed, until the URL catches up with it and no search is in flight
  const pendingQuery = useRef<string | null>(null);

  const handleValueChange = useCallback(
    (newValue: string) => {
      setValue(newValue);
      pendingQuery.current = newValue;
      // Only trigger debounced search if not in IME composition mode
      if (!isComposing.current) {
        debounceSearch(newValue);
      }
      isHistorySelected.current = false; // Reset flag when user types
    },
    [debounceSearch],
  );

  const handleCompositionStart = useCallback(() => {
    isComposing.current = true;
  }, []);

  const handleCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLInputElement>) => {
      isComposing.current = false;
      // Trigger search with the final composed value
      const target = e.target as HTMLInputElement;
      debounceSearch(target.value);
    },
    [debounceSearch],
  );

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      // Let callers handle the event first, then apply our Home/End fix.
      onKeyDown?.(e);
      if (
        scope &&
        e.key === "Backspace" &&
        !value &&
        !isComposing.current &&
        !e.repeat
      ) {
        e.preventDefault();
        removeScope(value);
      }
      // cmdk's root handler prevents the default for Home/End to move the
      // list selection. The search box is a text field, so let the browser
      // move the caret (and handle shift-selection) instead.
      if (e.key === "Home" || e.key === "End") {
        e.stopPropagation();
      }
    },
    [onKeyDown, scope, value, removeScope],
  );

  const {
    suggestionGroups,
    hasSuggestions,
    isPopoverVisible,
    handleSuggestionSelect,
    handleCommandKeyDown,
  } = useSearchAutocomplete({
    value,
    onValueChange: handleValueChange,
    inputRef,
    isPopoverOpen,
    setIsPopoverOpen,
    t,
    history,
  });

  const handleHistorySelect = useCallback(
    (term: string) => {
      isHistorySelected.current = true;
      setValue(term);
      pendingQuery.current = term;
      doSearch(term);
      addTerm(term);
      setIsPopoverOpen(false);
      inputRef.current?.blur();
    },
    [doSearch, addTerm],
  );

  useFocusSearchOnKeyPress(inputRef, value, setValue, setIsPopoverOpen);
  useImperativeHandle(ref, () => inputRef.current!);

  // Show the query from the URL, unless there's newer text in the input. The URL
  // lags behind typing, so following it then would drop characters.
  useEffect(() => {
    if (!isInSearchPage) {
      return;
    }
    if (pendingQuery.current === null) {
      setValue(searchQuery);
    } else if (pendingQuery.current === searchQuery && !isNavigating) {
      pendingQuery.current = null;
    }
  }, [isInSearchPage, searchQuery, isNavigating]);

  // Clear the input when leaving the search page
  useEffect(() => {
    if (!isInSearchPage) {
      return;
    }
    return () => {
      pendingQuery.current = null;
      setValue("");
    };
  }, [isInSearchPage]);

  const handleFocus = useCallback(() => {
    setIsPopoverOpen(true);
    if (warmOnFocus) {
      // Fire an empty search so the search backend is warm by the time the
      // user types. The result isn't used, so drop it once it arrives.
      void queryClient.prefetchQuery(
        api.bookmarks.searchBookmarks.queryOptions(
          { text: "", searchMode: "fts", limit: 1 },
          { gcTime: 0, retry: false },
        ),
      );
    }
  }, [warmOnFocus, queryClient, api]);

  const handleBlur = useCallback(() => {
    // Only add to history if it wasn't a history selection
    if (value && !isHistorySelected.current) {
      addTerm(value);
    }

    // Reset the flag
    isHistorySelected.current = false;
    setIsPopoverOpen(false);
  }, [value, addTerm]);

  // Parse what's currently in the input rather than the query that's being
  // searched: the two diverge while typing, and when navigating away from the
  // search page the input is cleared but the last search query is kept around.
  const parsedValue = useMemo(() => parseSearchQuery(value), [value]);
  const canSaveQuery =
    parsedValue.result === "full" && parsedValue.text.length === 0;
  const { name, icon, shared, qualifier } = useSearchScopeDetails(
    scope,
    canSaveQuery,
  );
  const canSaveSearch = canSaveQuery && (!scope || !!qualifier);
  const excludeArchived =
    scope && "includeArchived" in scope && scope.includeArchived === false;
  const scopedLabel =
    scope &&
    (shared
      ? t("search.in_shared_list", { name })
      : t("search.in_collection", { name }));

  return (
    <div
      className={cn(
        "group relative min-w-0 flex-1",
        scope && "peer",
        className,
      )}
    >
      <EditListModal
        open={newNestedListModalOpen}
        setOpen={setNewNestedListModalOpen}
        prefill={{
          type: "smart",
          query: qualifier
            ? `${qualifier} ${excludeArchived ? "-is:archived " : ""}(${value.trim()})`
            : value,
        }}
      />
      <div
        className={cn(
          "absolute inset-y-0 right-1.5 z-50 flex items-center gap-1",
          scope && "max-md:hidden max-md:group-focus-within:flex",
        )}
      >
        {canSaveSearch ? (
          <Button
            onClick={() => setNewNestedListModalOpen(true)}
            size="none"
            variant="secondary"
            className="h-7 px-2 text-xs"
          >
            {t("actions.save")}
          </Button>
        ) : null}
        {/* The explainer shows nothing for an empty query, which would leave an
            empty link that only shows up as a dark square on hover */}
        {parsedValue.result !== "invalid" && (
          <Link
            href="https://docs.karakeep.com/help/search-query-language"
            target="_blank"
            className="flex size-7 shrink-0 items-center justify-center rounded-md stroke-foreground transition-colors hover:bg-background/80"
          >
            <QueryExplainerTooltip
              parsedSearchQuery={parsedValue}
              header={scopedLabel}
              className="text-muted-foreground"
            />
          </Link>
        )}
        {semanticSearchEnabled ? (
          <SearchModeSelector
            value={searchMode}
            onValueChange={(mode) => setSearchMode(mode, value)}
          />
        ) : null}
      </div>
      <Command
        shouldFilter={false}
        className={cn(
          "relative rounded-md bg-transparent",
          scope && "max-md:[&_[cmdk-input-wrapper]]:px-1.5",
        )}
        onKeyDown={handleCommandKeyDown}
      >
        <Popover open={isPopoverVisible}>
          <PopoverTrigger asChild>
            <div className="relative">
              <CommandInput
                ref={inputRef}
                leading={
                  scope && (
                    <>
                      <Search className="hidden size-4 shrink-0 opacity-50 lg:block" />
                      <button
                        type="button"
                        title={`${scopedLabel} · ${t("search.search_all")}`}
                        aria-label={t("search.search_all")}
                        className={cn(
                          "flex h-7 min-w-12 max-w-[52%] shrink-0 items-center gap-1 rounded-md bg-foreground/10 px-2 text-xs font-medium text-foreground hover:bg-foreground/20 lg:max-w-[42%]",
                          (canSaveSearch || semanticSearchEnabled) &&
                            "max-lg:max-w-[32%]",
                        )}
                        onMouseDown={(e) => e.preventDefault()}
                        onKeyDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          removeScope(value);
                          inputRef.current?.focus();
                        }}
                      >
                        {icon}
                        <span className="hidden truncate group-focus-within:block md:block">
                          {name}
                        </span>
                        <X className="size-3.5 shrink-0" />
                      </button>
                    </>
                  )
                }
                aria-label={scopedLabel}
                placeholder={
                  scope
                    ? t("search.short_placeholder")
                    : t(SEARCH_PLACEHOLDERS[searchMode])
                }
                value={value}
                onValueChange={handleValueChange}
                onCompositionStart={handleCompositionStart}
                onCompositionEnd={handleCompositionEnd}
                onFocus={handleFocus}
                onBlur={handleBlur}
                className={cn(
                  "h-10 min-w-0",
                  semanticSearchEnabled ? "pr-20 sm:pr-36" : "pr-10",
                  canSaveSearch &&
                    (semanticSearchEnabled ? "pr-32 sm:pr-48" : "pr-24"),
                  scope && "max-md:group-[:not(:focus-within)]:pr-0",
                  className,
                )}
                {...props}
                onKeyDown={handleInputKeyDown}
              />
            </div>
          </PopoverTrigger>
          <PopoverContent
            className="w-[--radix-popover-trigger-width] p-0"
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <CommandList className="max-h-96 overflow-y-auto">
              {hasSuggestions && <CommandItem value="-" className="hidden" />}
              {suggestionGroups.map((group) => (
                <CommandGroup key={group.id} heading={group.label}>
                  {group.items.map((item) => {
                    if (item.type === "history") {
                      return (
                        <CommandItem
                          key={item.id}
                          value={item.label}
                          onSelect={() => handleHistorySelect(item.term)}
                          onMouseDown={() => {
                            isHistorySelected.current = true;
                          }}
                          className="cursor-pointer"
                        >
                          <item.Icon className="h-4 w-4" />
                          <span>{item.label}</span>
                        </CommandItem>
                      );
                    }

                    return (
                      <CommandItem
                        key={item.id}
                        value={item.label}
                        onSelect={() => handleSuggestionSelect(item)}
                        className="cursor-pointer"
                      >
                        <item.Icon className="h-4 w-4" />
                        <div className="flex flex-col">
                          <span>{item.label}</span>
                          {item.description && (
                            <span className="text-xs text-muted-foreground">
                              {item.description}
                            </span>
                          )}
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
            </CommandList>
          </PopoverContent>
        </Popover>
      </Command>
    </div>
  );
});
SearchInput.displayName = "SearchInput";

export { SearchInput };
