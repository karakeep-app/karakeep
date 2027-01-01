"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useArchiveBookmarkWithUndo } from "@/components/dashboard/bookmarks/useArchiveBookmarkWithUndo";
import { useSession } from "@/lib/auth/client";
import useBulkActionsStore from "@/lib/bulkActions";
import { useBookmarkBulkMutations } from "@/lib/hooks/useBookmarkBulkActions";
import { useKeyboardNavigationStore } from "@/lib/store/useKeyboardNavigationStore";
import { useOnboardingStore } from "@/lib/store/useOnboardingStore";
import { useHotkeys } from "react-hotkeys-hook";
import { toast } from "sonner";

import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { useOptimisticUpdateBookmark } from "@karakeep/shared-react/hooks/optimistic-bookmarks";

import { useTranslation } from "../i18n/client";

const SEQUENCE_TIMEOUT_MS = 1000;

interface UseBookmarkKeyboardNavigationOptions {
  bookmarks: ZBookmark[];
  columns: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
}

type MoveBookmarkFocus = (offset: number, maxIndex: number) => void;

// Resolves whether the current session user can mutate a bookmark.
function useBookmarkOwnership() {
  const { data: session } = useSession();
  const currentUserId = session?.user?.id;

  return useCallback(
    (bookmark: ZBookmark) => currentUserId === bookmark.userId,
    [currentUserId],
  );
}

// Provides guarded helpers for actions that require a focused bookmark.
function useFocusedBookmarkActions(
  focusedBookmark: ZBookmark | null,
  canMutateBookmark: (bookmark: ZBookmark) => boolean,
) {
  const withFocusedBookmark = useCallback(
    (action: (bookmark: ZBookmark) => void) => {
      if (focusedBookmark) {
        action(focusedBookmark);
      }
    },
    [focusedBookmark],
  );

  const withOwnedFocusedBookmark = useCallback(
    (action: (bookmark: ZBookmark) => void) => {
      if (focusedBookmark && canMutateBookmark(focusedBookmark)) {
        action(focusedBookmark);
      }
    },
    [canMutateBookmark, focusedBookmark],
  );

  return { withFocusedBookmark, withOwnedFocusedBookmark };
}

function useBookmarkMoveHotkey({
  keys,
  offset,
  enabled,
  maxIndex,
  moveBy,
}: {
  keys: string;
  offset: number;
  enabled: boolean;
  maxIndex: number;
  moveBy: MoveBookmarkFocus;
}) {
  useHotkeys(
    keys,
    () => moveBy(offset, maxIndex),
    { enabled, preventDefault: true },
    [enabled, maxIndex, moveBy, offset],
  );
}

