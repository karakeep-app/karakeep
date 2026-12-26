import { Platform, View } from "react-native";
import { MenuAction, MenuView } from "@react-native-menu/menu";
import { AppIcon } from "@/components/ui/AppIcon";
import { useRoute } from "expo-router";
import { SlidersHorizontal } from "lucide-react-native";

import { startSelecting, useIsSelecting } from "@/lib/bulkSelection";
import { useCommonActions, useTranslation } from "@/lib/i18n/hooks";
import useAppSettings from "@/lib/settings";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMenuIconColors } from "@/lib/useMenuIconColors";

function useBookmarkListLayoutMenu(
  archivedToggle?: {
    showArchived: boolean;
    toggleShowArchived: () => void;
  },
  { canSelect = true }: { canSelect?: boolean } = {},
): {
  layoutActions: MenuAction[];
  handleLayoutAction: (event: string) => boolean;
  menuIconColor: string;
} {
  const { settings, setSettings } = useAppSettings();
  const { t } = useTranslation();
  const { menuIconColor } = useMenuIconColors();
  const actions = useCommonActions();
  const { key: screen } = useRoute();
  const isSelecting = useIsSelecting();

  const layoutModeActions: MenuAction[] = [
    {
      id: "card",
      title: t("bookmarks.layout_expanded"),
      state: settings.bookmarkLayout === "card" ? "on" : "off",
      image: Platform.select({ ios: "rectangle.grid.1x2" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
    {
      id: "list",
      title: t("bookmarks.layout_compact"),
      state: settings.bookmarkLayout === "list" ? "on" : "off",
      image: Platform.select({ ios: "list.bullet" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
  ];
  const showNotesAction: MenuAction = {
    id: "show_notes",
    title: t("bookmarks.show_notes"),
    state: settings.showNotes ? "on" : "off",
    image: Platform.select({ ios: "note.text" }),
    imageColor: Platform.select({ ios: menuIconColor }),
  };

  const layoutActions: MenuAction[] = [
    {
      id: "select",
      title: actions.select,
      attributes: { hidden: !canSelect || isSelecting },
      image: Platform.select({ ios: "checkmark.circle" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
    {
      id: "layout",
      title: t("bookmarks.layout_menu"),
      image: Platform.select({ ios: "rectangle.grid.1x2" }),
      imageColor: Platform.select({ ios: menuIconColor }),
      subactions: layoutModeActions,
    },
    showNotesAction,
    ...(archivedToggle
      ? [
          {
            id: "show_archived",
            title: t("bookmarks.show_archived"),
            state: archivedToggle.showArchived
              ? ("on" as const)
              : ("off" as const),
            image: Platform.select({ ios: "archivebox" }),
            imageColor: Platform.select({ ios: menuIconColor }),
          },
        ]
      : []),
    {
      id: "sort",
      title: t("bookmarks.sort_menu"),
      image: Platform.select({ ios: "arrow.up.arrow.down" }),
      imageColor: Platform.select({ ios: menuIconColor }),
      subactions: [
        {
          id: "sort_desc",
          title: t("bookmarks.sort_newest"),
          state: settings.bookmarkSortOrder === "desc" ? "on" : "off",
          image: Platform.select({ ios: "arrow.down" }),
          imageColor: Platform.select({ ios: menuIconColor }),
        },
        {
          id: "sort_asc",
          title: t("bookmarks.sort_oldest"),
          state: settings.bookmarkSortOrder === "asc" ? "on" : "off",
          image: Platform.select({ ios: "arrow.up" }),
          imageColor: Platform.select({ ios: menuIconColor }),
        },
      ],
    },
  ];

  const handleLayoutAction = (event: string) => {
    if (event === "select") {
      startSelecting(screen);
      return true;
    }

    if (event === "card" || event === "list") {
      setSettings({
        ...settings,
        bookmarkLayout: event,
      });
      return true;
    }

    if (event === "show_notes") {
      setSettings({
        ...settings,
        showNotes: !settings.showNotes,
      });
      return true;
    }

    if (event === "show_archived") {
      archivedToggle?.toggleShowArchived();
      return true;
    }

    if (event === "sort_desc" || event === "sort_asc") {
      setSettings({
        ...settings,
        bookmarkSortOrder: event === "sort_desc" ? "desc" : "asc",
      });
      return true;
    }

    return false;
  };

  return { layoutActions, handleLayoutAction, menuIconColor };
}

export default function BookmarkListHeader() {
  const { layoutActions, handleLayoutAction } = useBookmarkListLayoutMenu();
  const { colors } = useColorScheme();
  const { t } = useTranslation();

  return (
    <MenuView
      onPressAction={({ nativeEvent }) => {
        handleLayoutAction(nativeEvent.event);
      }}
      actions={layoutActions}
      shouldOpenOnLongPress={false}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t("bookmarks.view_options")}
        className="h-9 w-9 items-center justify-center"
      >
        <AppIcon icon={SlidersHorizontal} size={19} color={colors.foreground} />
      </View>
    </MenuView>
  );
}

export { useBookmarkListLayoutMenu };
