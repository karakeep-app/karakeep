import { useState } from "react";
import { ScrollView } from "react-native";
import { router, Stack, useNavigation } from "expo-router";
import {
  byListPathName,
  ListPicker,
  listPathToPickerOption,
} from "@/components/lists/list-picker";
import QueryPageState from "@/components/QueryPageState";
import { SheetHeader, useDiscardGuard } from "@/components/ui/SheetHeader";
import { useBulkAction, useBulkSelection } from "@/lib/bulkSelection";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import { useHeaderHeight } from "expo-router/react-navigation";

import {
  useAddBookmarkToList,
  useBookmarkLists,
} from "@karakeep/shared-react/hooks/lists";

export default function BulkAddToListsPage() {
  const headerHeight = useHeaderHeight();
  const navigation = useNavigation();
  const { t } = useTranslation();
  const { add } = useCommonActions();
  const { run, isRunning } = useBulkAction();
  const { data, error, refetch } = useBookmarkLists();
  const { mutateAsync: addToList } = useAddBookmarkToList();
  const [search, setSearch] = useState("");
  const [listIds, setListIds] = useState<string[]>([]);
  // Closing doesn't stop a save, so there's nothing to discard while it runs.
  const allowLeave = useDiscardGuard(listIds.length > 0 && !isRunning);

  const save = async () => {
    const { bookmarks } = useBulkSelection.getState();
    const isDone = await run(
      bookmarks,
      async ({ id: bookmarkId }) => {
        for (const listId of listIds) {
          await addToList({ bookmarkId, listId });
        }
      },
      t("bulk.added_to_lists", { count: bookmarks.length }),
    );
    // The sheet can be closed while this is still saving.
    if (isDone && navigation.isFocused()) {
      allowLeave();
      router.back();
    }
  };

  if (!data) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const needle = search.trim().toLowerCase();
  const options = data.allPaths
    .filter((path) => {
      const list = path[path.length - 1];
      return list.userRole !== "viewer" && list.type !== "smart";
    })
    .sort(byListPathName)
    .map((path) => {
      const option = listPathToPickerOption(path);
      return {
        ...option,
        state: listIds.includes(option.id) ? ("selected" as const) : undefined,
      };
    })
    .filter((option) => option.label.toLowerCase().includes(needle));

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: t("lists.search_lists_placeholder"),
            onChangeText: (event) => setSearch(event.nativeEvent.text),
            autoCapitalize: "none",
            hideWhenScrolling: false,
          },
        }}
      />
      <SheetHeader
        saveLabel={add}
        onSave={() => void save()}
        saveDisabled={listIds.length === 0}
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
        <ListPicker
          options={options}
          onSelect={(id) => {
            // A running save wouldn't include it.
            if (isRunning) {
              return;
            }
            setListIds((prev) =>
              prev.includes(id) ? prev.filter((l) => l !== id) : [...prev, id],
            );
          }}
          emptyMessage={
            needle ? t("manage_lists.no_matching") : t("manage_lists.no_lists")
          }
        />
      </ScrollView>
    </>
  );
}
