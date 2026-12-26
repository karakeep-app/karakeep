import type { ZFeed } from "@karakeep/shared/types/feeds";
import { Alert, Platform, Pressable } from "react-native";
import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useBookmarkListLayoutMenu } from "@/components/bookmarks/BookmarkListHeader";
import UpdatingBookmarkList from "@/components/bookmarks/UpdatingBookmarkList";
import QueryPageState from "@/components/QueryPageState";
import { AppIcon } from "@/components/ui/AppIcon";
import { useToast } from "@/components/ui/Toast";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import { inlineMenuGroup } from "@/lib/menuGroups";
import { useColorScheme } from "@/lib/useColorScheme";
import { useFetchFeed } from "@/lib/useFetchFeed";
import { useMenuIconColors } from "@/lib/useMenuIconColors";
import { MenuView } from "@react-native-menu/menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Rss } from "lucide-react-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

export default function FeedPage() {
  const api = useTRPC();
  const { id } = useLocalSearchParams<{ id: string }>();
  const {
    data: feed,
    error,
    refetch,
  } = useQuery(api.feeds.get.queryOptions({ feedId: id }));

  if (!feed) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }
  return <FeedBookmarks feed={feed} />;
}

function FeedBookmarks({ feed }: { feed: ZFeed }) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const actions = useCommonActions();
  const { colors } = useColorScheme();
  const { menuIconColor, destructiveMenuIconColor } = useMenuIconColors();
  const { layoutActions, handleLayoutAction } = useBookmarkListLayoutMenu();
  const { toast } = useToast();
  const onError = (error: { message: string }) =>
    toast({ message: error.message, variant: "destructive" });

  const { mutate: fetchFeed, isPending: isFetching } = useFetchFeed();
  const fetchNow = () => fetchFeed({ feedId: feed.id }, { onError });
  const { mutate: updateFeed } = useMutation(
    api.feeds.update.mutationOptions({
      onSuccess: (updated) => {
        void queryClient.invalidateQueries(api.feeds.pathFilter());
        toast({
          message: updated.enabled
            ? t("settings.feeds_resumed_toast")
            : t("settings.feeds_paused_toast"),
          showProgress: false,
        });
      },
      onError,
    }),
  );
  const { mutate: deleteFeed } = useMutation(
    api.feeds.delete.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(api.feeds.list.pathFilter());
      },
      onError,
    }),
  );

  const confirmDelete = () => {
    Alert.alert(
      t("lists.delete_named_title", { name: feed.name }),
      t("settings.feeds_delete_message"),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: actions.delete,
          style: "destructive",
          // Passed per call, so it's skipped if this screen was already left.
          onPress: () =>
            deleteFeed({ feedId: feed.id }, { onSuccess: () => router.back() }),
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: feed.name,
          headerRight: () => (
            <MenuView
              actions={[
                ...inlineMenuGroup("manage-group", [
                  {
                    id: "fetch_now",
                    title: isFetching
                      ? t("settings.feeds_fetching")
                      : t("settings.feeds_fetch_now"),
                    attributes: { disabled: isFetching },
                    image: Platform.select({ ios: "arrow.clockwise" }),
                    imageColor: Platform.select({ ios: menuIconColor }),
                  },
                  {
                    id: "edit",
                    title: t("settings.feeds_edit"),
                    image: Platform.select({ ios: "square.and.pencil" }),
                    imageColor: Platform.select({ ios: menuIconColor }),
                  },
                  {
                    id: "toggle_enabled",
                    title: feed.enabled
                      ? t("settings.feeds_pause")
                      : t("settings.feeds_resume"),
                    image: Platform.select({
                      ios: feed.enabled ? "pause.circle" : "play.circle",
                    }),
                    imageColor: Platform.select({ ios: menuIconColor }),
                  },
                ]),
                // The menu library drops a third level of nesting, so these
                // submenus can't sit in an inline group.
                ...layoutActions,
                ...inlineMenuGroup("danger-group", [
                  {
                    id: "delete",
                    title: t("settings.feeds_delete"),
                    attributes: { destructive: true },
                    image: Platform.select({ ios: "trash" }),
                    imageColor: Platform.select({
                      ios: destructiveMenuIconColor,
                    }),
                  },
                ]),
              ]}
              onPressAction={({ nativeEvent }) => {
                if (handleLayoutAction(nativeEvent.event)) {
                  return;
                }

                if (nativeEvent.event === "fetch_now") {
                  fetchNow();
                } else if (nativeEvent.event === "edit") {
                  router.push({
                    pathname: "/dashboard/settings/feed-editor",
                    params: { id: feed.id },
                  });
                } else if (nativeEvent.event === "toggle_enabled") {
                  updateFeed({ feedId: feed.id, enabled: !feed.enabled });
                } else if (nativeEvent.event === "delete") {
                  confirmDelete();
                }
              }}
              shouldOpenOnLongPress={false}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("settings.feeds_actions")}
                className="my-auto"
                hitSlop={8}
                onPress={() => void Haptics.selectionAsync()}
              >
                <AppIcon icon={Ellipsis} size={21} color={colors.foreground} />
              </Pressable>
            </MenuView>
          ),
        }}
      />
      <UpdatingBookmarkList
        query={{ rssFeedId: feed.id }}
        emptyState={{
          icon: Rss,
          title: isFetching
            ? t("settings.feeds_fetching")
            : t("bookmarks.empty_title"),
          subtitle: t("settings.feeds_no_bookmarks"),
          ...(!isFetching && {
            actionLabel: t("settings.feeds_fetch_now"),
            onAction: fetchNow,
          }),
        }}
      />
    </>
  );
}
