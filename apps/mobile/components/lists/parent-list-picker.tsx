import { useMemo, useState } from "react";
import { ScrollView } from "react-native";
import { router, Stack } from "expo-router";
import {
  ListPicker,
  listPathToPickerOption,
} from "@/components/lists/list-picker";
import type { ListPickerOption } from "@/components/lists/list-picker";
import { HeaderTextButton } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import QueryPageState from "@/components/QueryPageState";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import { NO_PARENT_VALUE } from "@/lib/list-parent-selection";

import { useBookmarkLists } from "@karakeep/shared-react/hooks/lists";

/** The body of a sheet for choosing which of your lists to nest a list under. */
export function ParentListPicker({
  selectedId,
  savingId,
  hideSubtreeOf,
  description,
  onSelect,
}: {
  /** `null` when the list has no parent. */
  selectedId: string | null | undefined;
  /** The choice being saved, if picking one saves it right away. */
  savingId?: string | null;
  hideSubtreeOf?: string;
  description?: string;
  onSelect: (parentId: string | null) => void;
}) {
  const { t } = useTranslation();
  const actions = useCommonActions();
  const [search, setSearch] = useState("");
  const { data, error, refetch } = useBookmarkLists();

  const parentOptions = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return (data?.allPaths ?? [])
      .filter((path) => {
        const list = path[path.length - 1];
        return (
          // Lists can only be nested under lists you own
          list.userRole === "owner" &&
          (!hideSubtreeOf || !path.some((item) => item.id === hideSubtreeOf))
        );
      })
      .map(listPathToPickerOption)
      .filter(
        (option) =>
          !normalizedSearch ||
          option.label.toLowerCase().includes(normalizedSearch),
      );
  }, [data?.allPaths, hideSubtreeOf, search]);

  if (!data) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const isSaving = savingId !== undefined;
  const stateOf = (id: string | null): ListPickerOption["state"] =>
    id === savingId ? "loading" : id === selectedId ? "selected" : undefined;
  const options = [
    ...(search
      ? []
      : [
          {
            id: NO_PARENT_VALUE,
            label: t("lists.no_parent"),
            state: stateOf(null),
          },
        ]),
    ...parentOptions.map((option) => ({
      ...option,
      state: stateOf(option.id),
    })),
  ];

  return (
    <>
      <Stack.Screen
        options={{
          headerLeft: () => (
            <HeaderTextButton
              label={actions.cancel}
              disabled={isSaving}
              onPress={() => router.back()}
            />
          ),
          headerSearchBarOptions: {
            placeholder: t("lists.search_lists_placeholder"),
            autoCapitalize: "none",
            hideWhenScrolling: false,
            onChangeText: (event) => setSearch(event.nativeEvent.text),
          },
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}
        className="flex-1"
      >
        {description && (
          <Text variant="footnote" color="tertiary" className="px-4">
            {description}
          </Text>
        )}
        <ListPicker
          options={options}
          onSelect={(id) => {
            if (!isSaving) onSelect(id === NO_PARENT_VALUE ? null : id);
          }}
          emptyMessage={t("lists.no_lists_found")}
          singleChoice
        />
      </ScrollView>
    </>
  );
}
