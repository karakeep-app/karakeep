import { useState } from "react";
import {
  Alert,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Link, router, Stack } from "expo-router";
import { AppIcon } from "@/components/ui/AppIcon";
import QueryPageState from "@/components/QueryPageState";
import { ProfileAvatarButton } from "@/components/settings/ProfileAvatarButton";
import ChevronRight from "@/components/ui/ChevronRight";
import EmptyState from "@/components/ui/EmptyState";
import { FAB } from "@/components/ui/FAB";
import { SearchInput } from "@/components/ui/SearchInput";
import { GroupedListRow } from "@/components/ui/GroupedList";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useCommonStrings,
  useTranslation,
} from "@/lib/i18n/hooks";
import { inlineMenuGroup } from "@/lib/menuGroups";
import { useColorScheme } from "@/lib/useColorScheme";
import { READABLE_CONTENT_MAX_WIDTH } from "@/lib/responsive";
import useAppSettings from "@/lib/settings";
import { useMenuIconColors } from "@/lib/useMenuIconColors";
import { MenuView } from "@react-native-menu/menu";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Plus, Tag } from "lucide-react-native";

import {
  useDeleteUnusedTags,
  usePaginatedSearchTags,
} from "@karakeep/shared-react/hooks/tags";
import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { MAX_NUM_TAGS_PER_PAGE } from "@karakeep/shared/types/tags";

interface TagItem {
  id: string;
  name: string;
  numBookmarks: number;
  href: string;
}

type TagSort = "usage" | "name" | "relevance";

function TagsMenu({
  sortBy,
  sortOptions,
  onSortChange,
}: {
  sortBy: TagSort;
  sortOptions: TagSort[];
  onSortChange: (sortBy: TagSort) => void;
}) {
  const { t } = useTranslation();
  const actions = useCommonActions();
  const strings = useCommonStrings();
  const { toast } = useToast();
  const { colors } = useColorScheme();
  const { destructiveMenuIconColor } = useMenuIconColors();
  const api = useTRPC();
  const queryClient = useQueryClient();

  const onError = (e: { message: string }) => {
    toast({
      message: e.message || strings.somethingWentWrong,
      variant: "destructive",
    });
  };
  const { mutate: deleteUnused, isPending: isDeleting } = useDeleteUnusedTags({
    onSuccess: ({ deletedTags }) => {
      toast({
        message: t("tags_tab.deleted_unused", { count: deletedTags }),
        variant: "success",
      });
    },
    onError,
  });
  // Counted on demand, so the number in the confirmation is up to date.
  const { mutate: confirmDeleteUnused, isPending: isCounting } = useMutation({
    mutationFn: () =>
      queryClient.fetchQuery(
        api.tags.list.queryOptions(
          { attachedBy: "none", limit: MAX_NUM_TAGS_PER_PAGE },
          { staleTime: 0, gcTime: 0, networkMode: "always" },
        ),
      ),
    onSuccess: ({ tags, nextCursor }) => {
      if (tags.length === 0) {
        toast({ message: t("tags_tab.no_unused") });
        return;
      }
      Alert.alert(
        t("tags_tab.delete_unused"),
        nextCursor
          ? t("tags_tab.delete_unused_over_limit", { max: tags.length })
          : t("tags_tab.delete_unused_message", { count: tags.length }),
        [
          { text: actions.cancel, style: "cancel" },
          {
            text: actions.delete,
            style: "destructive",
            onPress: () => deleteUnused(),
          },
        ],
      );
    },
    onError,
  });

  const sortLabels: Record<TagSort, string> = {
    usage: t("tags_tab.sort_usage"),
    name: t("tags_tab.sort_name"),
    relevance: t("tags_tab.sort_relevance"),
  };

  return (
    <MenuView
      actions={[
        ...inlineMenuGroup(
          "sort-group",
          sortOptions.map((option) => ({
            id: option,
            title: sortLabels[option],
            state: option === sortBy ? "on" : "off",
          })),
        ),
        ...inlineMenuGroup("danger-group", [
          {
            id: "delete_unused",
            title: t("tags_tab.delete_unused"),
            attributes: {
              destructive: true,
              disabled: isCounting || isDeleting,
            },
            image: Platform.select({ ios: "trash" }),
            imageColor: Platform.select({ ios: destructiveMenuIconColor }),
          },
        ]),
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "delete_unused") {
          // It would cover the messages about how this went.
          Keyboard.dismiss();
          confirmDeleteUnused();
          return;
        }
        const option = sortOptions.find((o) => o === nativeEvent.event);
        if (option) {
          onSortChange(option);
        }
      }}
      shouldOpenOnLongPress={false}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("tags_tab.options")}
        className="h-9 w-9 items-center justify-center"
      >
        <AppIcon icon={Ellipsis} size={21} color={colors.foreground} />
      </View>
    </MenuView>
  );
}