// Owns keyboard focus movement, focused-card scrolling, and page fetching.
function useBookmarkFocusNavigation({
  bookmarks,
  columns,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  disabled,
}: UseBookmarkKeyboardNavigationOptions & { disabled: boolean }) {
  const focusedIndex = useKeyboardNavigationStore(
    (state) => state.focusedIndex,
  );
  const isNavigating = useKeyboardNavigationStore(
    (state) => state.isNavigating,
  );
  const moveBy = useKeyboardNavigationStore((state) => state.moveBy);
  const clearFocus = useKeyboardNavigationStore((state) => state.clearFocus);
  const setFocusedIndex = useKeyboardNavigationStore(
    (state) => state.setFocusedIndex,
  );

  const hasBookmarks = bookmarks.length > 0;
  const maxIndex = bookmarks.length - 1;
  const focusedBookmark =
    focusedIndex >= 0 && focusedIndex < bookmarks.length
      ? bookmarks[focusedIndex]
      : null;

  useEffect(() => {
    if (isNavigating && focusedIndex >= bookmarks.length) {
      if (bookmarks.length === 0) {
        clearFocus();
      } else {
        setFocusedIndex(bookmarks.length - 1);
      }
    }
  }, [
    bookmarks.length,
    clearFocus,
    focusedIndex,
    isNavigating,
    setFocusedIndex,
  ]);

  useEffect(() => {
    if (focusedIndex >= 0 && isNavigating) {
      const el = document.querySelector(
        `[data-bookmark-index="${focusedIndex}"]`,
      );
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }, [focusedIndex, isNavigating]);

  useEffect(() => {
    if (
      isNavigating &&
      focusedIndex === bookmarks.length - 1 &&
      hasNextPage &&
      !isFetchingNextPage
    ) {
      fetchNextPage();
    }
  }, [
    bookmarks.length,
    fetchNextPage,
    focusedIndex,
    hasNextPage,
    isFetchingNextPage,
    isNavigating,
  ]);

  const movementEnabled = !disabled && hasBookmarks;
  const horizontalMovementEnabled = movementEnabled && columns > 1;
  const arrowMovementEnabled = movementEnabled && isNavigating;
  const horizontalArrowMovementEnabled =
    horizontalMovementEnabled && isNavigating;

  useBookmarkMoveHotkey({
    keys: "h",
    offset: -1,
    enabled: horizontalMovementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "left",
    offset: -1,
    enabled: horizontalArrowMovementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "j",
    offset: columns,
    enabled: movementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "down",
    offset: columns,
    enabled: arrowMovementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "k",
    offset: -columns,
    enabled: movementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "up",
    offset: -columns,
    enabled: arrowMovementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "l",
    offset: 1,
    enabled: horizontalMovementEnabled,
    maxIndex,
    moveBy,
  });
  useBookmarkMoveHotkey({
    keys: "right",
    offset: 1,
    enabled: horizontalArrowMovementEnabled,
    maxIndex,
    moveBy,
  });

  return { focusedIndex, isNavigating, focusedBookmark, clearFocus };
}

// Owns bulk selection state changes and selection sequence hotkeys.
function useBulkBookmarkSelection({
  bookmarks,
  isNavigating,
  hasBookmarks,
  disabled,
  withFocusedBookmark,
  enableBulkEdit,
  selectBookmarks,
  toggleBookmark,
  unSelectAll,
}: {
  bookmarks: ZBookmark[];
  isNavigating: boolean;
  hasBookmarks: boolean;
  disabled: boolean;
  withFocusedBookmark: (action: (bookmark: ZBookmark) => void) => void;
  enableBulkEdit: () => void;
  selectBookmarks: (bookmarks: ZBookmark[]) => void;
  toggleBookmark: (bookmarkId: string) => void;
  unSelectAll: () => void;
}) {
  const selectionSequenceStartedAtRef = useRef<number | null>(null);

  const cancelSelectionSequence = useCallback(() => {
    selectionSequenceStartedAtRef.current = null;
  }, []);

  const getPendingSelectionSequence = useCallback(() => {
    const startedAt = selectionSequenceStartedAtRef.current;
    if (!startedAt || Date.now() - startedAt > SEQUENCE_TIMEOUT_MS) {
      selectionSequenceStartedAtRef.current = null;
      return false;
    }
    selectionSequenceStartedAtRef.current = null;
    return true;
  }, []);

  const selectAllBookmarks = useCallback(() => {
    selectBookmarks(bookmarks);
  }, [bookmarks, selectBookmarks]);

  useEffect(() => {
    const handleSelectionSequence = (event: KeyboardEvent) => {
      if (disabled || !getPendingSelectionSequence()) {
        return;
      }

      if (event.key.toLowerCase() === "a") {
        event.preventDefault();
        event.stopPropagation();
        selectAllBookmarks();
      } else if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        event.stopPropagation();
        unSelectAll();
      }
    };

    window.addEventListener("keydown", handleSelectionSequence, true);
    return () => {
      window.removeEventListener("keydown", handleSelectionSequence, true);
    };
  }, [disabled, getPendingSelectionSequence, selectAllBookmarks, unSelectAll]);

  useHotkeys(
    "x",
    () =>
      withFocusedBookmark((bookmark) => {
        enableBulkEdit();
        toggleBookmark(bookmark.id);
      }),
    { enabled: !disabled && isNavigating, preventDefault: true },
    [
      disabled,
      bookmarks,
      enableBulkEdit,
      isNavigating,
      toggleBookmark,
      withFocusedBookmark,
    ],
  );

  useHotkeys(
    "shift+8",
    () => {
      selectionSequenceStartedAtRef.current = Date.now();
    },
    { enabled: !disabled && hasBookmarks, preventDefault: true },
    [disabled, hasBookmarks],
  );

  return {
    cancelSelectionSequence,
  };
}

// Resets keyboard and bulk-selection state when dashboard navigation changes.
function useBookmarkRouteReset({
  clearFocus,
  cancelSelectionSequence,
}: {
  clearFocus: () => void;
  cancelSelectionSequence: () => void;
}) {
  const pathname = usePathname();
  const previousPathnameRef = useRef(pathname);
  const setIsBulkEditEnabled = useBulkActionsStore(
    (state) => state.setIsBulkEditEnabled,
  );

  useEffect(() => {
    if (previousPathnameRef.current === pathname) {
      return;
    }

    previousPathnameRef.current = pathname;
    clearFocus();
    setIsBulkEditEnabled(false);
    cancelSelectionSequence();
  }, [cancelSelectionSequence, clearFocus, pathname, setIsBulkEditEnabled]);
}

