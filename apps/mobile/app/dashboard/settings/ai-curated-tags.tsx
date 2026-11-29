import type { SearchBarCommands } from "react-native-screens";
import React, { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Stack } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsScreen,
  SettingsSeparator,
} from "@/components/settings/settings-list";
import { SelectionIndicator } from "@/components/ui/AppIcon";
import { Text } from "@/components/ui/Text";
import { showUndoToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useCommonStrings,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useUpdateUserSettingsOptimistic } from "@/lib/userSettings";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react-native";

import { useTagAutocomplete } from "@karakeep/shared-react/hooks/tags";
import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";

interface TagRow {
  id: string;
  name: string;
}

/**
 * Lists only the curated tags; other tags are found through search, since a
 * library can have far too many tags to scroll through.
 */
export default function AICuratedTagsPage() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const strings = useCommonStrings();
  const actions = useCommonActions();
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();
  const searchBarRef = useRef<SearchBarCommands>(
    null,
  ) as React.RefObject<SearchBarCommands>;
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 200);
  const isSearching = search.trim().length > 0;
  const updateSettings = useUpdateUserSettingsOptimistic();

  const {
    data: settings,
    error: settingsError,
    refetch: refetchSettings,
  } = useQuery(api.users.settings.queryOptions());

  // The tags curated when the page opened, plus any picked since, stay listed
  // in a fixed order even after being unticked, so a mistaken tap is easy to
  // take back and rows don't jump out from under your finger.
  const openingIds = useRef<string[] | null>(null);
  if (settings && !openingIds.current) {
    openingIds.current = settings.curatedTagIds ?? [];
  }
  const hasOpeningTags = (openingIds.current?.length ?? 0) > 0;
  const {
    data: openingTags,
    error: openingTagsError,
    refetch: refetchOpeningTags,
  } = useQuery(
    api.tags.list.queryOptions(
      { ids: openingIds.current ?? [] },
      { enabled: hasOpeningTags },
    ),
  );
  const [pickedTags, setPickedTags] = useState<TagRow[]>([]);

  const {
    data: searchResults,
    isFetching: isSearchFetching,
    isPaused: isSearchPaused,
    error: searchError,
    refetch: refetchSearch,
  } = useTagAutocomplete({
    nameContains: debouncedSearch,
    enabled: debouncedSearch.length > 0,
  });

  const selectedIds = useMemo(
    () => new Set(settings?.curatedTagIds ?? []),
    [settings?.curatedTagIds],
  );

  const listedTags = useMemo(() => {
    const byId = new Map((openingTags?.tags ?? []).map((tag) => [tag.id, tag]));
    const opening = (openingIds.current ?? [])
      .map((id) => byId.get(id))
      .filter((tag): tag is NonNullable<typeof tag> => tag != null)
      .map((tag) => ({ id: tag.id, name: tag.name }));
    const openingSet = new Set(opening.map((tag) => tag.id));
    return [...opening, ...pickedTags.filter((tag) => !openingSet.has(tag.id))];
  }, [openingTags, pickedTags]);

  // While a search is paused offline, the kept previous results would pass
  // for matches of the new text, so show none.
  const rows: TagRow[] = isSearching
    ? isSearchPaused
      ? []
      : (searchResults?.tags ?? []).map((tag) => ({
          id: tag.id,
          name: tag.name,
        }))
    : listedTags;

  const saveIds = (ids: string[]) =>
    updateSettings({ curatedTagIds: ids.length > 0 ? ids : null });

  const toggle = (tag: TagRow) => {
    const current = settings?.curatedTagIds ?? [];
    if (selectedIds.has(tag.id)) {
      saveIds(current.filter((id) => id !== tag.id));
    } else {
      setPickedTags((prev) =>
        prev.some((picked) => picked.id === tag.id) ? prev : [...prev, tag],
      );
      saveIds([...current, tag.id]);
    }
  };

  if (!settings || (hasOpeningTags && !openingTags)) {
    return (
      <QueryPageState
        error={settingsError ?? openingTagsError}
        onRetry={() => {
          void refetchSettings();
          void refetchOpeningTags();
        }}
      />
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            ref: searchBarRef,
            placeholder: t("tags_tab.search_placeholder"),
            onChangeText: (event) => setSearch(event.nativeEvent.text),
            autoCapitalize: "none",
            hideWhenScrolling: false,
          },
        }}
      />
      <SettingsScreen keyboardShouldPersistTaps="handled">
        {isSearching ? null : (
          <Text variant="footnote" color="tertiary" className="px-4">
            {tShared("settings.ai.curated_tags_description")}
          </Text>
        )}
        {rows.length > 0 ? (
          <SettingsGroup>
            {rows.map((tag, index) => (
              <React.Fragment key={tag.id}>
                {index > 0 ? <SettingsSeparator /> : null}
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selectedIds.has(tag.id) }}
                  className="min-h-11 flex-row items-center justify-between px-4 py-2.5 active:bg-muted/10"
                  onPress={() => toggle(tag)}
                >
                  <Text className="flex-1 pr-3">{tag.name}</Text>
                  <SelectionIndicator
                    color={colors.grey}
                    selected={selectedIds.has(tag.id)}
                    selectedColor={colors.primary}
                  />
                </Pressable>
              </React.Fragment>
            ))}
          </SettingsGroup>
        ) : isSearching ? (
          <View className="items-center py-12">
            {isSearchPaused ? (
              <Text color="tertiary">{t("offline_state.offline_heading")}</Text>
            ) : isSearchFetching || debouncedSearch !== search.trim() ? (
              <ActivityIndicator />
            ) : searchError ? (
              <Pressable
                accessibilityRole="button"
                className="items-center gap-1"
                onPress={() => void refetchSearch()}
              >
                <Text color="tertiary">{strings.somethingWentWrong}</Text>
                <Text className="text-primary">{actions.retry}</Text>
              </Pressable>
            ) : (
              <Text color="tertiary">{t("manage_tags.no_tags_found")}</Text>
            )}
          </View>
        ) : null}
        {isSearching ? null : (
          <SettingsGroup>
            <SettingsActionRow
              label={t("settings.ai_curated_tags_add")}
              leading={
                <Plus color={colors.primary} size={20} strokeWidth={2} />
              }
              onPress={() => searchBarRef.current?.focus()}
              tone="primary"
            />
          </SettingsGroup>
        )}
        {selectedIds.size > 0 && !isSearching ? (
          <SettingsGroup>
            <SettingsActionRow
              centered
              label={t("manage_tags.remove_all")}
              onPress={() => {
                const previous = settings.curatedTagIds ?? [];
                saveIds([]);
                showUndoToast(t("settings.ai_curated_tags_cleared"), () => {
                  // Keep anything picked since, rather than restoring the old
                  // list wholesale.
                  const current =
                    queryClient.getQueryData(api.users.settings.queryKey())
                      ?.curatedTagIds ?? [];
                  saveIds([
                    ...previous,
                    ...current.filter((id) => !previous.includes(id)),
                  ]);
                });
              }}
            />
          </SettingsGroup>
        ) : null}
      </SettingsScreen>
    </>
  );
}
