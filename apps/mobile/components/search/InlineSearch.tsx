import { useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import BookmarkSearchResults from "@/components/search/BookmarkSearchResults";
import { SearchControls } from "@/components/search/SearchControls";
import { SEARCH_MODE_PLACEHOLDER_KEYS } from "@/components/search/SearchModeSelector";
import { useBookmarkSearchState } from "@/lib/useBookmarkSearchState";
import { TailwindResolver } from "@/components/TailwindResolver";
import { SearchInput } from "@/components/ui/SearchInput";
import { useTranslation } from "@/lib/i18n/hooks";
import { XIcon } from "lucide-react-native";

interface InlineSearchProps {
  onClose: () => void;
  rightElement?: React.ReactNode;
}

export default function InlineSearch({
  onClose,
  rightElement,
}: InlineSearchProps) {
  const [search, setSearch] = useState("");
  const [isInputFocused, setIsInputFocused] = useState(true);
  const inputRef = useRef<TextInputInstance>(null);
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const state = useBookmarkSearchState(search);

  const handleSearchSubmit = () => {
    state.commitTerm(search);
    inputRef.current?.blur();
  };

  const handleSelectHistory = (term: string) => {
    setSearch(term);
    state.commitTerm(term);
    inputRef.current?.blur();
  };

  const handleFilterSelect = (query: string) => {
    setSearch(query);
    if (!query.endsWith(" ")) {
      // The filter still needs a value.
      inputRef.current?.focus();
    } else if (!isInputFocused) {
      state.commitTerm(query);
    }
  };

  return (
    <View className="flex-1 bg-background">
      <View
        className="flex-row items-center gap-2 px-4 pb-2 pt-2"
        style={{ paddingTop: insets.top + 8 }}
      >
        <View className="flex-1">
          <SearchInput
            ref={inputRef}
            placeholder={t(SEARCH_MODE_PLACEHOLDER_KEYS[state.searchMode])}
            value={search}
            onChangeText={setSearch}
            onFocus={() => {
              setIsInputFocused(true);
              state.warmSearch();
            }}
            onBlur={() => {
              setIsInputFocused(false);
              state.commitTerm(search);
            }}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
            autoFocus
            autoCapitalize="none"
          />
        </View>
        {rightElement}
        <Pressable
          onPress={onClose}
          accessibilityLabel={t("search.close")}
          accessibilityRole="button"
          className="p-1"
        >
          <TailwindResolver
            className="text-muted-foreground"
            comp={(styles) => (
              <XIcon size={22} color={styles?.color?.toString()} />
            )}
          />
        </Pressable>
      </View>
      <SearchControls
        search={search}
        onSearchChange={handleFilterSelect}
        state={state}
      />
      <BookmarkSearchResults
        rawSearch={search}
        isInputFocused={isInputFocused}
        state={state}
        onSelectHistory={handleSelectHistory}
      />
    </View>
  );
}