// Registers hotkeys that open the focused bookmark.
function useBookmarkOpenHotkeys({
  disabled,
  isNavigating,
  withFocusedBookmark,
}: {
  disabled: boolean;
  isNavigating: boolean;
  withFocusedBookmark: (action: (bookmark: ZBookmark) => void) => void;
}) {
  const router = useRouter();

  useHotkeys(
    "o,enter",
    () =>
      withFocusedBookmark((bookmark) =>
        router.push(`/dashboard/preview/${bookmark.id}`),
      ),
    { enabled: !disabled && isNavigating, preventDefault: true },
    [disabled, isNavigating, router, withFocusedBookmark],
  );
}

// Registers favorite and archive hotkeys for focused or selected bookmarks.
function useBookmarkUpdateHotkeys({
  disabled,
  hasBulkSelection,
  isNavigating,
  setSelectedBookmarksToNextState,
  withOwnedFocusedBookmark,
}: {
  disabled: boolean;
  hasBulkSelection: boolean;
  isNavigating: boolean;
  setSelectedBookmarksToNextState: (
    field: "favourited" | "archived",
  ) => Promise<ZBookmark[]>;
  withOwnedFocusedBookmark: (action: (bookmark: ZBookmark) => void) => void;
}) {
  const { t } = useTranslation();
  const { setArchived } = useArchiveBookmarkWithUndo();
  const { mutate: updateFavourite } = useOptimisticUpdateBookmark({
    onError: () => {
      toast.error(t("common.something_went_wrong"));
    },
  });

  useHotkeys(
    "f",
    () => {
      if (hasBulkSelection) {
        void setSelectedBookmarksToNextState("favourited")
          .then(() => {
            toast.success(t("toasts.bookmarks.updated"));
          })
          .catch(() => undefined);
      } else {
        // No success toast, like the card's star: the star shows the result
        withOwnedFocusedBookmark((bookmark) =>
          updateFavourite({
            bookmarkId: bookmark.id,
            favourited: !bookmark.favourited,
          }),
        );
      }
    },
    { enabled: !disabled && isNavigating, preventDefault: true },
    [
      disabled,
      hasBulkSelection,
      isNavigating,
      setSelectedBookmarksToNextState,
      t,
      updateFavourite,
      withOwnedFocusedBookmark,
    ],
  );

  useHotkeys(
    "a",
    () => {
      if (hasBulkSelection) {
        void setSelectedBookmarksToNextState("archived")
          .then(() => {
            toast.success(t("toasts.bookmarks.updated"));
          })
          .catch(() => undefined);
      } else {
        withOwnedFocusedBookmark((bookmark) =>
          setArchived(bookmark.id, !bookmark.archived),
        );
      }
    },
    { enabled: !disabled && isNavigating, preventDefault: true },
    [
      disabled,
      hasBulkSelection,
      isNavigating,
      setArchived,
      setSelectedBookmarksToNextState,
      t,
      withOwnedFocusedBookmark,
    ],
  );
}

