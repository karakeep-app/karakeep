import { useCallback, useMemo, useState } from "react";
import { FlatList, Platform, Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Link, router, Stack, useFocusEffect } from "expo-router";
import { AppIcon } from "@/components/ui/AppIcon";
import { PendingListInvitations } from "@/components/lists/pending-list-invitations";
import QueryPageState from "@/components/QueryPageState";
import { ProfileAvatarButton } from "@/components/settings/ProfileAvatarButton";
import ChevronRight from "@/components/ui/ChevronRight";
import { FAB } from "@/components/ui/FAB";
import { GroupedHeader, GroupedListRow } from "@/components/ui/GroupedList";
import { HeaderTextButton } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import {
  getOfflineLibraryScope,
  useOfflineLibrary,
} from "@/lib/offlineLibrary";
import { READABLE_CONTENT_MAX_WIDTH } from "@/lib/responsive";
import useAppSettings from "@/lib/settings";
import { useColorScheme } from "@/lib/useColorScheme";
import { cn } from "@/lib/utils";
import { MenuView } from "@react-native-menu/menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Plus,
  Star,
  Users,
} from "lucide-react-native";

import { useBookmarkLists } from "@karakeep/shared-react/hooks/lists";
import { useSidebarListOrder } from "@karakeep/shared-react/hooks/sidebarListOrder";
import { useTRPC } from "@karakeep/shared-react/trpc";
import type { ZSidebarListOrder } from "@karakeep/shared/types/users";
import { zSidebarListOrderSchema } from "@karakeep/shared/types/users";
import { sortListNodes } from "@karakeep/shared/utils/listOrder";
import { ZBookmarkListTreeNode } from "@karakeep/shared/utils/listUtils";

const FAVOURITE_COLOR = "#ebb434";
const LEVEL_INDENT = 22;
// Where the name starts in a row: 16 padding + 24 icon + 12 gap.
const SEPARATOR_INSET = 52;

interface ListLink {
  id: string;
  logo?: React.ReactNode;
  emoji?: string;
  name: string;
  href?: string;
  level: number;
  numChildren: number;
  collapsed: boolean;
  count?: number;
  isSmart?: boolean;
  position?: { siblings: ZBookmarkListTreeNode[]; index: number };
}

type ListItem =
  | { kind: "header"; id: string; label: string }
  | ({ kind: "row"; isFirst: boolean; isLast: boolean } & ListLink);

function traverseTree(
  nodes: ZBookmarkListTreeNode[],
  links: ListLink[],
  collapsedLists: Record<string, boolean>,
  order: ZSidebarListOrder,
  listStats?: Map<string, number>,
  level = 0,
) {
  const siblings = sortListNodes(nodes, order, listStats);
  siblings.forEach(({ item, children }, index) => {
    const collapsed = !!collapsedLists[item.id];
    links.push({
      id: item.id,
      emoji: item.icon,
      name: item.name,
      href: `/dashboard/lists/${item.id}`,
      level,
      numChildren: children.length,
      collapsed,
      count: listStats ? (listStats.get(item.id) ?? 0) : undefined,
      isSmart: item.type === "smart",
      position: { siblings, index },
    });
    if (!collapsed && children.length) {
      traverseTree(
        children,
        links,
        collapsedLists,
        order,
        listStats,
        level + 1,
      );
    }
  });
}

function toRows(links: ListLink[]): ListItem[] {
  return links.map((link, index) => ({
    kind: "row" as const,
    isFirst: index === 0,
    isLast: index === links.length - 1,
    ...link,
  }));
}

type ListSorting = ReturnType<typeof useSidebarListOrder>;

function ListSortMenu({ sorting }: { sorting: ListSorting }) {
  const { t } = useSharedTranslation();
  const { colors } = useColorScheme();
  const modes = zSidebarListOrderSchema.shape.mode.options;
  return (
    <MenuView
      actions={modes.map((id) => ({
        id,
        title: t(`lists.order.${id}`),
        state: id === sorting.order.mode ? "on" : "off",
        attributes: { disabled: sorting.saving },
      }))}
      onPressAction={({ nativeEvent }) => {
        const mode = modes.find((id) => id === nativeEvent.event);
        if (mode) sorting.select(mode);
      }}
      shouldOpenOnLongPress={false}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("lists.sort")}
        className="h-9 w-9 items-center justify-center"
      >
        <AppIcon icon={ArrowUpDown} size={21} color={colors.foreground} />
      </View>
    </MenuView>
  );
}

