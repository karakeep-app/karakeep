import { useState } from "react";
import { Platform, View } from "react-native";
import * as Haptics from "expo-haptics";
import * as Clipboard from "expo-clipboard";
import { router, Stack } from "expo-router";
import { AppIcon } from "@/components/ui/AppIcon";
import BookmarkListHeader from "@/components/bookmarks/BookmarkListHeader";
import UpdatingBookmarkList from "@/components/bookmarks/UpdatingBookmarkList";
import { ConnectionBanner } from "@/components/ConnectionBanner";
import { ShareSheetTip } from "@/components/ShareSheetTip";
import InlineSearch from "@/components/search/InlineSearch";
import { ProfileAvatarButton } from "@/components/settings/ProfileAvatarButton";
import AndroidSearchBar from "@/components/ui/AndroidSearchBar";
import { FAB } from "@/components/ui/FAB";
import { showOrganizeToast, showUndoToast } from "@/components/ui/Toast";

import {
  isKnownUnreachable,
  isUnreachableError,
  queuePendingBookmark,
} from "@/lib/pendingBookmarks";
import { pickFile, pickPhoto } from "@/lib/pickUpload";
import { useIsSelecting } from "@/lib/bulkSelection";
import useAppSettings from "@/lib/settings";
import { useOnboarding } from "@/lib/useOnboarding";
import { useUploadAsset } from "@/lib/upload";
import type { UploadFile } from "@/lib/upload";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useBookmarkLimitError } from "@/lib/bookmarkLimit";
import {
  useCommonStrings,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMenuIconColors } from "@/lib/useMenuIconColors";
import { MenuView } from "@react-native-menu/menu";
import { Plus } from "lucide-react-native";
import { toast as sonnerToast } from "sonner-native";
import {
  useCreateBookmark,
  useDeleteBookmark,
} from "@karakeep/shared-react/hooks/bookmarks";
import { SUPPORTED_BOOKMARK_ASSET_TYPES } from "@karakeep/shared/assetdb";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { addMissingScheme } from "@karakeep/shared/utils/url";

