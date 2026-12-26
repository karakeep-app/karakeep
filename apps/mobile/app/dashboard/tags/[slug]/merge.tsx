import type { SearchBarCommands } from "react-native-screens";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  View,
} from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import FullPageSpinner from "@/components/ui/FullPageSpinner";
import { GroupedListRow } from "@/components/ui/GroupedList";
import { HeaderTextButton } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useCommonStrings,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useQuery } from "@tanstack/react-query";

import {
  useMergeTag,
  usePaginatedSearchTags,
} from "@karakeep/shared-react/hooks/tags";
import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";

export default function MergeTagPage() {
  const { slug: tagId } = useLocalSearchParams<{
    slug?: string | string[];
  }>();
  if (typeof tagId !== "string") {
    throw new Error("Unexpected param type");
  }

  const api = useTRPC();
  const { toast } = useToast();
  const { t } = useTranslation();
  const actions = useCommonActions();
  const strings = useCommonStrings();
  const searchBarRef = useRef<SearchBarCommands>(
    null,
  ) as React.RefObject<SearchBarCommands>;
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);

  const {
    data: tag,
    error: tagError,
    refetch: refetchTag,
  } = useQuery(api.tags.get.queryOptions({ tagId }));
  const {
    data,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
  } = usePaginatedSearchTags({
    limit: 50,
    sortBy: debouncedSearch ? "relevance" : "usage",
    nameContains: debouncedSearch,
  });

  const { mutate: mergeTag, isPending } = useMergeTag({
    onSuccess: () => {
      toast({ message: t("tags.merged"), variant: "success" });
    },
    onError: (e) => {
      toast({
        message: e.message || strings.somethingWentWrong,
        variant: "destructive",
      });
    },
  });

  if (!tag || !data) {
    return (
      <QueryPageState
        error={tagError ?? error}
        onRetry={() => {
          void refetchTag();
          void refetch();
        }}
      />
    );
  }

  if (isPending) {
    return <FullPageSpinner />;
  }

  const confirmMerge = (into: { id: string; name: string }) => {
    // iOS reopens the keyboard after the alert, over the error message.
    searchBarRef.current?.blur();
    Alert.alert(
      t("tags.merge_confirm_title", { name: tag.name, into: into.name }),
      t("tags.merge_confirm_message", { name: tag.name, into: into.name }),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: actions.t("actions.merge"),
          style: "destructive",
          onPress: () =>
            mergeTag(
              { fromTagIds: [tag.id], intoTagId: into.id },
              {
                // Only runs while this sheet is open. This tag is gone, so the
                // screen below shows the other one now.
                onSuccess: () =>
                  router.dismissTo({
                    pathname: "/dashboard/tags/[slug]",
                    params: { slug: into.id },
                  }),
              },
            ),
        },
      ],
    );
  };

  const options = data.tags.filter((option) => option.id !== tag.id);

  return (
    <>
      <Stack.Screen
        options={{
          headerLeft: () => (
            <HeaderTextButton
              label={actions.cancel}
              onPress={() => router.back()}
            />
          ),
          headerSearchBarOptions: {
            ref: searchBarRef,
            placeholder: t("tags_tab.search_placeholder"),
            autoCapitalize: "none",
            hideWhenScrolling: false,
            onChangeText: (event) => setSearch(event.nativeEvent.text),
          },
        }}
      />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        data={options}
        keyExtractor={(option) => option.id}
        ListHeaderComponent={
          <Text variant="footnote" color="tertiary" className="px-4 pb-2">
            {t("tags.merge_hint", { name: tag.name })}
          </Text>
        }
        renderItem={({ item, index }) => (
          <GroupedListRow
            isFirst={index === 0}
            isLast={index === options.length - 1}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("tags_tab.row_label", {
                name: item.name,
                count: item.numBookmarks,
              })}
              onPress={() => confirmMerge(item)}
              className="min-h-11 flex-row items-center gap-3 px-4 py-2.5 active:opacity-70"
            >
              <Text className="flex-1" numberOfLines={1}>
                {item.name}
              </Text>
              <Text variant="subhead" color="tertiary" className="tabular-nums">
                {item.numBookmarks}
              </Text>
            </Pressable>
          </GroupedListRow>
        )}
        onEndReached={() => {
          if (hasNextPage && !isFetching) {
            void fetchNextPage({ cancelRefetch: false });
          }
        }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          isFetchingNextPage ? (
            <ActivityIndicator className="py-4" />
          ) : undefined
        }
        ListEmptyComponent={
          <View className="items-center py-12">
            <Text color="tertiary">{t("manage_tags.no_tags_found")}</Text>
          </View>
        }
      />
    </>
  );
}