function ListRow({
  item,
  onToggle,
  sorting,
}: {
  sorting: ListSorting;
  item: Extract<ListItem, { kind: "row" }>;
  onToggle: (id: string) => void;
}) {
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const hasChildren = item.numChildren > 0;
  const position = sorting.editing ? item.position : undefined;
  const href = position ? undefined : item.href;

  const content = (
    <Pressable
      accessibilityRole="button"
      onPress={!item.href && hasChildren ? () => onToggle(item.id) : undefined}
      accessible={!position}
      className={cn(
        "min-h-11 flex-row items-center gap-3 pr-4 active:opacity-70",
        !position && "py-2.5",
      )}
      style={{ paddingLeft: 16 + item.level * LEVEL_INDENT }}
    >
      <View className="w-6 items-center">
        {item.logo ?? (
          <Text className="text-[19px] leading-6">{item.emoji}</Text>
        )}
      </View>
      <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
        <Text className="shrink" numberOfLines={1}>
          {item.name}
        </Text>
        {item.isSmart && (
          <Text
            variant="caption2"
            className="rounded bg-background px-1 text-muted-foreground dark:bg-muted/25 dark:text-foreground/80"
          >
            {t("lists.type_smart")}
          </Text>
        )}
        {hasChildren && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              item.collapsed
                ? t("lists_tab.show_children", { name: item.name })
                : t("lists_tab.hide_children", { name: item.name })
            }
            hitSlop={12}
            className="pl-0.5"
            onPress={() => {
              void Haptics.selectionAsync();
              onToggle(item.id);
            }}
          >
            {item.collapsed ? (
              <AppIcon icon={ChevronDown} size={13} color={colors.primary} />
            ) : (
              <AppIcon icon={ChevronUp} size={13} color={colors.primary} />
            )}
          </Pressable>
        )}
      </View>
      {!position && item.count !== undefined && (
        <Text variant="subhead" color="tertiary" className="tabular-nums">
          {item.count}
        </Text>
      )}
      {href && <ChevronRight size={18} />}
      {position && position.siblings.length > 1 && (
        <View className="flex-row">
          {([-1, 1] as const).map((offset) => {
            const { siblings, index } = position;
            const disabled = sorting.saving || !siblings[index + offset];
            return (
              <Pressable
                key={offset}
                accessibilityRole="button"
                accessibilityLabel={tShared(
                  offset === -1 ? "lists.move_up" : "lists.move_down",
                  { list: item.name },
                )}
                className="h-11 w-11 items-center justify-center active:opacity-60 disabled:opacity-30"
                disabled={disabled}
                onPress={() => {
                  void Haptics.selectionAsync();
                  sorting.move(siblings, index, offset);
                }}
              >
                <AppIcon
                  icon={offset === -1 ? ChevronUp : ChevronDown}
                  size={17}
                  color={colors.primary}
                />
              </Pressable>
            );
          })}
        </View>
      )}
    </Pressable>
  );

  return (
    <GroupedListRow
      isFirst={item.isFirst}
      isLast={item.isLast}
      separatorInset={SEPARATOR_INSET}
    >
      {href ? (
        <Link asChild href={href}>
          {content}
        </Link>
      ) : (
        content
      )}
    </GroupedListRow>
  );
}

