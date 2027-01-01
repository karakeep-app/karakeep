import { memo, useEffect, useMemo, useState } from "react";
import { BREAKPOINTS } from "@/lib/breakpoints";
import KeyboardShortcutsDialog from "@/components/dashboard/KeyboardShortcutsDialog";
import NoBookmarksBanner from "@/components/dashboard/bookmarks/NoBookmarksBanner";
import { ActionButton } from "@/components/ui/action-button";
import ActionConfirmingDialog from "@/components/ui/action-confirming-dialog";
import useBulkActionsStore from "@/lib/bulkActions";
import { useBookmarkKeyboardNavigation } from "@/lib/hooks/useBookmarkKeyboardNavigation";
import { useTranslation } from "@/lib/i18n/client";
import { useInBookmarkGridStore } from "@/lib/store/useInBookmarkGridStore";
import { useKeyboardNavigationStore } from "@/lib/store/useKeyboardNavigationStore";
import {
  bookmarkLayoutSwitch,
  useBookmarkLayout,
  useGridColumns,
} from "@/lib/userLocalSettings/UserLocalSettingsProvider";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";
import { ErrorBoundary } from "react-error-boundary";
import { useInView } from "react-intersection-observer";
import Masonry from "react-masonry-css";

import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { useBookmarkGridContext } from "@karakeep/shared-react/hooks/bookmark-grid-context";
import { useBookmarkListContext } from "@karakeep/shared-react/hooks/bookmark-list-context";

import BookmarkCard from "./BookmarkCard";
import EditorCard from "./EditorCard";
import UnknownCard from "./UnknownCard";

function StyledBookmarkCard({
  children,
  className,
  ...props
}: {
  children: React.ReactNode;
  className?: string;
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <Slot
      className={cn(
        "mb-4 border border-border bg-card hover:shadow-lg hover:transition-shadow",
        className,
      )}
      {...props}
    >
      {children}
    </Slot>
  );
}

const BookmarkGridItem = memo(function BookmarkGridItem({
  bookmark,
  index,
}: {
  bookmark: ZBookmark;
  // Not set once it's leaving the page
  index?: number;
}) {
  const isFocused = useKeyboardNavigationStore(
    (state) => state.isNavigating && state.focusedIndex === index,
  );
  const isLeaving = index === undefined;

  return (
    <ErrorBoundary fallback={<UnknownCard bookmark={bookmark} />}>
      <StyledBookmarkCard
        className={cn(
          isFocused &&
            "ring-2 ring-primary ring-offset-2 ring-offset-background",
          isLeaving &&
            "pointer-events-none duration-150 animate-out fade-out fill-mode-forwards motion-reduce:invisible motion-reduce:animate-none",
        )}
      >
        <BookmarkCard bookmark={bookmark} bookmarkIndex={index} />
      </StyledBookmarkCard>
    </ErrorBoundary>
  );
});

function getBreakpointConfig(userColumns: number) {
  const breakpointColumnsObj: { [key: number]: number; default: number } = {
    default: userColumns,
  };

  // Responsive behavior: reduce columns on smaller screens
  const lgColumns = Math.max(1, Math.min(userColumns, userColumns - 1));
  const mdColumns = Math.max(1, Math.min(userColumns, 2));
  const smColumns = 1;

  breakpointColumnsObj[BREAKPOINTS.lg] = lgColumns;
  breakpointColumnsObj[BREAKPOINTS.md] = mdColumns;
  breakpointColumnsObj[BREAKPOINTS.sm] = smColumns;
  return breakpointColumnsObj;
}

function getColumnsForViewport(userColumns: number, viewportWidth: number) {
  const { lg, md, sm } = BREAKPOINTS;

  if (viewportWidth <= sm) {
    return 1;
  }
  if (viewportWidth <= md) {
    return Math.max(1, Math.min(userColumns, 2));
  }
  if (viewportWidth <= lg) {
    return Math.max(1, userColumns - 1);
  }
  return userColumns;
}

function useActiveGridColumns(userColumns: number) {
  const [activeColumns, setActiveColumns] = useState(userColumns);

  useEffect(() => {
    let animationFrame: number | null = null;
    const updateActiveColumns = () => {
      if (animationFrame !== null) {
        return;
      }
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = null;
        setActiveColumns(getColumnsForViewport(userColumns, window.innerWidth));
      });
    };

    const updateActiveColumnsImmediately = () => {
      setActiveColumns(getColumnsForViewport(userColumns, window.innerWidth));
    };

    updateActiveColumnsImmediately();
    window.addEventListener("resize", updateActiveColumns);
    return () => {
      window.removeEventListener("resize", updateActiveColumns);
      if (animationFrame !== null) {
        window.cancelAnimationFrame(animationFrame);
      }
    };
  }, [userColumns]);

  return activeColumns;
}

