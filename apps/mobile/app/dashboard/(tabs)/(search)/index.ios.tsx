import { useCallback, useRef, useState } from "react";
import { Stack, useFocusEffect, useRoute } from "expo-router";
import type { SearchBarCommands } from "react-native-screens";
import BookmarkSearchResults from "@/components/search/BookmarkSearchResults";
import { SearchControls } from "@/components/search/SearchControls";
import { SEARCH_MODE_PLACEHOLDER_KEYS } from "@/components/search/SearchModeSelector";
import { useBulkSelection } from "@/lib/bulkSelection";
import { useTranslation } from "@/lib/i18n/hooks";
import { useBookmarkSearchState } from "@/lib/useBookmarkSearchState";

export default function SearchTab() {
  const { t } = useTranslation();
  const { key: screen } = useRoute();
  const [search, setSearch] = useState("");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const searchBarRef = useRef<SearchBarCommands>(
    null,
  ) as React.RefObject<SearchBarCommands>;
  const state = useBookmarkSearchState(search);

  useFocusEffect(
    useCallback(() => {
      // Coming back from a bulk action's sheet, the keyboard would cover the bar.
      if (useBulkSelection.getState().screen === screen) {
        return;
      }
      const id = setTimeout(() => searchBarRef.current?.focus(), 0);
      return () => clearTimeout(id);
    }, [screen]),
  );

  const handleSearchSubmit = (searchTerm: string) => {
    const term = searchTerm.trim();
    if (term.length > 0) {
      setSearch(term);
      searchBarRef.current?.setText(term);
      state.addTerm(term);
    }
    searchBarRef.current?.blur();
  };

  const handleFilterSelect = (query: string) => {
    setSearch(query);
    searchBarRef.current?.setText(query);
    if (!query.endsWith(" ")) {
      // The filter still needs a value.
      searchBarRef.current?.focus();
    } else if (!isSearchFocused) {
      state.commitTerm(query);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            ref: searchBarRef,
            placeholder: t(SEARCH_MODE_PLACEHOLDER_KEYS[state.searchMode]),
            onChangeText: (event) => setSearch(event.nativeEvent.text),
            onFocus: () => {
              setIsSearchFocused(true);
              state.warmSearch();
            },
            onBlur: () => {
              setIsSearchFocused(false);
              state.commitTerm(search);
            },
            onSearchButtonPress: () => handleSearchSubmit(search),
            autoCapitalize: "none",
            hideWhenScrolling: false,
          },
        }}
      />

      <BookmarkSearchResults
        rawSearch={search}
        isInputFocused={isSearchFocused}
        state={state}
        onSelectHistory={handleSearchSubmit}
        header={
          <SearchControls
            search={search}
            onSearchChange={handleFilterSelect}
            state={state}
          />
        }
      />
    </>
  );
}