export default function Lists() {
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const [refreshing, setRefreshing] = useState(false);
  const { data: lists, error, refetch } = useBookmarkLists();
  // Open by default, so a list you've just nested is easy to find.
  const [collapsedLists, setCollapsedLists] = useState<Record<string, boolean>>(
    {},
  );
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { data: userSettings, refetch: refetchSettings } = useQuery(
    api.users.settings.queryOptions(),
  );
  const { toast } = useToast();
  const sorting = useSidebarListOrder(userSettings?.sidebarListOrder, () =>
    toast({ message: tShared("settings.save_failed"), variant: "destructive" }),
  );
  const { order } = sorting;
  const { data: listStats, refetch: refetchListStats } = useQuery(
    api.lists.stats.queryOptions(),
  );
  const { data: userStats, refetch: refetchUserStats } = useQuery(
    api.users.stats.queryOptions(),
  );
  const refreshSettings = useCallback(() => {
    // A stale response here would undo optimistic changes from Settings.
    const mutationKey = api.users.updateSettings.mutationKey();
    if (!queryClient.isMutating({ mutationKey })) return refetchSettings();
  }, [api, queryClient, refetchSettings]);
  useFocusEffect(
    useCallback(() => {
      void refreshSettings();
      void refetchListStats();
      void refetchUserStats();
    }, [refreshSettings, refetchListStats, refetchUserStats]),
  );

  const { settings } = useAppSettings();
  const offlineLibrary = useOfflineLibrary(getOfflineLibraryScope(settings));

  const openNewList = () => {
    void Haptics.selectionAsync();
    router.push("/dashboard/lists/new");
  };

  const items = useMemo<ListItem[]>(() => {
    if (!lists) return [];

    const library: ListLink[] = [
      {
        id: "fav",
        logo: <AppIcon icon={Star} filled size={19} color={FAVOURITE_COLOR} />,
        name: t("lists_tab.favourites"),
        href: "/dashboard/favourites",
        level: 0,
        numChildren: 0,
        collapsed: false,
        count: userStats?.numFavorites,
      },
      {
        id: "arch",
        logo: <AppIcon icon={Archive} size={19} color={colors.icon} />,
        name: t("lists_tab.archive"),
        href: "/dashboard/archive",
        level: 0,
        numChildren: 0,
        collapsed: false,
        count: userStats?.numArchived,
      },
      {
        id: "downloads",
        logo: <AppIcon icon={ArrowDownToLine} size={19} color={colors.icon} />,
        name: t("headers.downloads"),
        href: "/dashboard/settings/offline-articles",
        level: 0,
        numChildren: 0,
        collapsed: false,
        count: offlineLibrary.length,
      },
    ];

    const owned: ListLink[] = [];
    const roots = Object.values(lists.root);
    const ownedRoots = roots.filter((list) => list.item.userRole === "owner");
    traverseTree(ownedRoots, owned, collapsedLists, order, listStats?.stats);

    const shared: ListLink[] = [];
    const sharedRoots = roots.filter((list) => list.item.userRole !== "owner");
    if (sharedRoots.length > 0) {
      shared.push({
        id: "shared-section",
        logo: <AppIcon icon={Users} size={19} color={colors.icon} />,
        name: t("lists_tab.shared_with_me"),
        level: 0,
        numChildren: sharedRoots.length,
        collapsed: !!collapsedLists["shared-section"],
      });
      if (!collapsedLists["shared-section"]) {
        traverseTree(
          sharedRoots,
          shared,
          collapsedLists,
          order,
          listStats?.stats,
          1,
        );
      }
    }

    return [
      ...toRows(library),
      ...(shared.length > 0
        ? [
            {
              kind: "header" as const,
              id: "h-shared",
              label: tShared("lists.shared"),
            },
            ...toRows(shared),
          ]
        : []),
      {
        kind: "header" as const,
        id: "h-owned",
        label: t("lists_tab.my_lists"),
      },
      ...toRows(owned),
    ];
  }, [
    lists,
    listStats,
    userStats,
    collapsedLists,
    order,
    colors.icon,
    offlineLibrary.length,
    t,
    tShared,
  ]);

  if (!lists) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries(api.lists.list.pathFilter()),
        queryClient.invalidateQueries(api.lists.stats.pathFilter()),
        queryClient.invalidateQueries(api.users.stats.pathFilter()),
        refreshSettings(),
        queryClient.invalidateQueries(
          api.lists.getPendingInvitations.pathFilter(),
        ),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => {
            if (sorting.editing) {
              return (
                <View className="flex-row items-center gap-1">
                  <HeaderTextButton
                    label={tShared("actions.cancel")}
                    disabled={sorting.saving}
                    onPress={sorting.cancel}
                  />
                  <HeaderTextButton
                    label={tShared("lists.done")}
                    emphasized
                    disabled={sorting.saving}
                    onPress={sorting.done}
                  />
                </View>
              );
            }
            if (Platform.OS !== "ios" && !sorting.supported) return null;
            return (
              <View className="flex-row items-center gap-1 px-1">
                {sorting.supported && <ListSortMenu sorting={sorting} />}
                {Platform.OS === "ios" && (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("lists_tab.new_list")}
                      hitSlop={8}
                      className="mr-2 h-9 w-9 items-center justify-center active:opacity-60"
                      onPress={openNewList}
                    >
                      <AppIcon
                        icon={Plus}
                        size={21}
                        color={colors.foreground}
                      />
                    </Pressable>
                    <ProfileAvatarButton />
                  </>
                )}
              </View>
            );
          },
        }}
      />
      <FlatList
        ListHeaderComponent={PendingListInvitations}
        className="h-full"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingBottom: Platform.OS === "android" ? 96 : 32,
          paddingHorizontal: 16,
          width: "100%",
          maxWidth: READABLE_CONTENT_MAX_WIDTH,
          alignSelf: "center",
        }}
        renderItem={({ item }) =>
          item.kind === "header" ? (
            <View className="pb-1.5 pt-6">
              <GroupedHeader label={item.label} />
            </View>
          ) : (
            <ListRow
              item={item}
              sorting={sorting}
              onToggle={(id) =>
                setCollapsedLists((prev) => ({ ...prev, [id]: !prev[id] }))
              }
            />
          )
        }
        data={items}
        keyExtractor={(item) => item.id}
        refreshing={refreshing}
        onRefresh={onRefresh}
      />
      {Platform.OS === "android" && !sorting.editing && (
        <FAB>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("lists_tab.new_list")}
            className="h-full w-full items-center justify-center"
            onPress={openNewList}
          >
            <Plus size={24} color="white" />
          </Pressable>
        </FAB>
      )}
    </>
  );
}
