import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import {
  byListPathName,
  ListPicker,
  listPathToPickerOption,
} from "@/components/lists/list-picker";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsGroup,
  SettingsToggleRow,
} from "@/components/settings/settings-list";
import { GroupedHeader } from "@/components/ui/GroupedList";
import { HeaderTextButton } from "@/components/ui/SheetHeader";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useCommonStrings,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";

import {
  useBookmarkLists,
  useMergeLists,
} from "@karakeep/shared-react/hooks/lists";

export default function MergeListPage() {
  const { slug: listId } = useLocalSearchParams();
  if (typeof listId !== "string") {
    throw new Error("Unexpected param type");
  }
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const actions = useCommonActions();
  const strings = useCommonStrings();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [deleteSource, setDeleteSource] = useState(true);
  const { data, error, refetch } = useBookmarkLists();
  const source = data?.data.find((list) => list.id === listId);

  const {
    mutate: mergeLists,
    isPending,
    variables,
  } = useMergeLists({
    onSuccess: () =>
      toast({ message: tShared("toasts.lists.merged"), variant: "success" }),
    onError: (e) =>
      toast({
        message:
          e.data?.code === "BAD_REQUEST"
            ? e.message
            : strings.somethingWentWrong,
        variant: "destructive",
      }),
  });

  // Leaving mid-merge would land on a list that's about to be deleted.
  const disablePrevention = usePreventRemove(isPending);

  if (!data || !source) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  // The server only merges into manual lists you own.
  const destinations = data.allPaths
    .filter((path) => {
      const list = path[path.length - 1];
      return (
        list.type === "manual" &&
        list.userRole === "owner" &&
        !path.some((item) => item.id === listId)
      );
    })
    .sort(byListPathName)
    .map(listPathToPickerOption);
  const needle = search.trim().toLowerCase();
  const options = destinations
    .filter((option) => option.label.toLowerCase().includes(needle))
    .map((option) => ({
      ...option,
      state:
        isPending && variables.targetId === option.id
          ? ("loading" as const)
          : undefined,
    }));

  const merge = (targetId: string) =>
    mergeLists(
      { sourceId: listId, targetId, deleteSourceAfterMerge: deleteSource },
      {
        onSuccess: () => {
          disablePrevention();
          router.back();
          if (deleteSource) {
            // The list under the sheet is gone.
            router.replace(`/dashboard/lists/${targetId}`);
          }
        },
      },
    );

  const confirmMerge = (targetId: string) => {
    const target = data.data.find((list) => list.id === targetId);
    if (!target || isPending) return;
    const names = { source: source.name, target: target.name };
    Alert.alert(
      t("lists.merge_into_title", { name: target.name }),
      [
        deleteSource
          ? t("lists.merge_delete_message", names)
          : t("lists.merge_keep_message", names),
        source.hasCollaborators && t("lists.merge_skips_collaborators"),
      ]
        .filter(Boolean)
        .join(" "),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: deleteSource
            ? t("lists.merge_and_delete")
            : tShared("actions.merge"),
          style: deleteSource ? "destructive" : "default",
          onPress: () => merge(targetId),
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerLeft: () => (
            <HeaderTextButton
              label={actions.cancel}
              disabled={isPending}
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
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 24 }}
        className="flex-1"
      >
        <SettingsGroup>
          <SettingsToggleRow
            label={tShared("lists.delete_after_merge")}
            value={deleteSource}
            onValueChange={setDeleteSource}
            disabled={isPending}
          />
        </SettingsGroup>
        <View className="gap-1.5">
          <GroupedHeader label={tShared("lists.destination_list")} />
          <ListPicker
            options={options}
            onSelect={confirmMerge}
            emptyMessage={
              destinations.length > 0
                ? t("lists.no_lists_found")
                : t("lists.merge_no_destinations")
            }
            singleChoice
          />
        </View>
      </ScrollView>
    </>
  );
}
