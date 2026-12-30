"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import UploadDropzone from "@/components/dashboard/UploadDropzone";
import { useNewItemTargetStore } from "@/lib/store/useNewItemTargetStore";
import {
  useBookmarkDisplaySettings,
  useSortOrder,
} from "@/lib/userLocalSettings/UserLocalSettingsProvider";
import { useInfiniteQuery } from "@tanstack/react-query";

import type {
  ZBookmark,
  ZGetBookmarksRequest,
  ZGetBookmarksResponse,
} from "@karakeep/shared/types/bookmarks";
import { BookmarkGridContextProvider } from "@karakeep/shared-react/hooks/bookmark-grid-context";
import {
  staysOnPage,
  useOptimisticBookmarks,
} from "@karakeep/shared-react/hooks/optimistic-bookmarks";
import { useTRPC } from "@karakeep/shared-react/trpc";

import BookmarksGrid from "./BookmarksGrid";

const FADE_OUT_MS = 150;

/**
 * Splits off the bookmarks that no longer belong on the page, like the ones just
 * archived from the homepage, and keeps showing them until they've faded out.
 */
function useLeavingBookmarks(
  bookmarks: ZBookmark[],
  query: Pick<ZGetBookmarksRequest, "archived" | "favourited">,
) {
  const { archived, favourited } = query;
  const staying = useMemo(
    () => bookmarks.filter((b) => staysOnPage(b, { archived, favourited })),
    [bookmarks, archived, favourited],
  );

  const leavingIds = bookmarks
    .filter((b) => !staysOnPage(b, query))
    .map((b) => b.id)
    .join();
  const [fadedOutIds, setFadedOutIds] = useState("");
  useEffect(() => {
    // Not cleared, as another one leaving shouldn't hold up the earlier ones.
    setTimeout(() => setFadedOutIds(leavingIds), FADE_OUT_MS);
  }, [leavingIds]);

  return {
    staying,
    shown: bookmarks.filter(
      (b) => staysOnPage(b, query) || !fadedOutIds.split(",").includes(b.id),
    ),
  };
}

export default function UpdatableBookmarksGrid({
  query,
  bookmarks: initialBookmarks,
  showEditorCard = false,
}: {
  query: Omit<ZGetBookmarksRequest, "sortOrder" | "includeContent">; // Sort order comes from user local settings
  bookmarks: ZGetBookmarksResponse;
  showEditorCard?: boolean;
  itemsPerPage?: number;
}) {
  const api = useTRPC();
  const { showNewItemCard } = useBookmarkDisplaySettings();
  const sortOrder = useSortOrder();

  const finalQuery = useMemo(
    () => ({ ...query, sortOrder, includeContent: false }),
    [query, sortOrder],
  );

  // When the new item card isn't shown inline, the header shows a button that
  // opens the editor instead. Tell it which grid new bookmarks belong to.
  const setNewItemTarget = useNewItemTargetStore((state) => state.setQuery);
  const clearNewItemTarget = useNewItemTargetStore((state) => state.clearQuery);
  useEffect(() => {
    if (!showEditorCard) {
      return;
    }
    setNewItemTarget(finalQuery);
    return () => clearNewItemTarget(finalQuery);
  }, [showEditorCard, finalQuery, setNewItemTarget, clearNewItemTarget]);

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, refetch } =
    useInfiniteQuery(
      api.bookmarks.getBookmarks.infiniteQueryOptions(
        { ...finalQuery, useCursorV2: true },
        {
          initialData: () => ({
            pages: [initialBookmarks],
            pageParams: [query.cursor ?? null],
          }),
          initialCursor: null,
          getNextPageParam: (lastPage) => lastPage.nextCursor,
          refetchOnMount: true,
        },
      ),
    );

  // The server rendered the first page in this order already.
  const renderedSortOrder = useRef(sortOrder);
  useEffect(() => {
    if (renderedSortOrder.current === sortOrder) {
      return;
    }
    renderedSortOrder.current = sortOrder;
    refetch();
  }, [sortOrder, refetch]);

  const bookmarks = useOptimisticBookmarks(
    useMemo(() => data.pages.flatMap((b) => b.bookmarks), [data]),
  );
  const { staying, shown } = useLeavingBookmarks(bookmarks, finalQuery);

  const grid = (
    <BookmarksGrid
      bookmarks={staying}
      shownBookmarks={shown}
      hasNextPage={hasNextPage}
      fetchNextPage={fetchNextPage}
      isFetchingNextPage={isFetchingNextPage}
      showEditorCard={showEditorCard && showNewItemCard}
    />
  );

  return (
    <BookmarkGridContextProvider query={finalQuery}>
      {showEditorCard ? <UploadDropzone>{grid}</UploadDropzone> : grid}
    </BookmarkGridContextProvider>
  );
}