function useNewBookmarkActions(openNewBookmarkModal: () => void) {
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { somethingWentWrong } = useCommonStrings();
  const { menuIconColor } = useMenuIconColors();
  const createBookmark = useCreateBookmark();
  const connectionStatus = useConnectionStatus();
  const { mutate: deleteBookmark } = useDeleteBookmark();

  const { uploadAssetAsync } = useUploadAsset(settings);
  const getBookmarkLimitError = useBookmarkLimitError();

  const showSaveError = async (
    e: unknown,
    fallbackMessage: string,
    toastId?: string | number,
  ) => {
    const limit = await getBookmarkLimitError(e);
    sonnerToast.error(
      limit?.message ?? (e instanceof Error ? e.message : fallbackMessage),
      {
        ...(toastId === undefined ? {} : { id: toastId }),
        ...(limit?.canUpgrade
          ? {
              duration: 10_000,
              action: {
                label: tShared("bookmark_limit.upgrade"),
                onClick: () => router.push("/dashboard/settings/subscription"),
              },
            }
          : {}),
      },
    );
  };

  const saveFile = async (
    pick: () => Promise<UploadFile | undefined>,
    labels: { uploading: string; saved: string },
  ) => {
    let toastId: string | number | undefined;
    try {
      const file = await pick();
      if (!file) return;
      toastId = sonnerToast.loading(labels.uploading);
      const bookmark = await uploadAssetAsync(file);
      sonnerToast.dismiss(toastId);
      showOrganizeToast(labels.saved, bookmark.id);
    } catch (e) {
      await showSaveError(e, somethingWentWrong, toastId);
    }
  };

  const onPressAction = async ({
    nativeEvent,
  }: {
    nativeEvent: { event: string };
  }) => {
    Haptics.selectionAsync();
    if (nativeEvent.event === "new") {
      openNewBookmarkModal();
    } else if (nativeEvent.event === "other_apps") {
      router.push("/dashboard/settings/share-sheet");
    } else if (nativeEvent.event === "library") {
      await saveFile(() => pickPhoto(settings.imageQuality), {
        uploading: t("home.uploading_photo"),
        saved: t("home.photo_saved"),
      });
    } else if (nativeEvent.event === "files") {
      await saveFile(() => pickFile(SUPPORTED_BOOKMARK_ASSET_TYPES), {
        uploading: t("home.uploading_file"),
        saved: t("home.file_saved"),
      });
    } else if (nativeEvent.event === "clipboard") {
      if (createBookmark.isPending) return;

      const toastId = sonnerToast.loading(t("home.reading_clipboard_status"));
      let url: string | undefined;
      let contents = "";
      const queue = () => {
        queuePendingBookmark(
          settings,
          url ? { type: "link", url } : { type: "text", text: contents },
        );
        sonnerToast(t("pending_bookmarks.queued_toast"), { id: toastId });
      };
      try {
        contents = (await Clipboard.getStringAsync()).trim();
        if (!contents) {
          sonnerToast.error(t("home.clipboard_empty"), { id: toastId });
          return;
        }

        try {
          const parsed = new URL(addMissingScheme(contents));
          if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            url = parsed.toString();
            sonnerToast.loading(t("home.saving_link"), { id: toastId });
          }
        } catch {
          // not a valid URL — treat as text
          sonnerToast.loading(t("home.saving_note"), { id: toastId });
        }

        if (isKnownUnreachable(connectionStatus)) {
          queue();
          return;
        }

        const resp = await (url
          ? createBookmark.mutateAsync({
              type: BookmarkTypes.LINK,
              url,
              source: "mobile",
            })
          : createBookmark.mutateAsync({
              type: BookmarkTypes.TEXT,
              text: contents,
              source: "mobile",
            }));
        sonnerToast.dismiss(toastId);
        if (resp.alreadyExists) {
          showOrganizeToast(t("bookmarks.already_saved"), resp.id);
        } else {
          // Nothing was on screen before this saved, so name it and allow undo.
          showUndoToast(
            t("home.saved_named", { text: contents.slice(0, 40) }),
            () => deleteBookmark({ bookmarkId: resp.id }),
          );
        }
      } catch (e) {
        // Only set once the clipboard was read, so it was the save that failed.
        if (contents && isUnreachableError(e)) {
          queue();
          return;
        }
        await showSaveError(e, t("home.failed_save_clipboard"), toastId);
      }
    }
  };

  const actions = [
    {
      id: "clipboard",
      title: t("home.menu_save_from_clipboard"),
      image: Platform.select({ ios: "clipboard" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
    {
      id: "new",
      title: t("home.menu_new_link_or_note"),
      image: Platform.select({ ios: "square.and.pencil" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
    {
      id: "library",
      title: t("home.menu_add_from_photos"),
      image: Platform.select({ ios: "photo" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
    {
      id: "files",
      title: t("home.menu_add_from_files"),
      image: Platform.select({ ios: "folder" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
    {
      id: "other_apps",
      title: t("home.menu_save_from_other_apps"),
      image: Platform.select({ ios: "square.and.arrow.up" }),
      imageColor: Platform.select({ ios: menuIconColor }),
    },
  ];

  return { onPressAction, actions };
}

export default function Home() {
  const { t } = useTranslation();
  const { colors } = useColorScheme();
  const [searchActive, setSearchActive] = useState(false);
  const isSelecting = useIsSelecting();
  useOnboarding();
  const { onPressAction, actions } = useNewBookmarkActions(() =>
    router.push("/dashboard/bookmarks/new"),
  );

  if (Platform.OS === "android" && searchActive) {
    return <InlineSearch onClose={() => setSearchActive(false)} />;
  }

  return (
    <>
      {Platform.OS === "android" && (
        <AndroidSearchBar
          label={t("search.search_bookmarks")}
          onPress={() => setSearchActive(true)}
          rightElement={<ProfileAvatarButton />}
          trailingElement={<BookmarkListHeader />}
        />
      )}
      <UpdatingBookmarkList
        header={
          <>
            <ConnectionBanner />
            <ShareSheetTip />
          </>
        }
        errorFooter={<ConnectionBanner pendingOnly />}
        query={{ archived: false }}
        scrollToTopOnSave
        emptyState={{
          title: t("home.empty_title"),
          subtitle: t("home.empty_subtitle"),
          actionLabel: t("home.empty_action"),
          onAction: () => router.push("/dashboard/bookmarks/new"),
        }}
      />
      {Platform.OS === "ios" ? (
        <Stack.Screen
          options={{
            headerRight: () => (
              <View className="flex-row items-center gap-3 px-1">
                <MenuView
                  onPressAction={onPressAction}
                  actions={actions}
                  shouldOpenOnLongPress={false}
                >
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={t("home.add_bookmark_label")}
                    className="h-9 w-9 items-center justify-center"
                  >
                    <AppIcon icon={Plus} size={21} color={colors.foreground} />
                  </View>
                </MenuView>
                <ProfileAvatarButton />
              </View>
            ),
          }}
        />
      ) : isSelecting ? null : (
        <FAB>
          <MenuView
            onPressAction={onPressAction}
            actions={actions}
            shouldOpenOnLongPress={false}
          >
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={t("home.add_bookmark_label")}
              className="h-full w-full items-center justify-center"
            >
              <Plus size={26} color="white" />
            </View>
          </MenuView>
        </FAB>
      )}
    </>
  );
}
