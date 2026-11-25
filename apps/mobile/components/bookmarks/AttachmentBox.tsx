import { Fragment, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  View,
} from "react-native";
import { MenuView } from "@react-native-menu/menu";
import type { MenuAction } from "@react-native-menu/menu";
import type { LucideIcon } from "lucide-react-native";
import {
  Archive,
  Camera,
  Download,
  Ellipsis,
  FileCode,
  FileText,
  Headphones,
  Image,
  ImagePlus,
  Paperclip,
  SquareUser,
  Upload,
  Video,
} from "lucide-react-native";

import {
  useAttachBookmarkAsset,
  useDetachBookmarkAsset,
  useReplaceBookmarkAsset,
} from "@karakeep/shared-react/hooks/assets";
import {
  ASSET_TYPES,
  SUPPORTED_UPLOAD_ASSET_TYPES,
} from "@karakeep/shared/assetdb";
import type { ZAssetType, ZBookmark } from "@karakeep/shared/types/bookmarks";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import {
  humanFriendlyNameForAssertType,
  isAllowedToAttachAsset,
  isAllowedToDetachAsset,
} from "@karakeep/shared/utils/assetUtils";

import { AppIcon } from "@/components/ui/AppIcon";
import { GroupedSection, RowSeparator } from "@/components/ui/GroupedList";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { downloadAttachment } from "@/lib/downloadAttachment";
import { pickFile, pickPhoto } from "@/lib/pickUpload";
import useAppSettings from "@/lib/settings";
import { uploadAssetFile } from "@/lib/upload";
import type { UploadFile } from "@/lib/upload";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMenuIconColors } from "@/lib/useMenuIconColors";

const ASSET_ICONS: Record<ZAssetType, typeof Paperclip> = {
  screenshot: Camera,
  pdf: FileText,
  assetScreenshot: Camera,
  fullPageArchive: Archive,
  precrawledArchive: Archive,
  bannerImage: Image,
  video: Video,
  bookmarkAsset: Paperclip,
  linkHtmlContent: FileCode,
  ttsAudio: Headphones,
  userUploaded: Upload,
  avatar: SquareUser,
  unknown: Paperclip,
};

/** What an attachment can be replaced with. Everything else is an image. */
const REPLACEMENT_FILE_TYPES: Partial<Record<ZAssetType, Set<string>>> = {
  pdf: new Set([ASSET_TYPES.APPLICATION_PDF]),
  precrawledArchive: new Set([ASSET_TYPES.TEXT_HTML]),
  video: new Set([ASSET_TYPES.VIDEO_MP4]),
};

function canReplace(assetType: ZAssetType) {
  return isAllowedToAttachAsset(assetType) && assetType !== "userUploaded";
}

function AddRow({
  icon,
  label,
  isPending,
}: {
  icon: LucideIcon;
  label: string;
  isPending: boolean;
}) {
  const { colors } = useColorScheme();
  return (
    <View className="min-h-12 flex-row items-center gap-3 px-4 py-3">
      <AppIcon icon={icon} size={20} color={colors.primary} />
      <Text className="flex-1 text-primary">{label}</Text>
      {isPending && <ActivityIndicator size="small" color={colors.primary} />}
    </View>
  );
}

