"use client";

import { ChangeEvent, Fragment, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipPortal,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSession } from "@/lib/auth/client";
import useBulkActionsStore from "@/lib/bulkActions";
import { useClientConfig } from "@/lib/clientConfig";
import useUpload from "@/lib/hooks/upload-file";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import {
  Download,
  FileDown,
  FileText,
  FileVideo,
  HardDriveDownload,
  FolderInput,
  ImagePlus,
  Link,
  List,
  ListX,
  Maximize2,
  MoreHorizontal,
  Pencil,
  RotateCw,
  Square,
  SquarePen,
  Tag,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import type {
  ZBookmark,
  ZBookmarkedAsset,
  ZBookmarkedLink,
} from "@karakeep/shared/types/bookmarks";
import type { ZBookmarkList } from "@karakeep/shared/types/lists";
import {
  useAttachBookmarkAsset,
  useReplaceBookmarkAsset,
} from "@karakeep/shared-react/hooks/assets";
import { useBookmarkGridContext } from "@karakeep/shared-react/hooks/bookmark-grid-context";
import { useBookmarkListContext } from "@karakeep/shared-react/hooks/bookmark-list-context";
import {
  usePreserveBookmarkVideo,
  usePreserveOfflineCopy,
  useRecrawlBookmark,
  useUpdateBookmark,
} from "@karakeep/shared-react/hooks/bookmarks";
import { useRemoveBookmarkFromList } from "@karakeep/shared-react/hooks/lists";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";
import { getBookmarkDisplayTitle } from "@karakeep/shared/utils/bookmarkUtils";

import { BookmarkedTextEditor } from "./BookmarkedTextEditor";
import DeleteBookmarkConfirmationDialog from "./DeleteBookmarkConfirmationDialog";
import { EditBookmarkDialog } from "./EditBookmarkDialog";
import {
  ArchivedActionIcon,
  CARD_ICON_BUTTON_CLASS,
  FavouritedActionIcon,
} from "./icons";
import ManageListsModal from "./ManageListsModal";
import TagModal from "./TagModal";
import { useArchiveBookmarkWithUndo } from "./useArchiveBookmarkWithUndo";

type ActiveBookmarkDialog =
  | "manage-lists"
  | "move-to-list"
  | "tags"
  | "edit"
  | "delete"
  | "text-editor";

interface ActionItem {
  id: string;
  title: string;
  icon: React.ReactNode;
  visible: boolean;
  disabled: boolean;
  variant?: "destructive";
  // The key that does the same on the grid
  onClick: () => void;
}

interface SubsectionItem {
  id: string;
  title: string;
  icon: React.ReactNode;
  visible: boolean;
  items: ActionItem[];
}

// What a phone gets instead of a long menu: a sheet along the bottom of the screen
const BOTTOM_SHEET_CLASS =
  "bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 gap-0 rounded-b-none px-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-3 data-[state=closed]:slide-out-to-left-0 data-[state=closed]:slide-out-to-top-0 data-[state=open]:slide-in-from-left-0 data-[state=open]:slide-in-from-top-0";

const getBannerSonnerId = (bookmarkId: string) =>
  `replace-banner-${bookmarkId}`;

type ActionItemType = ActionItem | SubsectionItem;

function isSubsectionItem(item: ActionItemType): item is SubsectionItem {
  return "items" in item;
}

function SheetAction({
  item,
  onSelect,
}: {
  item: ActionItem;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      disabled={item.disabled}
      className={cn(
        "flex min-h-11 w-full items-center gap-2 rounded-sm px-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
        item.variant === "destructive" &&
          "text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/20 [&_svg]:text-destructive",
      )}
      onClick={() => {
        onSelect();
        item.onClick();
      }}
    >
      {item.icon}
      <span className="min-w-0">{item.title}</span>
    </button>
  );
}

function hasVisibleBookmarkOptions({
  bookmark,
  isOwner,
  showPreviewAction,
  hiddenActions,
  listId,
  withinListContext,
}: {
  bookmark: ZBookmark;
  isOwner: boolean;
  showPreviewAction: boolean;
  hiddenActions?: string[];
  listId?: string;
  withinListContext?: ZBookmarkList;
}) {
  const isHidden = (id: string) => hiddenActions?.includes(id) ?? false;
  const canEditList = Boolean(
    !!listId &&
    withinListContext?.type === "manual" &&
    (withinListContext.userRole === "editor" ||
      withinListContext.userRole === "owner"),
  );

  if (isOwner) {
    const alwaysOwnerActionIds = [
      "select",
      "edit",
      "edit-tags",
      "favorite",
      "archive",
      "manage-lists",
      "replace-banner",
      "delete",
    ];
    if (alwaysOwnerActionIds.some((id) => !isHidden(id))) {
      return true;
    }
    if (
      bookmark.content.type === BookmarkTypes.LINK &&
      (!isHidden("refresh") || !isHidden("offline-copies"))
    ) {
      return true;
    }
    if (
      bookmark.content.type === BookmarkTypes.TEXT &&
      !isHidden("open-editor")
    ) {
      return true;
    }
    if (
      bookmark.content.type === BookmarkTypes.ASSET &&
      !isHidden("download-asset")
    ) {
      return true;
    }
    if (canEditList && !isHidden("move-to-list")) {
      return true;
    }
  }

  if (showPreviewAction && !isHidden("preview")) {
    return true;
  }
  if (bookmark.content.type === BookmarkTypes.LINK && !isHidden("copy-link")) {
    return true;
  }
  if (canEditList && !isHidden("remove-from-list")) {
    return true;
  }

  return false;
}

/**
 * A phone's card menu, which doesn't fit on the screen as a dropdown: it's opened
 * at the top of the screen, far from its button, with the end of it out of sight.
 * This has every action in reach, with deleting in a fixed place at the end.
 */
function BookmarkOptionsSheetContent({
  bookmark,
  groups,
  onCloseAutoFocus,
  onClose,
}: {
  bookmark: ZBookmark;
  groups: ActionItemType[][];
  onCloseAutoFocus: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const isPinned = (item: ActionItemType) => item.id === "delete";
  const pinned = groups.flat().filter(isPinned) as ActionItem[];
  const scrolling = groups
    .map((group) => group.filter((item) => !isPinned(item)))
    .filter((group) => group.length > 0);

  return (
    <DialogContent
      className={BOTTOM_SHEET_CLASS}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <DialogTitle className="truncate py-2 pl-2 pr-12 text-base">
        {getBookmarkDisplayTitle(bookmark) ?? t("common.untitled")}
      </DialogTitle>
      <DialogDescription className="sr-only">
        {t("actions.more_options")}
      </DialogDescription>
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
        {scrolling.map((group, i) => (
          <Fragment key={i}>
            {i > 0 && <div className="mx-2 my-1 border-t" />}
            {group.map((item) =>
              isSubsectionItem(item) ? (
                <Fragment key={item.id}>
                  <h3 className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">
                    {item.title}
                  </h3>
                  {item.items
                    .filter((subItem) => subItem.visible)
                    .map((subItem) => (
                      <SheetAction
                        key={subItem.id}
                        item={subItem}
                        onSelect={onClose}
                      />
                    ))}
                </Fragment>
              ) : (
                <SheetAction key={item.id} item={item} onSelect={onClose} />
              ),
            )}
          </Fragment>
        ))}
      </div>
      {pinned.length > 0 && (
        <div className="mt-1 shrink-0 border-t pt-1">
          {pinned.map((item) => (
            <SheetAction key={item.id} item={item} onSelect={onClose} />
          ))}
        </div>
      )}
    </DialogContent>
  );
}

/**
 * Mounted lazily when the menu is first opened so closed cards don't register
 * ~10 mutations, router hooks, and hidden file inputs across the whole grid.
 */
function BookmarkOptionsMenu({
  bookmark,
  hiddenActions,
  showPreviewAction,
  isOwner,
  isPhone,
  listId,
  withinListContext,
  onRequestDialog,
  onCloseAutoFocus,
  onClose,
}: {
  bookmark: ZBookmark;
  hiddenActions?: string[];
  showPreviewAction: boolean;
  isOwner: boolean;
  isPhone: boolean;
  listId?: string;
  withinListContext?: ZBookmarkList;
  onRequestDialog: (dialog: ActiveBookmarkDialog) => void;
  onCloseAutoFocus: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const linkId = bookmark.id;

  const clientConfig = useClientConfig();
  const demoMode = !!clientConfig.demoMode;

  const enableBulkEditForBookmark = useBulkActionsStore(
    (state) => state.enableBulkEditForBookmark,
  );

  const isClipboardAvailable =
    typeof window !== "undefined" && !!window.navigator?.clipboard;

  const bannerFileInputRef = useRef<HTMLInputElement>(null);

  const { mutate: uploadBannerAsset } = useUpload({
    onError: (e) => {
      toast.error(e.error, { id: getBannerSonnerId(bookmark.id) });
    },
  });

  const { mutate: attachAsset, isPending: isAttaching } =
    useAttachBookmarkAsset({
      onSuccess: () => {
        toast.success(t("toasts.bookmarks.update_banner"), {
          id: getBannerSonnerId(bookmark.id),
        });
      },
      onError: (e) => {
        toast.error(e.message, { id: getBannerSonnerId(bookmark.id) });
      },
    });

  const { mutate: replaceAsset, isPending: isReplacing } =
    useReplaceBookmarkAsset({
      onSuccess: () => {
        toast.success(t("toasts.bookmarks.update_banner"), {
          id: getBannerSonnerId(bookmark.id),
        });
      },
      onError: (e) => {
        toast.error(e.message, { id: getBannerSonnerId(bookmark.id) });
      },
    });

  const onError = () => {
    toast.error(t("common.something_went_wrong"));
  };

  // Only toggles the favourite, and the star itself shows the result
  const updateBookmarkMutator = useUpdateBookmark({ onError });

  const { setArchived } = useArchiveBookmarkWithUndo();

  const crawlBookmarkMutator = useRecrawlBookmark({
    onSuccess: () => {
      toast.success(t("toasts.bookmarks.refetch"));
    },
    onError,
  });

  const fullPageArchiveBookmarkMutator = usePreserveOfflineCopy({
    onSuccess: () => {
      toast.success(t("toasts.bookmarks.full_page_archive"));
    },
    onError,
  });

  const preservePdfMutator = usePreserveOfflineCopy({
    onSuccess: () => {
      toast.success(t("toasts.bookmarks.preserve_pdf"));
    },
    onError,
  });

  const preserveVideoMutator = usePreserveBookmarkVideo({
    onSuccess: () => {
      toast.success(t("toasts.bookmarks.preserve_video"));
    },
    onError,
  });

  const removeFromListMutator = useRemoveBookmarkFromList({
    onSuccess: () => {
      toast.success(t("toasts.bookmarks.delete_from_list"));
    },
    onError,
  });

  const handleBannerFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      const file = files[0];
      const existingBanner = bookmark.assets.find(
        (asset) => asset.assetType === "bannerImage",
      );

      if (existingBanner) {
        toast.loading(t("toasts.bookmarks.uploading_banner"), {
          id: getBannerSonnerId(bookmark.id),
        });
        uploadBannerAsset(file, {
          onSuccess: (resp) => {
            replaceAsset({
              bookmarkId: bookmark.id,
              oldAssetId: existingBanner.id,
              newAssetId: resp.assetId,
            });
          },
        });
      } else {
        toast.loading(t("toasts.bookmarks.uploading_banner"), {
          id: getBannerSonnerId(bookmark.id),
        });
        uploadBannerAsset(file, {
          onSuccess: (resp) => {
            attachAsset({
              bookmarkId: bookmark.id,
              asset: {
                id: resp.assetId,
                assetType: "bannerImage",
              },
            });
          },
        });
      }
    }
  };

  const recrawlAction: ActionItem = {
    id: "refresh",
    title: t("actions.recrawl"),
    icon: <RotateCw className="size-4" />,
    visible: isOwner && bookmark.content.type === BookmarkTypes.LINK,
    disabled: demoMode,
    onClick: () => crawlBookmarkMutator.mutate({ bookmarkId: bookmark.id }),
  };
  // It's the first thing to try on a page that couldn't be fetched
  const hasCrawlFailed =
    bookmark.content.type === BookmarkTypes.LINK &&
    bookmark.content.crawlStatus === "failure";

  // Define action items array
  const actionGroups: ActionItemType[][] = [
    [
      ...(hasCrawlFailed ? [recrawlAction] : []),
      {
        id: "preview",
        title: t("actions.preview"),
        icon: <Maximize2 className="size-4" />,
        visible: showPreviewAction,
        disabled: false,
        onClick: () => router.push(`/dashboard/preview/${bookmark.id}`),
      },
      {
        id: "select",
        title: t("actions.select"),
        icon: <Square className="size-4" />,
        // Phones and keyboards don't get the hover toolbar it's also on
        visible: isOwner,
        disabled: false,
        onClick: () => enableBulkEditForBookmark(bookmark.id),
      },
      {
        id: "edit",
        title: t("actions.edit_details"),
        icon: <Pencil className="size-4" />,
        visible: isOwner,
        disabled: false,
        onClick: () => onRequestDialog("edit"),
      },
      {
        id: "edit-tags",
        title: t("actions.edit_tags"),
        icon: <Tag className="size-4" />,
        visible: isOwner,
        disabled: demoMode,
        onClick: () => onRequestDialog("tags"),
      },
      {
        id: "open-editor",
        title: t("actions.edit_note"),
        icon: <SquarePen className="size-4" />,
        visible: isOwner && bookmark.content.type === BookmarkTypes.TEXT,
        disabled: false,
        onClick: () => onRequestDialog("text-editor"),
      },
      {
        id: "favorite",
        title: bookmark.favourited
          ? t("actions.unfavorite")
          : t("actions.favorite"),
        icon: (
          <FavouritedActionIcon
            className="size-4"
            favourited={bookmark.favourited}
          />
        ),
        visible: isOwner,
        disabled: demoMode,
        onClick: () =>
          updateBookmarkMutator.mutate({
            bookmarkId: linkId,
            favourited: !bookmark.favourited,
          }),
      },
      {
        id: "archive",
        title: bookmark.archived
          ? t("actions.unarchive")
          : t("actions.archive"),
        icon: (
          <ArchivedActionIcon className="size-4" archived={bookmark.archived} />
        ),
        visible: isOwner,
        disabled: demoMode,
        onClick: () => setArchived(linkId, !bookmark.archived),
      },
    ],
    [
      {
        id: "copy-link",
        title: t("actions.copy_link"),
        icon: <Link className="size-4" />,
        visible: bookmark.content.type === BookmarkTypes.LINK,
        disabled: !isClipboardAvailable,
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(
              (bookmark.content as ZBookmarkedLink).url,
            );
            toast.success(t("toasts.bookmarks.clipboard_copied"));
          } catch {
            toast.error(t("toasts.bookmarks.clipboard_failed"));
          }
        },
      },
      {
        id: "manage-lists",
        title: t("actions.manage_lists"),
        icon: <List className="size-4" />,
        visible: isOwner,
        disabled: false,
        onClick: () => onRequestDialog("manage-lists"),
      },
      {
        id: "move-to-list",
        title: t("actions.move_to_list"),
        icon: <FolderInput className="size-4" />,
        // Adding to the new list requires owning the bookmark, and removing
        // from the current one requires edit access to it.
        visible: Boolean(
          isOwner &&
          !!listId &&
          withinListContext?.type === "manual" &&
          (withinListContext.userRole === "editor" ||
            withinListContext.userRole === "owner"),
        ),
        disabled: demoMode,
        onClick: () => onRequestDialog("move-to-list"),
      },
      {
        id: "remove-from-list",
        title: t("actions.remove_from_list"),
        icon: <ListX className="size-4" />,
        visible: Boolean(
          (isOwner ||
            (withinListContext &&
              (withinListContext.userRole === "editor" ||
                withinListContext.userRole === "owner"))) &&
          !!listId &&
          !!withinListContext &&
          withinListContext.type === "manual",
        ),
        disabled: demoMode,
        onClick: () =>
          removeFromListMutator.mutate({
            listId: listId!,
            bookmarkId: bookmark.id,
          }),
      },
    ],
    [
      {
        id: "offline-copies",
        title: t("actions.offline_copies"),
        icon: <HardDriveDownload className="size-4" />,
        visible: isOwner && bookmark.content.type === BookmarkTypes.LINK,
        items: [
          {
            id: "download-full-page",
            title: t("actions.preserve_offline_archive"),
            icon: <FileDown className="size-4" />,
            visible: true,
            disabled: demoMode,
            onClick: () => {
              fullPageArchiveBookmarkMutator.mutate({
                bookmarkId: bookmark.id,
                kind: "fullPageArchive",
              });
            },
          },
          {
            id: "preserve-pdf",
            title: t("actions.preserve_as_pdf"),
            icon: <FileText className="size-4" />,
            visible: true,
            disabled: demoMode,
            onClick: () => {
              preservePdfMutator.mutate({
                bookmarkId: bookmark.id,
                kind: "pdf",
              });
            },
          },
          {
            id: "preserve-video",
            title: t("actions.preserve_video"),
            icon: <FileVideo className="size-4" />,
            visible: clientConfig.crawler.videoDownloadOnDemand,
            disabled: demoMode,
            onClick: () => {
              preserveVideoMutator.mutate({ bookmarkId: bookmark.id });
            },
          },
          {
            id: "download-full-page-archive",
            title: t("actions.download_full_page_archive_file"),
            icon: <Download className="size-4" />,
            visible:
              bookmark.content.type === BookmarkTypes.LINK &&
              !!(
                bookmark.content.fullPageArchiveAssetId ||
                bookmark.content.precrawledArchiveAssetId
              ),
            disabled: false,
            onClick: () => {
              const link = bookmark.content as ZBookmarkedLink;
              const archiveAssetId =
                link.fullPageArchiveAssetId ?? link.precrawledArchiveAssetId;
              if (archiveAssetId) {
                window.open(getAssetUrl(archiveAssetId), "_blank");
              }
            },
          },
          {
            id: "download-pdf",
            title: t("actions.download_pdf_file"),
            icon: <Download className="size-4" />,
            visible: !!(bookmark.content as ZBookmarkedLink).pdfAssetId,
            disabled: false,
            onClick: () => {
              const link = bookmark.content as ZBookmarkedLink;
              if (link.pdfAssetId) {
                window.open(getAssetUrl(link.pdfAssetId), "_blank");
              }
            },
          },
        ],
      },
      ...(hasCrawlFailed ? [] : [recrawlAction]),
      {
        id: "download-asset",
        title: t("actions.download"),
        icon: <Download className="size-4" />,
        visible: isOwner && bookmark.content.type === BookmarkTypes.ASSET,
        disabled: false,
        onClick: () => {
          const asset = bookmark.content as ZBookmarkedAsset;
          window.open(getAssetUrl(asset.assetId), "_blank");
        },
      },
      {
        id: "replace-banner",
        title: bookmark.assets.find((a) => a.assetType === "bannerImage")
          ? t("actions.replace_banner")
          : t("actions.add_banner"),
        icon: <ImagePlus className="size-4" />,
        visible: isOwner,
        disabled: demoMode || isAttaching || isReplacing,
        onClick: () => bannerFileInputRef.current?.click(),
      },
    ],
    [
      {
        id: "delete",
        title: t("actions.delete"),
        icon: <Trash2 className="size-4" />,
        visible: isOwner,
        disabled: demoMode,
        variant: "destructive",
        onClick: () => onRequestDialog("delete"),
      },
    ],
  ];

  const visibleGroups = actionGroups
    .map((group) =>
      group.filter((item) => {
        if (hiddenActions?.includes(item.id)) {
          return false;
        }
        if (isSubsectionItem(item)) {
          return item.visible && item.items.some((subItem) => subItem.visible);
        }
        return item.visible;
      }),
    )
    .filter((group) => group.length > 0);

  return (
    <>
      {isPhone ? (
        <BookmarkOptionsSheetContent
          bookmark={bookmark}
          groups={visibleGroups}
          onCloseAutoFocus={onCloseAutoFocus}
          onClose={onClose}
        />
      ) : (
        <DropdownMenuContent
          className="min-w-44"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          {visibleGroups.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <DropdownMenuSeparator />}
              {group.map((item) => {
                if (isSubsectionItem(item)) {
                  const visibleSubItems = item.items.filter(
                    (subItem) => subItem.visible,
                  );
                  if (visibleSubItems.length === 0) {
                    return null;
                  }
                  return (
                    <DropdownMenuSub key={item.id}>
                      <DropdownMenuSubTrigger>
                        {item.icon}
                        <span>{item.title}</span>
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {visibleSubItems.map((subItem) => (
                          <DropdownMenuItem
                            key={subItem.id}
                            disabled={subItem.disabled}
                            onClick={subItem.onClick}
                          >
                            {subItem.icon}
                            <span>{subItem.title}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  );
                }
                return (
                  <DropdownMenuItem
                    key={item.id}
                    disabled={item.disabled}
                    variant={item.variant}
                    onClick={item.onClick}
                  >
                    {item.icon}
                    <span>{item.title}</span>
                    {/* A custom trigger's outside of the grid, like the preview's */}
                  </DropdownMenuItem>
                );
              })}
            </Fragment>
          ))}
        </DropdownMenuContent>
      )}
      <input
        type="file"
        ref={bannerFileInputRef}
        onChange={handleBannerFileChange}
        className="hidden"
        accept=".jpg,.jpeg,.png,.webp"
      />
    </>
  );
}