function BookmarkGridKeyboardController({
  bookmarks,
  isListLayout,
  gridColumns,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  includeDeleteDialog,
}: {
  bookmarks: ZBookmark[];
  isListLayout: boolean;
  gridColumns: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  includeDeleteDialog: boolean;
}) {
  const { t } = useTranslation();
  const activeGridColumns = useActiveGridColumns(gridColumns);
  // For list/compact layouts, navigation is single-column
  const navColumns = isListLayout ? 1 : activeGridColumns;

  const {
    helpDialogOpen,
    setHelpDialogOpen,
    deleteDialogOpen,
    setDeleteDialogOpen,
    isBulkDelete,
    deleteCount,
    confirmDelete,
    isDeletePending,
  } = useBookmarkKeyboardNavigation({
    bookmarks,
    columns: navColumns,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  });

  return (
    <>
      <KeyboardShortcutsDialog
        open={helpDialogOpen}
        setOpen={setHelpDialogOpen}
      />

      {includeDeleteDialog && deleteDialogOpen && (
        <ActionConfirmingDialog
          open={deleteDialogOpen}
          setOpen={setDeleteDialogOpen}
          title={t("dialogs.bookmarks.delete_confirmation_title")}
          description={
            isBulkDelete
              ? t("dialogs.bookmarks.bulk_delete_confirmation_description", {
                  count: deleteCount,
                })
              : t("dialogs.bookmarks.delete_confirmation_description")
          }
          actionButton={() => (
            <ActionButton
              type="button"
              variant="destructive"
              loading={isDeletePending}
              onClick={confirmDelete}
            >
              {t("actions.delete")}
            </ActionButton>
          )}
        />
      )}
    </>
  );
}

export default function BookmarksGrid({
  bookmarks,
  shownBookmarks = bookmarks,
  hasNextPage = false,
  fetchNextPage = () => ({}),
  isFetchingNextPage = false,
  showEditorCard = false,
  isSearch = false,
}: {
  bookmarks: ZBookmark[];
  // The bookmarks, along with the ones still fading out
  shownBookmarks?: ZBookmark[];
  showEditorCard?: boolean;
  isSearch?: boolean;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage?: () => void;
}) {
  const { t } = useTranslation();
  const layout = useBookmarkLayout();
  const gridColumns = useGridColumns();
  const setVisibleBookmarks = useBulkActionsStore(
    (state) => state.setVisibleBookmarks,
  );
  const setListContext = useBulkActionsStore((state) => state.setListContext);
  const setInBookmarkGrid = useInBookmarkGridStore(
    (state) => state.setInBookmarkGrid,
  );
  const gridQuery = useBookmarkGridContext();
  const withinListContext = useBookmarkListContext();
  const breakpointConfig = useMemo(
    () => getBreakpointConfig(gridColumns),
    [gridColumns],
  );
  const { ref: loadMoreRef, inView: loadMoreButtonInView } = useInView();

  const isListLayout = layout === "list" || layout === "compact";

  useEffect(() => {
    setVisibleBookmarks(bookmarks);
    setListContext(withinListContext);

    return () => {
      setVisibleBookmarks([]);
      setListContext(undefined);
    };
  }, [bookmarks, setListContext, setVisibleBookmarks, withinListContext]);

  useEffect(() => {
    setInBookmarkGrid(true, gridQuery);
    return () => {
      setInBookmarkGrid(false);
    };
  }, [setInBookmarkGrid, gridQuery]);

  useEffect(() => {
    if (loadMoreButtonInView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, loadMoreButtonInView]);

  // Archiving all the loaded ones leaves none until the next page is there
  if (shownBookmarks.length == 0 && !hasNextPage && !showEditorCard) {
    return (
      <>
        <NoBookmarksBanner isSearch={isSearch} />
        <BookmarkGridKeyboardController
          bookmarks={bookmarks}
          isListLayout={isListLayout}
          gridColumns={gridColumns}
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          fetchNextPage={fetchNextPage}
          includeDeleteDialog={false}
        />
      </>
    );
  }

  const indexes = new Map(bookmarks.map((b, index) => [b.id, index]));
  const children = [
    showEditorCard && (
      <StyledBookmarkCard key={"editor"}>
        <EditorCard />
      </StyledBookmarkCard>
    ),
    ...shownBookmarks.map((bookmark) => (
      <BookmarkGridItem
        key={bookmark.id}
        bookmark={bookmark}
        index={indexes.get(bookmark.id)}
      />
    )),
  ];
  return (
    <>
      {bookmarkLayoutSwitch(layout, {
        masonry: (
          <Masonry
            className="-ml-4 flex w-auto"
            columnClassName="pl-4 [container-type:inline-size]"
            breakpointCols={breakpointConfig}
          >
            {children}
          </Masonry>
        ),
        grid: (
          <Masonry
            className="-ml-4 flex w-auto"
            columnClassName="pl-4 [container-type:inline-size]"
            breakpointCols={breakpointConfig}
          >
            {children}
          </Masonry>
        ),
        list: <div className="grid grid-cols-1">{children}</div>,
        compact: <div className="grid grid-cols-1">{children}</div>,
      })}
      {hasNextPage && (
        <div className="flex justify-center">
          <ActionButton
            ref={loadMoreRef}
            ignoreDemoMode={true}
            loading={isFetchingNextPage}
            onClick={() => fetchNextPage()}
            variant="ghost"
          >
            {t("actions.load_more")}
          </ActionButton>
        </div>
      )}

      <BookmarkGridKeyboardController
        bookmarks={bookmarks}
        isListLayout={isListLayout}
        gridColumns={gridColumns}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        includeDeleteDialog={true}
      />
    </>
  );
}
