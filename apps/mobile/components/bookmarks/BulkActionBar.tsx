import type { LucideIcon } from "lucide-react-native";
import { useCallback } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "expo-blur";
import { GlassView } from "expo-glass-effect";
import * as Haptics from "expo-haptics";
import { router, useFocusEffect, useRoute, useSegments } from "expo-router";
import { AppIcon } from "@/components/ui/AppIcon";
import { Text } from "@/components/ui/Text";
import {
  canRemoveFromList,
  setSelected,
  stopSelecting,
  useBulkAction,
  useBulkSelection,
} from "@/lib/bulkSelection";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import { shouldUseGlassPill } from "@/lib/ios";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMenuIconColors } from "@/lib/useMenuIconColors";
import { MenuView } from "@react-native-menu/menu";
import {
  Archive,
  ArchiveRestore,
  Ellipsis,
  List as ListIcon,
  Star,
  Tag,
  X,
} from "lucide-react-native";

import { useBookmarkListContext } from "@karakeep/shared-react/hooks/bookmark-list-context";
import {
  useDeleteBookmark,
  useRecrawlBookmark,
  useUpdateBookmark,
} from "@karakeep/shared-react/hooks/bookmarks";
import { useRemoveBookmarkFromList } from "@karakeep/shared-react/hooks/lists";
import { useWhoAmI } from "@karakeep/shared-react/hooks/users";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

function BarItem({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  disabled: boolean;
  onPress?: () => void;
}) {
  const { colors } = useColorScheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress?.();
      }}
      className={`items-center gap-0.5 py-1.5 ${disabled ? "opacity-40" : "active:opacity-60"}`}
    >
      <AppIcon icon={icon} size={22} color={colors.foreground} />
      <Text className="text-[11px] leading-[14px]" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function BarSurface({ children }: { children: React.ReactNode }) {
  if (shouldUseGlassPill) {
    return (
      <GlassView glassEffectStyle="regular" style={styles.surface}>
        {children}
      </GlassView>
    );
  }
  if (Platform.OS === "ios") {
    return (
      <BlurView tint="systemMaterial" intensity={80} style={styles.surface}>
        {children}
      </BlurView>
    );
  }
  return (
    <View
      className="border border-border bg-card"
      style={[styles.surface, { elevation: 6 }]}
    >
      {children}
    </View>
  );
}

