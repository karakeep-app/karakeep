import { Pressable, ScrollView } from "react-native";
import { Text } from "@/components/ui/Text";
import { useTranslation } from "@/lib/i18n/hooks";

import { useSearchSuggestions } from "@karakeep/shared-react/hooks/search-suggestions";
import {
  applySearchSuggestion,
  getActiveSearchToken,
  isIncompleteFilter,
} from "@karakeep/shared/searchQueryAutocomplete";

/**
 * Completes the word being typed. When there's nothing to complete, offers
 * common filters to add to the search instead.
 */
export function SearchFilterChips({
  search,
  onSearchChange,
}: {
  search: string;
  onSearchChange: (search: string) => void;
}) {
  const { t } = useTranslation();
  const { token } = getActiveSearchToken(search);

  const completions = useSearchSuggestions(search)
    .filter(({ insertText }) => insertText !== token)
    .map((suggestion) => ({
      label:
        suggestion.type === "qualifier"
          ? suggestion.insertText
          : suggestion.type === "tag"
            ? `#${suggestion.name}`
            : suggestion.name,
      result: applySearchSuggestion(search, suggestion).query,
    }));

  const shortcuts = [
    { label: t("lists.shortcut_favourites"), filter: "is:fav " },
    { label: t("lists.shortcut_tag"), filter: "#" },
    { label: t("search.shortcut_list"), filter: "list:" },
    { label: t("lists.shortcut_last_week"), filter: "age:<7d " },
    { label: t("lists.shortcut_site"), filter: "url:" },
    { label: t("bookmarks.archived"), filter: "is:archived " },
  ]
    .filter(({ filter }) => !filter.endsWith(" ") || !search.includes(filter))
    .map(({ label, filter }) => ({
      label,
      result: `${search.trimEnd()} ${filter}`.trimStart(),
    }));

  const isCompleting = completions.length > 0 || isIncompleteFilter(token);
  const chips = isCompleting ? completions : shortcuts;

  return (
    <ScrollView
      // Starts from the first chip again when the kind of chips changes.
      key={isCompleting ? "completions" : "shortcuts"}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      // Keeps its height without chips, so the results don't jump.
      className="h-11 grow-0"
      contentContainerClassName="items-center gap-2 px-4"
    >
      {chips.map(({ label, result }) => (
        <Pressable
          key={result}
          accessibilityRole="button"
          accessibilityLabel={t("search.add_filter_label", { name: label })}
          hitSlop={{ top: 6, bottom: 6 }}
          onPress={() => onSearchChange(result)}
          className="max-w-64 rounded-full bg-primary/10 px-3 py-1.5 active:opacity-60"
        >
          <Text variant="subhead" numberOfLines={1} className="text-primary">
            {label}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