// Owns delete hotkeys, delete dialog state, and delete confirmation behavior.
function useBookmarkDeleteHotkeys({
  disabled,
  deleteDialogOpen,
  hasBulkSelection,
  isNavigating,
  deleteBookmarkMutator,
  deleteSelectedBookmarksSettled,
  selectedOwnedBookmarks,
  setDeleteDialogOpen,
  withOwnedFocusedBookmark,
}: {
  disabled: boolean;
  deleteDialogOpen: boolean;
  hasBulkSelection: boolean;
  isNavigating: boolean;
  deleteBookmarkMutator: ReturnType<
    typeof useBookmarkBulkMutations
  >["deleteBookmarkMutator"];
  deleteSelectedBookmarksSettled: ReturnType<
    typeof useBookmarkBulkMutations
  >["deleteSelectedBookmarksSettled"];
  selectedOwnedBookmarks: () => ZBookmark[];
  setDeleteDialogOpen: (open: boolean) => void;
  withOwnedFocusedBookmark: (action: (bookmark: ZBookmark) => void) => void;
}) {
  const { t } = useTranslation();
  const setIsBulkEditEnabled = useBulkActionsStore(
    (state) => state.setIsBulkEditEnabled,
  );
  const [isBulkDeletePending, setIsBulkDeletePending] = useState(false);
  const modalBookmarkIdRef = useRef<string | null>(null);

  const openDeleteDialog = useCallback(() => {
    if (hasBulkSelection) {
      if (selectedOwnedBookmarks().length === 0) {
        return;
      }
      modalBookmarkIdRef.current = null;
      setDeleteDialogOpen(true);
    } else {
      withOwnedFocusedBookmark((bookmark) => {
        modalBookmarkIdRef.current = bookmark.id;
        setDeleteDialogOpen(true);
      });
    }
  }, [
    hasBulkSelection,
    selectedOwnedBookmarks,
    setDeleteDialogOpen,
    withOwnedFocusedBookmark,
  ]);

  useHotkeys(
    "shift+3,delete",
    openDeleteDialog,
    { enabled: !disabled && isNavigating, preventDefault: true },
    [disabled, hasBulkSelection, isNavigating, openDeleteDialog],
  );

  const isBulkDelete = deleteDialogOpen && modalBookmarkIdRef.current === null;
  const deleteCount = isBulkDelete ? selectedOwnedBookmarks().length : 1;

  const confirmDelete = useCallback(async () => {
    if (isBulkDelete) {
      setIsBulkDeletePending(true);
      const results = await deleteSelectedBookmarksSettled();
      const deletedCount = results.filter(
        (result) => result.status === "fulfilled",
      ).length;
      const failedCount = results.length - deletedCount;
      if (deletedCount > 0) {
        toast.success(t("toasts.bookmarks.deleted"));
      }
      if (failedCount > 0) {
        toast.error(t("common.something_went_wrong"));
      }
      setIsBulkDeletePending(false);
      if (failedCount === 0) {
        setDeleteDialogOpen(false);
        setIsBulkEditEnabled(false);
      }
    } else if (modalBookmarkIdRef.current) {
      deleteBookmarkMutator.mutate(
        {
          bookmarkId: modalBookmarkIdRef.current,
        },
        {
          onSuccess: () => {
            toast.success(t("toasts.bookmarks.deleted"));
            setDeleteDialogOpen(false);
          },
        },
      );
    }
  }, [
    deleteBookmarkMutator,
    deleteSelectedBookmarksSettled,
    isBulkDelete,
    setDeleteDialogOpen,
    setIsBulkEditEnabled,
    t,
  ]);

  return {
    deleteDialogOpen,
    setDeleteDialogOpen,
    isBulkDelete,
    deleteCount,
    confirmDelete,
    isDeletePending: deleteBookmarkMutator.isPending || isBulkDeletePending,
  };
}

// Registers global bookmark-grid hotkeys that are not tied to one bookmark.
function useBookmarkGlobalHotkeys({
  disabled,
  clearFocus,
}: {
  disabled: boolean;
  clearFocus: () => void;
}) {
  const shortcutsDialogOpen = useKeyboardNavigationStore(
    (state) => state.shortcutsDialogOpen,
  );
  const setShortcutsDialogOpen = useKeyboardNavigationStore(
    (state) => state.setShortcutsDialogOpen,
  );

  useHotkeys(
    "?",
    () => setShortcutsDialogOpen(true),
    { enabled: !disabled, preventDefault: true, useKey: true },
    [disabled, setShortcutsDialogOpen],
  );

  useHotkeys(
    "escape",
    () => {
      const { isBulkEditEnabled, setIsBulkEditEnabled } =
        useBulkActionsStore.getState();
      if (isBulkEditEnabled) {
        setIsBulkEditEnabled(false);
      } else {
        clearFocus();
      }
    },
    {
      enabled: !disabled,
      // A dialog or menu already handled this Esc (Radix prevents default
      // when it dismisses), e.g. the bulk "Add to list" or "Edit tags" dialogs
      ignoreEventWhen: (e) => e.defaultPrevented,
    },
    [clearFocus, disabled],
  );

  return {
    helpDialogOpen: shortcutsDialogOpen,
    setHelpDialogOpen: setShortcutsDialogOpen,
  };
}

