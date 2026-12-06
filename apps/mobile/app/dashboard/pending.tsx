import { ActivityIndicator, Alert, Pressable, View } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import EmptyState from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { getDateFnsLocale } from "@/lib/i18n";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import { getOfflineLibraryScope } from "@/lib/offlineLibrary";
import type { PendingBookmark } from "@/lib/pendingBookmarks";
import {
  pendingBookmarkKey,
  removePendingBookmark,
  usePendingBookmarks,
  useSendingBookmarkKey,
} from "@/lib/pendingBookmarks";
import useAppSettings from "@/lib/settings";
import { useColorScheme } from "@/lib/useColorScheme";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { FlashList } from "@shopify/flash-list";
import { formatDistanceToNow } from "date-fns";
import { CloudCheck, Link, NotepadText, Trash2 } from "lucide-react-native";

function describe(item: PendingBookmark) {
  return item.type === "link" ? item.url : item.text;
}

/** Links and notes saved on this device, waiting for the server. */
export default function PendingBookmarks() {
  const headerHeight = useHeaderHeight();
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const actions = useCommonActions();
  const { colors } = useColorScheme();
  const status = useConnectionStatus();
  const scope = getOfflineLibraryScope(settings);
  const items = usePendingBookmarks(scope);
  const sendingKey = useSendingBookmarkKey();

  const confirmRemove = (item: PendingBookmark) => {
    Alert.alert(
      t("pending_bookmarks.remove_title"),
      t("pending_bookmarks.remove_message"),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: actions.remove,
          style: "destructive",
          // If sending started while this was open, the row now says so.
          onPress: () => removePendingBookmark(scope, item),
        },
      ],
    );
  };

  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingBottom: 40 + headerHeight,
        paddingHorizontal: 16,
        paddingTop: 12,
      }}
      data={items}
      keyExtractor={pendingBookmarkKey}
      ItemSeparatorComponent={() => <View className="h-2" />}
      ListHeaderComponent={
        items.length > 0 ? (
          <Text variant="footnote" color="tertiary" className="mb-3 px-1">
            {status === "online"
              ? t("pending_bookmarks.list_subtitle_online")
              : t("pending_bookmarks.list_subtitle")}
          </Text>
        ) : null
      }
      ListEmptyComponent={
        <EmptyState
          icon={CloudCheck}
          title={t("pending_bookmarks.empty_title")}
          subtitle={t("pending_bookmarks.empty_subtitle")}
        />
      }
      extraData={sendingKey}
      renderItem={({ item }) => {
        const Icon = item.type === "link" ? Link : NotepadText;
        const sending = pendingBookmarkKey(item) === sendingKey;
        return (
          <View
            className="flex-row items-center gap-3 rounded-xl bg-card px-4 py-3"
            style={{ borderCurve: "continuous" }}
          >
            <Icon size={18} color={colors.grey} />
            <View className="min-w-0 flex-1">
              <Text numberOfLines={item.type === "link" ? 2 : 3}>
                {describe(item)}
              </Text>
              <Text className="mt-1 text-xs text-muted-foreground">
                {[
                  item.type === "link"
                    ? t("pending_bookmarks.kind_link")
                    : t("pending_bookmarks.kind_note"),
                  sending
                    ? t("pending_bookmarks.sending")
                    : t("pending_bookmarks.saved_ago", {
                        time: formatDistanceToNow(item.savedAt, {
                          addSuffix: true,
                          locale: getDateFnsLocale(),
                        }),
                      }),
                ].join(" · ")}
              </Text>
            </View>
            {sending ? (
              <ActivityIndicator style={{ padding: 8 }} color={colors.grey} />
            ) : (
              <Pressable
                accessibilityLabel={t("pending_bookmarks.remove_label", {
                  title: describe(item),
                })}
                accessibilityRole="button"
                className="p-2"
                hitSlop={8}
                onPress={() => confirmRemove(item)}
              >
                <Trash2 size={18} color={colors.destructive} />
              </Pressable>
            )}
          </View>
        );
      }}
    />
  );
}
