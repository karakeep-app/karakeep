import { Fragment, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { router, Stack, useNavigation } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import { AppIcon, SelectionIndicator } from "@/components/ui/AppIcon";
import { GroupedSection, RowSeparator } from "@/components/ui/GroupedList";
import { SheetHeader, useDiscardGuard } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import { useBulkAction, useBulkSelection } from "@/lib/bulkSelection";
import { useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQueries } from "@tanstack/react-query";
import { CircleMinus, Plus } from "lucide-react-native";
import { useHeaderHeight } from "expo-router/react-navigation";

import { useUpdateBookmarkTags } from "@karakeep/shared-react/hooks/bookmarks";
import { useTagAutocomplete } from "@karakeep/shared-react/hooks/tags";
import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";

type TagChange = "attach" | "detach";

interface TagRow {
  /** Unset for tags that don't exist yet. */
  id?: string;
  name: string;
  /** How many of the bookmarks have it. */
  count: number;
}

export default function BulkManageTagsPage() {
  const api = useTRPC();
  const headerHeight = useHeaderHeight();
  const navigation = useNavigation();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { run, isRunning } = useBulkAction();
  const { mutateAsync: updateTags } = useUpdateBookmarkTags();
  const [search, setSearch] = useState("");
  const {
    data: allTags,
    error,
    refetch,
  } = useTagAutocomplete({
    nameContains: useDebounce(search.trim(), 200),
    select: (data) => data.tags,
  });

  // A copy, as saving clears the real one while this closes.
  const [selection, setSelection] = useState(
    () => useBulkSelection.getState().bookmarks,
  );
  // The cards' own queries, as the list's copy can miss recent tag changes.
  const bookmarks = useQueries({
    queries: selection.map(({ id }) =>
      api.bookmarks.getBookmark.queryOptions({ bookmarkId: id }),
    ),
  }).map(({ data }, index) => data ?? selection[index]);
  const total = bookmarks.length;
  // By tag name, which is unique and also covers tags that don't exist yet.
  const [changes, setChanges] = useState(
    new Map<string, { row: TagRow; change: TagChange }>(),
  );
  // Closing doesn't stop a save, so there's nothing to discard while it runs.
  const allowLeave = useDiscardGuard(changes.size > 0 && !isRunning);

  if (!allTags) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const used = new Map<string, TagRow>();
  for (const { id, name } of bookmarks.flatMap((b) => b.tags)) {
    used.set(name, { id, name, count: (used.get(name)?.count ?? 0) + 1 });
  }
  // Ones just created, or found by searching past the tags listed by default.
  const stagedTags = [...changes.values()]
    .map(({ row }) => ({ ...row, count: 0 }))
    .filter(
      ({ name }) =>
        !used.has(name) && !allTags.some((tag) => tag.name === name),
    );
  const needle = search.trim().toLowerCase();
  const rows = [
    ...[...used.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    ),
    ...stagedTags,
    ...allTags
      .filter((tag) => !used.has(tag.name))
      .map(({ id, name }) => ({ id, name, count: 0 })),
  ].filter((row) => row.name.toLowerCase().includes(needle));
  const canCreate =
    needle.length > 0 && !rows.some((row) => row.name.toLowerCase() === needle);

  // A tag that only some have goes to all of them, then to none, then back.
  const toggle = (row: TagRow) => {
    // A running save wouldn't include it.
    if (isRunning) {
      return;
    }
    const isPartial = row.count > 0 && row.count < total;
    const current = changes.get(row.name)?.change;
    const next = new Map(changes);
    if (current === "attach" && isPartial) {
      next.set(row.name, { row, change: "detach" });
    } else if (current) {
      next.delete(row.name);
    } else {
      next.set(row.name, {
        row,
        change: row.count === total ? "detach" : "attach",
      });
    }
    setChanges(next);
  };

  const save = async () => {
    const pick = (change: TagChange) =>
      [...changes.values()]
        .filter((c) => c.change === change)
        .map(({ row }) => ({ tagId: row.id, tagName: row.name }));
    const isDone = await run(
      selection,
      (b) =>
        updateTags({
          bookmarkId: b.id,
          attach: pick("attach"),
          detach: pick("detach"),
        }),
      t("bulk.updated", { count: selection.length }),
    );
    if (!isDone) {
      // Only what failed is left to try again.
      setSelection(useBulkSelection.getState().bookmarks);
    }
    // The sheet can be closed while this is still saving.
    if (isDone && navigation.isFocused()) {
      allowLeave();
      router.back();
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: t("tags_tab.search_placeholder"),
            onChangeText: (event) => setSearch(event.nativeEvent.text),
            autoCapitalize: "none",
            hideWhenScrolling: false,
          },
        }}
      />
      <SheetHeader
        onSave={() => void save()}
        saveDisabled={changes.size === 0}
        isSaving={isRunning}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: 40 + headerHeight,
        }}
        className="flex-1"
      >
        {(canCreate || rows.length > 0) && (
          <GroupedSection>
            {canCreate && (
              <Pressable
                accessibilityRole="button"
                onPress={() => toggle({ name: search.trim(), count: 0 })}
                className="min-h-11 flex-row items-center justify-between px-4 py-2.5 active:opacity-70"
              >
                <Text className="flex-1 pr-3 text-primary">
                  {t("manage_tags.create_tag", { name: search.trim() })}
                </Text>
                <Plus size={20} color={colors.primary} strokeWidth={2} />
              </Pressable>
            )}
            {rows.map((row, index) => {
              const change = changes.get(row.name)?.change;
              const isPartial = !change && row.count > 0 && row.count < total;
              const isSelected = change
                ? change === "attach"
                : row.count === total;
              return (
                <Fragment key={row.name}>
                  {(index > 0 || canCreate) && <RowSeparator />}
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{
                      checked: isPartial ? "mixed" : isSelected,
                    }}
                    onPress={() => toggle(row)}
                    className="min-h-11 flex-row items-center gap-3 px-4 py-2.5 active:opacity-70"
                  >
                    <Text className="flex-1">{row.name}</Text>
                    {isPartial ? (
                      <>
                        <Text variant="footnote" color="tertiary">
                          {t("bulk.tag_count", { count: row.count, total })}
                        </Text>
                        <AppIcon
                          icon={CircleMinus}
                          size={22}
                          color={colors.primary}
                        />
                      </>
                    ) : (
                      <SelectionIndicator
                        selected={isSelected}
                        selectedColor={colors.primary}
                        color={colors.grey}
                      />
                    )}
                  </Pressable>
                </Fragment>
              );
            })}
          </GroupedSection>
        )}
        {!canCreate && rows.length === 0 && (
          <View className="items-center py-12">
            <Text color="tertiary">{t("manage_tags.no_tags_found")}</Text>
          </View>
        )}
      </ScrollView>
    </>
  );
}