// Composes the bookmark keyboard workflows behind the existing public API.
export function useBookmarkKeyboardNavigation({
  bookmarks,
  columns,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
}: UseBookmarkKeyboardNavigationOptions) {
  const { t } = useTranslation();
  const shortcutsDialogOpen = useKeyboardNavigationStore(
    (state) => state.shortcutsDialogOpen,
  );
  const newItemDialogOpen = useKeyboardNavigationStore(
    (state) => state.newItemDialogOpen,
  );
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const onboardingOpen = useOnboardingStore((state) => state.open);
  const disabled =
    shortcutsDialogOpen ||
    newItemDialogOpen ||
    deleteDialogOpen ||
    onboardingOpen;
  const hasBookmarks = bookmarks.length > 0;
  const canMutateBookmark = useBookmarkOwnership();
  const isBulkEditEnabled = useBulkActionsStore(
    (state) => state.isBulkEditEnabled,
  );
  const selectedBookmarkIds = useBulkActionsStore(
    (state) => state.selectedBookmarkIds,
  );
  const visibleBookmarks = useBulkActionsStore(
    (state) => state.visibleBookmarks,
  );
  const setIsBulkEditEnabled = useBulkActionsStore(
    (state) => state.setIsBulkEditEnabled,
  );
  const setSelectedBookmarkIds = useBulkActionsStore(
    (state) => state.setSelectedBookmarkIds,
  );
  const toggleBookmark = useBulkActionsStore((state) => state.toggleBookmark);
  const unSelectAll = useBulkActionsStore((state) => state.unSelectAll);

  const selectedBookmarks = useMemo(() => {
    if (selectedBookmarkIds.length === 0) {
      return [];
    }
    const selected = new Set(selectedBookmarkIds);
    return visibleBookmarks.filter((bookmark) => selected.has(bookmark.id));
  }, [selectedBookmarkIds, visibleBookmarks]);

  const selectedActionableBookmarks = useCallback(
    () => selectedBookmarks.filter(canMutateBookmark),
    [canMutateBookmark, selectedBookmarks],
  );
  const hasBulkSelection =
    isBulkEditEnabled && selectedActionableBookmarks().length > 0;
  const enableBulkEdit = useCallback(() => {
    setIsBulkEditEnabled(true);
  }, [setIsBulkEditEnabled]);
  const selectBookmarks = useCallback(
    (bookmarks: ZBookmark[]) => {
      enableBulkEdit();
      setSelectedBookmarkIds(bookmarks.map((bookmark) => bookmark.id));
    },
    [enableBulkEdit, setSelectedBookmarkIds],
  );
  const {
    deleteBookmarkMutator,
    setSelectedBookmarksToNextState,
    deleteSelectedBookmarksSettled,
  } = useBookmarkBulkMutations({
    selectedBookmarks,
    selectedActionableBookmarks,
    onError: () => {
      toast.error(t("common.something_went_wrong"));
    },
  });

  const focusNavigation = useBookmarkFocusNavigation({
    bookmarks,
    columns,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    disabled,
  });

  const { withFocusedBookmark, withOwnedFocusedBookmark } =
    useFocusedBookmarkActions(
      focusNavigation.focusedBookmark,
      canMutateBookmark,
    );

  const bulkSelection = useBulkBookmarkSelection({
    bookmarks,
    isNavigating: focusNavigation.isNavigating,
    hasBookmarks,
    disabled,
    withFocusedBookmark,
    enableBulkEdit,
    selectBookmarks,
    toggleBookmark,
    unSelectAll,
  });

  useBookmarkRouteReset({
    clearFocus: focusNavigation.clearFocus,
    cancelSelectionSequence: bulkSelection.cancelSelectionSequence,
  });

  useBookmarkOpenHotkeys({
    disabled,
    isNavigating: focusNavigation.isNavigating,
    withFocusedBookmark,
  });

  useBookmarkUpdateHotkeys({
    disabled,
    hasBulkSelection,
    isNavigating: focusNavigation.isNavigating,
    setSelectedBookmarksToNextState,
    withOwnedFocusedBookmark,
  });

  const deletion = useBookmarkDeleteHotkeys({
    disabled,
    deleteDialogOpen,
    hasBulkSelection,
    isNavigating: focusNavigation.isNavigating,
    deleteBookmarkMutator,
    deleteSelectedBookmarksSettled,
    selectedOwnedBookmarks: selectedActionableBookmarks,
    setDeleteDialogOpen,
    withOwnedFocusedBookmark,
  });

  const globalHotkeys = useBookmarkGlobalHotkeys({
    disabled,
    clearFocus: focusNavigation.clearFocus,
  });

  return {
    focusedIndex: focusNavigation.focusedIndex,
    isNavigating: focusNavigation.isNavigating,
    helpDialogOpen: globalHotkeys.helpDialogOpen,
    setHelpDialogOpen: globalHotkeys.setHelpDialogOpen,
    deleteDialogOpen: deletion.deleteDialogOpen,
    setDeleteDialogOpen: deletion.setDeleteDialogOpen,
    focusedBookmark: focusNavigation.focusedBookmark,
    isBulkDelete: deletion.isBulkDelete,
    deleteCount: deletion.deleteCount,
    confirmDelete: deletion.confirmDelete,
    isDeletePending: deletion.isDeletePending,
  };
}