export default function Tags() {
  const { t } = useTranslation();
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { colors } = useColorScheme();

  const openNewTag = () => {
    void Haptics.selectionAsync();
    router.push("/dashboard/tags/new");
  };

  // Debounce search query to avoid too many API calls
  const debouncedSearch = useDebounce(searchQuery, 300);

  // Searching starts with the best matches, whatever order you browse in.
  const { settings, setSettings } = useAppSettings();
  const [searchSort, setSearchSort] = useState<TagSort>("relevance");
  const isSearching = debouncedSearch.length > 0;
  const sortBy = isSearching ? searchSort : settings.tagSortOrder;

  const onSortChange = (sort: TagSort) => {
    if (isSearching || sort === "relevance") {
      setSearchSort(sort);
    } else {
      void setSettings({ ...settings, tagSortOrder: sort });
    }
  };

  const {
    data,
    isPending,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
  } = usePaginatedSearchTags({
    limit: 50,
    sortBy,
    nameContains: debouncedSearch,
  });

  if (!data) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await queryClient.invalidateQueries(api.tags.list.pathFilter());
    } finally {
      setRefreshing(false);
    }
  };

  const tags: TagItem[] = data.tags.map((tag) => ({
    id: tag.id,
    name: tag.name,
    numBookmarks: tag.numBookmarks,
    href: `/dashboard/tags/${tag.id}`,
  }));

  const handleLoadMore = () => {
    if (hasNextPage && !isFetching) {
      void fetchNextPage({ cancelRefetch: false });
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View className="flex-row items-center gap-3 px-1">
              <TagsMenu
                sortBy={sortBy}
                sortOptions={
                  isSearching
                    ? ["relevance", "usage", "name"]
                    : ["usage", "name"]
                }
                onSortChange={onSortChange}
              />
              {Platform.OS === "ios" && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("tags_tab.new_tag")}
                    hitSlop={8}
                    className="h-9 w-9 items-center justify-center active:opacity-60"
                    onPress={openNewTag}
                  >
                    <AppIcon icon={Plus} size={21} color={colors.foreground} />
                  </Pressable>
                  <ProfileAvatarButton />
                </>
              )}
            </View>
          ),
        }}
      />
      <FlatList
        className="h-full"
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <SearchInput
            containerClassName="mb-3"
            placeholder={t("tags_tab.search_placeholder")}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        }
        contentContainerStyle={{
          paddingBottom: Platform.OS === "android" ? 96 : 32,
          paddingHorizontal: 16,
          width: "100%",
          maxWidth: READABLE_CONTENT_MAX_WIDTH,
          alignSelf: "center",
        }}
        renderItem={({ item, index }) => (
          <GroupedListRow
            isFirst={index === 0}
            isLast={index === tags.length - 1}
          >
            <Link asChild key={item.id} href={item.href}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("tags_tab.row_label", {
                  name: item.name,
                  count: item.numBookmarks,
                })}
                className="min-h-11 flex-row items-center gap-3 px-4 py-2.5 active:opacity-70"
              >
                <Text className="flex-1" numberOfLines={1}>
                  {item.name}
                </Text>
                <Text
                  variant="subhead"
                  color="tertiary"
                  className="tabular-nums"
                >
                  {item.numBookmarks}
                </Text>
                <ChevronRight size={18} />
              </Pressable>
            </Link>
          </GroupedListRow>
        )}
        data={tags}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          isFetchingNextPage ? (
            <View className="py-4">
              <Text className="text-center text-muted-foreground">
                {t("tags_tab.loading_more")}
              </Text>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          !isPending ? (
            <EmptyState
              icon={Tag}
              title={
                debouncedSearch
                  ? t("tags_tab.no_matching_title")
                  : t("tags_tab.no_tags_yet_title")
              }
              subtitle={
                debouncedSearch
                  ? t("tags_tab.no_matching_subtitle")
                  : t("tags_tab.no_tags_yet_subtitle")
              }
            />
          ) : undefined
        }
      />
      {Platform.OS === "android" && (
        <FAB>
          <Pressable
            accessibilityLabel={t("tags_tab.new_tag")}
            accessibilityRole="button"
            className="h-full w-full items-center justify-center"
            onPress={openNewTag}
          >
            <Plus size={24} color="white" />
          </Pressable>
        </FAB>
      )}
    </>
  );
}
