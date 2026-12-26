import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import HighlightColorFilter from "@/components/highlights/HighlightColorFilter";
import HighlightList from "@/components/highlights/HighlightList";
import QueryPageState from "@/components/QueryPageState";
import EmptyState from "@/components/ui/EmptyState";
import { SearchInput } from "@/components/ui/SearchInput";
import { useTranslation } from "@/lib/i18n/hooks";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { PenLine } from "lucide-react-native";

import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";
import type { ZHighlightColor } from "@karakeep/shared/types/highlights";

// Enough to fill a tablet, so scrolling is always what loads the next page.
const FILTERED_PAGE_SIZE = 50;

export default function Highlights() {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [color, setColor] = useState<ZHighlightColor>();
  const debouncedSearch = useDebounce(searchQuery, 300);
  // Clearing the field applies right away.
  const searchText = searchQuery && debouncedSearch.trim();

  const allHighlights = useInfiniteQuery(
    api.highlights.getAll.infiniteQueryOptions(
      { color, limit: color && FILTERED_PAGE_SIZE },
      {
        enabled: !searchText,
        initialCursor: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
      },
    ),
  );
  const matchingHighlights = useInfiniteQuery(
    api.highlights.search.infiniteQueryOptions(
      { text: searchText, color, limit: FILTERED_PAGE_SIZE },
      {
        enabled: !!searchText,
        gcTime: 0,
        initialCursor: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
      },
    ),
  );
  const {
    data,
    error,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isPaused,
    refetch,
  } = searchText ? matchingHighlights : allHighlights;

  const isFiltering = !!searchQuery || !!color;

  if (!data && !isFiltering) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const highlights = data?.pages.flatMap((p) => p.highlights) ?? [];
  // Servers before 0.35 ignore the color and return every highlight.
  const isColorUnsupported =
    !!color && highlights.some((h) => h.color !== color);

  const clearFilters = () => {
    setSearchQuery("");
    setColor(undefined);
  };

  const onRefresh = () => {
    queryClient.invalidateQueries(api.highlights.getAll.pathFilter());
    queryClient.invalidateQueries(api.highlights.search.pathFilter());
  };

  const onEndReached = () => {
    if (!hasNextPage || isFetching || isColorUnsupported) {
      return;
    }
    void fetchNextPage({ cancelRefetch: false });
  };

  let emptyState: React.ReactElement | undefined;
  if (!data) {
    emptyState =
      error || isPaused ? (
        <QueryPageState error={error} onRetry={() => refetch()} />
      ) : (
        <ActivityIndicator className="py-12" />
      );
  } else if (isFiltering) {
    emptyState = (
      <EmptyState
        icon={PenLine}
        title={
          isColorUnsupported
            ? t("highlights.color_unsupported_title")
            : t("highlights.no_matching_title")
        }
        subtitle={
          isColorUnsupported
            ? t("highlights.color_unsupported_subtitle")
            : t("highlights.no_matching_subtitle")
        }
        actionLabel={t("highlights.clear_filters")}
        onAction={clearFilters}
      />
    );
  }

  return (
    <HighlightList
      highlights={isColorUnsupported ? [] : highlights}
      header={
        isFiltering || highlights.length > 0 ? (
          <View className="gap-2.5">
            <SearchInput
              placeholder={t("highlights.search_placeholder")}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            <HighlightColorFilter value={color} onChange={setColor} />
          </View>
        ) : undefined
      }
      emptyState={emptyState}
      onRefresh={onRefresh}
      fetchNextPage={onEndReached}
      isFetchingNextPage={isFetchingNextPage}
      isRefreshing={false}
    />
  );
}