export default function BookmarkOptions({
  bookmark,
  hiddenActions,
  showPreviewAction = false,
  trigger,
  triggerTooltip,
}: {
  bookmark: ZBookmark;
  // Ids of top-level actions to leave out of the menu
  hiddenActions?: string[];
  // For when clicking the card goes somewhere other than the preview
  showPreviewAction?: boolean;
  // A plain button: the menu puts the tooltip around it
  trigger?: React.ReactNode;
  triggerTooltip?: {
    label: string;
    side?: React.ComponentProps<typeof TooltipContent>["side"];
    delayDuration?: number;
  };
}) {
  const { t } = useTranslation();
  const isPhone = useMediaQuery("(max-width: 639px)");
  const { data: session } = useSession();
  const isOwner = session?.user?.id === bookmark.userId;
  const { listId } = useBookmarkGridContext() ?? {};
  const withinListContext = useBookmarkListContext();

  const [menuOpen, setMenuOpen] = useState(false);
  const [activated, setActivated] = useState(false);
  const [activeDialog, setActiveDialog] = useState<ActiveBookmarkDialog | null>(
    null,
  );
  // A dialog opened from the menu opens as the menu hands focus back to its
  // trigger, so the dialog returns focus there, rather than to the item that's
  // gone by then.
  const pendingDialog = useRef<ActiveBookmarkDialog | null>(null);
  const requestDialog = (dialog: ActiveBookmarkDialog) => {
    pendingDialog.current = dialog;
  };
  // The menu focuses its trigger right after this, before the dialog has
  // rendered.
  const openPendingDialog = () => {
    if (pendingDialog.current) {
      setActiveDialog(pendingDialog.current);
      pendingDialog.current = null;
    }
  };
  const handleMenuOpenChange = (open: boolean) => {
    if (open) {
      setActivated(true);
    }
    setMenuOpen(open);
  };

  if (
    !hasVisibleBookmarkOptions({
      bookmark,
      isOwner,
      showPreviewAction,
      hiddenActions,
      listId,
      withinListContext,
    })
  ) {
    return null;
  }

  const menuTrigger = trigger ?? (
    <Button
      aria-label={t("actions.more_options")}
      variant="ghost"
      size="none"
      className={CARD_ICON_BUTTON_CLASS}
    >
      <MoreHorizontal className="size-4" />
    </Button>
  );
  const tooltip = triggerTooltip ?? {
    label: t("actions.more_options"),
    delayDuration: 300,
  };
  const closeDialog = (open: boolean) => {
    if (!open) {
      setActiveDialog(null);
    }
  };

  const menuBody = activated && (
    <BookmarkOptionsMenu
      bookmark={bookmark}
      hiddenActions={hiddenActions}
      showPreviewAction={showPreviewAction}
      isOwner={isOwner}
      isPhone={isPhone}
      listId={listId}
      withinListContext={withinListContext}
      onRequestDialog={requestDialog}
      onCloseAutoFocus={openPendingDialog}
      onClose={() => setMenuOpen(false)}
    />
  );

  return (
    <>
      {activeDialog === "manage-lists" && (
        <ManageListsModal bookmarkId={bookmark.id} open setOpen={closeDialog} />
      )}
      {activeDialog === "move-to-list" && (
        <ManageListsModal
          bookmarkId={bookmark.id}
          open
          setOpen={closeDialog}
          moveFrom={withinListContext}
        />
      )}
      {activeDialog === "tags" && (
        <TagModal bookmark={bookmark} open setOpen={closeDialog} />
      )}
      {activeDialog === "edit" && (
        <EditBookmarkDialog bookmark={bookmark} open setOpen={closeDialog} />
      )}
      {activeDialog === "delete" && (
        <DeleteBookmarkConfirmationDialog
          bookmark={bookmark}
          open
          setOpen={closeDialog}
        />
      )}
      {activeDialog === "text-editor" && (
        <BookmarkedTextEditor bookmark={bookmark} open setOpen={closeDialog} />
      )}
      {isPhone ? (
        <Dialog open={menuOpen} onOpenChange={handleMenuOpenChange}>
          <DialogTrigger asChild>{menuTrigger}</DialogTrigger>
          {menuBody}
        </Dialog>
      ) : (
        <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
          {/* The tooltip goes outside the menu's trigger, which cancels the
              pointer press the tooltip closes on, so it sees the press first. */}
          <Tooltip delayDuration={tooltip.delayDuration}>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>{menuTrigger}</DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipPortal>
              <TooltipContent side={tooltip.side}>
                {tooltip.label}
              </TooltipContent>
            </TooltipPortal>
          </Tooltip>
          {menuBody}
        </DropdownMenu>
      )}
    </>
  );
}
