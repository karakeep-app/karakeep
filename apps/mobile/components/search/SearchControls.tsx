import { View } from "react-native";
import { SearchFilterChips } from "@/components/search/SearchFilterChips";
import { SearchModeSelector } from "@/components/search/SearchModeSelector";
import { SearchOptionMenu } from "@/components/search/SearchOptionMenu";
import { useTranslation } from "@/lib/i18n/hooks";
import { ArrowDown, ArrowUp, ListFilter } from "lucide-react-native";

import type { BookmarkSearchState } from "@/lib/useBookmarkSearchState";

import type { ZSortOrder } from "@karakeep/shared/types/bookmarks";

function SortOrderSelector({
  value,
  onValueChange,
}: {
  value: ZSortOrder;
  onValueChange: (value: ZSortOrder) => void;
}) {
  const { t } = useTranslation();
  const options = [
    {
      value: "relevance" as const,
      label: t("search.sort_relevance"),
      image: "line.3.horizontal.decrease" as const,
      Icon: ListFilter,
    },
    {
      value: "desc" as const,
      label: t("bookmarks.sort_newest"),
      image: "arrow.down" as const,
      Icon: ArrowDown,
    },
    {
      value: "asc" as const,
      label: t("bookmarks.sort_oldest"),
      image: "arrow.up" as const,
      Icon: ArrowUp,
    },
  ];
  const active = options.find((option) => option.value === value) ?? options[0];

  return (
    <SearchOptionMenu
      title={t("bookmarks.sort_menu")}
      options={options}
      value={value}
      onValueChange={onValueChange}
      accessibilityLabel={t("search.sort_active_label", {
        order: active.label,
      })}
    />
  );
}

/** The filters, sort order and search mode shown under the search field. */
export function SearchControls({
  search,
  onSearchChange,
  state,
}: {
  search: string;
  onSearchChange: (search: string) => void;
  state: BookmarkSearchState;
}) {
  const showSort = state.canSort && state.searchText.trim().length > 0;

  return (
    <View>
      <SearchFilterChips search={search} onSearchChange={onSearchChange} />
      {(showSort || state.semanticSearchEnabled) && (
        <View className="flex-row justify-end gap-2 px-4 py-1">
          {showSort && (
            <SortOrderSelector
              value={state.sortOrder}
              onValueChange={state.setSortOrder}
            />
          )}
          <SearchModeSelector
            value={state.searchMode}
            onValueChange={state.setSearchMode}
          />
        </View>
      )}
    </View>
  );
}