export default function AttachmentBox({
  bookmark,
  readOnly,
}: {
  bookmark: ZBookmark;
  readOnly: boolean;
}) {
  const { settings } = useAppSettings();
  const { colors } = useColorScheme();
  const { menuIconColor, destructiveMenuIconColor } = useMenuIconColors();
  const { toast } = useToast();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const actions = useCommonActions();
  const { mutateAsync: attachAsset } = useAttachBookmarkAsset();
  const { mutateAsync: replaceAsset } = useReplaceBookmarkAsset();
  const { mutateAsync: detachAsset } = useDetachBookmarkAsset();
  // The row being worked on: an attachment's id, or one of the add rows.
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const isBusy = useRef(false);
  // Narration chunks belong to the player, not the attachment list.
  const assets = bookmark.assets
    .filter((a) => a.assetType !== "ttsAudio")
    .sort((a, b) => a.assetType.localeCompare(b.assetType));
  const hasMenus =
    !readOnly &&
    assets.some(
      ({ assetType }) =>
        canReplace(assetType) || isAllowedToDetachAsset(assetType),
    );

  const run = async (row: string, action: () => Promise<void>) => {
    if (isBusy.current) return;
    isBusy.current = true;
    setBusyRow(row);
    try {
      await action();
    } catch (error) {
      toast({
        message:
          error instanceof Error
            ? error.message
            : t("attachments.download_failed"),
        variant: "destructive",
        showProgress: false,
      });
    } finally {
      isBusy.current = false;
      setBusyRow(null);
    }
  };

  const upload = (
    row: string,
    pick: () => Promise<UploadFile | undefined>,
    save: (assetId: string) => Promise<unknown>,
    savedMessage: string,
  ) =>
    run(row, async () => {
      const file = await pick();
      if (!file) return;
      const { assetId } = await uploadAssetFile(settings, file);
      await save(assetId);
      toast({ message: savedMessage, showProgress: false });
    });

  const add = (
    assetType: "bannerImage" | "userUploaded",
    pick: () => Promise<UploadFile | undefined>,
  ) =>
    upload(
      assetType,
      pick,
      (id) =>
        attachAsset({ bookmarkId: bookmark.id, asset: { id, assetType } }),
      tShared("toasts.attachments.attached"),
    );

  const pickImage = () => pickPhoto(settings.imageQuality);

  const replace = (asset: ZBookmark["assets"][number]) => {
    const fileTypes = REPLACEMENT_FILE_TYPES[asset.assetType];
    return upload(
      asset.id,
      fileTypes ? () => pickFile(fileTypes) : pickImage,
      (newAssetId) =>
        replaceAsset({
          bookmarkId: bookmark.id,
          oldAssetId: asset.id,
          newAssetId,
        }),
      tShared("toasts.attachments.replaced"),
    );
  };

  const confirmDelete = (asset: ZBookmark["assets"][number]) =>
    Alert.alert(
      tShared("preview.attachments.delete_title"),
      tShared("preview.attachments.delete_description"),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: actions.delete,
          style: "destructive",
          onPress: () =>
            void run(asset.id, async () => {
              await detachAsset({ bookmarkId: bookmark.id, assetId: asset.id });
              toast({
                message: tShared("toasts.attachments.deleted"),
                showProgress: false,
              });
            }),
        },
      ],
    );

  return (
    <GroupedSection
      header={tShared("common.attachments")}
      footer={assets.length > 0 ? t("attachments.tap_hint") : undefined}
    >
      {assets.length === 0 && (
        <Text color="tertiary" className="px-4 py-3">
          {t("attachments.none")}
        </Text>
      )}
      {assets.map((asset, index) => {
        const Icon = ASSET_ICONS[asset.assetType];
        const name =
          asset.assetType === "userUploaded" && asset.fileName
            ? asset.fileName
            : asset.assetType === "linkHtmlContent"
              ? t("attachments.saved_page")
              : asset.assetType === "bookmarkAsset"
                ? t("attachments.original_file")
                : humanFriendlyNameForAssertType(asset.assetType);
        const isRowBusy = busyRow === asset.id;
        const menuActions: MenuAction[] = [];
        if (canReplace(asset.assetType)) {
          menuActions.push({
            id: "replace",
            title: tShared("preview.attachments.replace"),
            image: Platform.select({ ios: "arrow.triangle.2.circlepath" }),
            imageColor: Platform.select({ ios: menuIconColor }),
          });
        }
        if (isAllowedToDetachAsset(asset.assetType)) {
          menuActions.push({
            id: "delete",
            title: actions.delete,
            attributes: { destructive: true },
            image: Platform.select({ ios: "trash" }),
            imageColor: Platform.select({ ios: destructiveMenuIconColor }),
          });
        }
        return (
          <Fragment key={asset.id}>
            {index > 0 && <RowSeparator />}
            <View className="flex-row items-center">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("attachments.download_label", { name })}
                accessibilityHint={t("attachments.download_hint")}
                accessibilityState={{
                  disabled: busyRow !== null,
                  busy: isRowBusy,
                }}
                disabled={busyRow !== null}
                onPress={() =>
                  void run(asset.id, () => downloadAttachment(asset, settings))
                }
                className="min-h-12 flex-1 flex-row items-center gap-3 px-4 py-3 active:opacity-70"
              >
                <Icon size={20} color={colors.grey} />
                <Text className="flex-1" numberOfLines={2}>
                  {name}
                </Text>
                <View className="h-6 w-6 items-center justify-center">
                  {isRowBusy ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Download size={20} color={colors.primary} />
                  )}
                </View>
              </Pressable>
              {hasMenus &&
                (menuActions.length > 0 && busyRow === null ? (
                  <MenuView
                    shouldOpenOnLongPress={false}
                    actions={menuActions}
                    onPressAction={({ nativeEvent }) => {
                      if (nativeEvent.event === "replace") {
                        void replace(asset);
                      } else if (nativeEvent.event === "delete") {
                        confirmDelete(asset);
                      }
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("attachments.actions_label", {
                        name,
                      })}
                      className="h-12 w-11 items-start justify-center"
                    >
                      <AppIcon icon={Ellipsis} size={20} color={colors.icon} />
                    </Pressable>
                  </MenuView>
                ) : (
                  // Keeps the download icons in one column.
                  <View className="w-11" />
                ))}
            </View>
          </Fragment>
        );
      })}
      {!readOnly && (
        <View pointerEvents={busyRow === null ? "auto" : "none"}>
          <RowSeparator />
          <MenuView
            shouldOpenOnLongPress={false}
            actions={[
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
            ]}
            onPressAction={({ nativeEvent }) =>
              void add(
                "userUploaded",
                nativeEvent.event === "library"
                  ? pickImage
                  : () => pickFile(SUPPORTED_UPLOAD_ASSET_TYPES),
              )
            }
          >
            <Pressable accessibilityRole="button">
              <AddRow
                icon={Paperclip}
                label={t("attachments.upload_file")}
                isPending={busyRow === "userUploaded"}
              />
            </Pressable>
          </MenuView>
          {bookmark.content.type !== BookmarkTypes.ASSET &&
            !assets.some((asset) => asset.assetType === "bannerImage") && (
              <>
                <RowSeparator />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void add("bannerImage", pickImage)}
                  className="active:opacity-70"
                >
                  <AddRow
                    icon={ImagePlus}
                    label={t("attachments.add_banner")}
                    isPending={busyRow === "bannerImage"}
                  />
                </Pressable>
              </>
            )}
        </View>
      )}
    </GroupedSection>
  );
}