/** Floats over a bookmark list while selecting, with everything to act on it. */
export default function BulkActionBar({
  bookmarks,
}: {
  /** What's loaded in the list. */
  bookmarks: ZBookmark[];
}) {
  const insets = useSafeAreaInsets();
  // Android's tab screens already end above the tab bar.
  const isAboveTabBar =
    useSegments().some((segment) => segment === "(tabs)") &&
    Platform.OS === "android";
  const { colors } = useColorScheme();
  const { menuIconColor, destructiveMenuIconColor } = useMenuIconColors();
  const { t } = useTranslation();
  const actions = useCommonActions();
  const { key: screen } = useRoute();
  const list = useBookmarkListContext();
  const { data: currentUser } = useWhoAmI();
  const { run: runAction, isRunning } = useBulkAction();
  const { mutateAsync: updateBookmark } = useUpdateBookmark();
  const { mutateAsync: deleteBookmark } = useDeleteBookmark();
  const { mutateAsync: recrawlBookmark } = useRecrawlBookmark();
  const { mutateAsync: removeFromList } = useRemoveBookmarkFromList();

  // Android's back leaves the selection before it leaves the screen.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          stopSelecting(screen);
          return true;
        },
      );
      return () => subscription.remove();
    }, [screen]),
  );

  const selectedIds = new Set(
    useBulkSelection((state) => state.bookmarks).map((b) => b.id),
  );
  // Read from the list, as a refresh can change or drop what was selected.
  const selected = bookmarks.filter((b) => selectedIds.has(b.id));
  const count = selected.length;

  const isRemovable = canRemoveFromList(list);
  const isOwn = (bookmark: ZBookmark) => bookmark.userId === currentUser?.id;
  const selectable = isRemovable ? bookmarks : bookmarks.filter(isOwn);
  const allSelected = count > 0 && count === selectable.length;

  // Shared lists hold other people's bookmarks, which can only be taken out.
  const canEdit = count > 0 && !isRunning && selected.every(isOwn);
  const links = selected.filter((b) => b.content.type === BookmarkTypes.LINK);
  const allFavourited = count > 0 && selected.every((b) => b.favourited);
  const allArchived = count > 0 && selected.every((b) => b.archived);

  // Hiding archived bookmarks can leave some selected out of sight. Drop them, or
  // they'd keep the bar open with nothing to show for it.
  const run: typeof runAction = (...args) => {
    setSelected(selected);
    return runAction(...args);
  };

  const update = (change: { favourited: boolean } | { archived: boolean }) =>
    run(
      selected,
      (b) => updateBookmark({ bookmarkId: b.id, ...change }),
      t("bulk.updated", { count }),
    );

  const openSheet = (
    href: "/dashboard/bulk/manage_tags" | "/dashboard/bulk/add_to_lists",
  ) => {
    setSelected(selected);
    router.push(href);
  };

  const confirm = (
    title: string,
    message: string | undefined,
    label: string,
    onConfirm: () => void,
  ) =>
    Alert.alert(title, message, [
      { text: actions.cancel, style: "cancel" },
      { text: label, style: "destructive", onPress: onConfirm },
    ]);

  const handleMenuAction = (event: string) => {
    if (event === "recrawl") {
      void run(
        links,
        (b) => recrawlBookmark({ bookmarkId: b.id }),
        t("bulk.recrawl_queued", { count: links.length }),
      );
    } else if (event === "remove-from-list" && list) {
      confirm(
        t("bulk.remove_from_list_title", { count }),
        undefined,
        actions.remove,
        () =>
          void run(
            selected,
            (b) => removeFromList({ bookmarkId: b.id, listId: list.id }),
            t("bulk.removed_from_list", { count }),
          ),
      );
    } else if (event === "delete") {
      confirm(
        t("bulk.delete_title", { count }),
        t("bulk.delete_message"),
        t("bookmark_actions.delete"),
        () =>
          void run(
            selected,
            (b) => deleteBookmark({ bookmarkId: b.id }),
            t("bulk.deleted", { count }),
          ),
      );
    }
  };

  const isMenuDisabled = count === 0 || isRunning;

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-4 right-4 items-center"
      style={{ bottom: (isAboveTabBar ? 0 : insets.bottom) + 8 }}
    >
      <BarSurface>
        <View className="flex-row items-center gap-2 pl-1 pr-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actions.close}
            hitSlop={8}
            onPress={() => stopSelecting(screen)}
            className="h-9 w-9 items-center justify-center active:opacity-60"
          >
            <AppIcon icon={X} size={18} color={colors.foreground} />
          </Pressable>
          <Text
            variant="subhead"
            className="font-semibold"
            accessibilityLiveRegion="polite"
          >
            {t("bulk.selected", { count })}
          </Text>
          {isRunning && <ActivityIndicator size="small" />}
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setSelected(allSelected ? [] : selectable)}
            className="ml-auto active:opacity-60"
          >
            <Text variant="subhead">
              {allSelected ? actions.unselectAll : actions.selectAll}
            </Text>
          </Pressable>
        </View>
        {!selected.every(isOwn) && (
          <Text variant="caption1" color="tertiary" className="px-3">
            {t("bulk.not_yours")}
          </Text>
        )}
        <View className="flex-row">
          <View className="flex-1">
            <BarItem
              icon={Star}
              label={
                allFavourited
                  ? t("bookmark_actions.unfavourite")
                  : t("bookmark_actions.favourite")
              }
              disabled={!canEdit}
              onPress={() => void update({ favourited: !allFavourited })}
            />
          </View>
          <View className="flex-1">
            <BarItem
              icon={allArchived ? ArchiveRestore : Archive}
              label={
                allArchived
                  ? t("bookmark_actions.unarchive_short")
                  : t("bookmark_actions.archive")
              }
              disabled={!canEdit}
              onPress={() => void update({ archived: !allArchived })}
            />
          </View>
          <View className="flex-1">
            <BarItem
              icon={Tag}
              label={t("bookmark_actions.tags")}
              disabled={!canEdit}
              onPress={() => openSheet("/dashboard/bulk/manage_tags")}
            />
          </View>
          <View className="flex-1">
            <BarItem
              icon={ListIcon}
              label={t("bookmark_actions.lists")}
              disabled={!canEdit}
              onPress={() => openSheet("/dashboard/bulk/add_to_lists")}
            />
          </View>
          <View
            className="flex-1"
            pointerEvents={isMenuDisabled ? "none" : "auto"}
          >
            <MenuView
              onPressAction={({ nativeEvent }) =>
                handleMenuAction(nativeEvent.event)
              }
              actions={[
                {
                  id: "remove-from-list",
                  title: t("bookmark_actions.remove_from_list"),
                  attributes: { hidden: !isRemovable },
                  image: Platform.select({ ios: "text.badge.minus" }),
                  imageColor: Platform.select({ ios: menuIconColor }),
                },
                {
                  id: "recrawl",
                  title: t("bookmark_actions.recrawl"),
                  attributes: { hidden: !canEdit || links.length === 0 },
                  image: Platform.select({ ios: "arrow.clockwise" }),
                  imageColor: Platform.select({ ios: menuIconColor }),
                },
                {
                  id: "delete",
                  title: t("bookmark_actions.delete"),
                  attributes: { destructive: true, hidden: !canEdit },
                  image: Platform.select({ ios: "trash" }),
                  imageColor: Platform.select({
                    ios: destructiveMenuIconColor,
                  }),
                },
              ]}
              shouldOpenOnLongPress={false}
            >
              <BarItem
                icon={Ellipsis}
                label={actions.more}
                disabled={isMenuDisabled}
              />
            </MenuView>
          </View>
        </View>
      </BarSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    width: "100%",
    maxWidth: 480,
    borderRadius: 24,
    borderCurve: "continuous",
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 2,
  },
});
