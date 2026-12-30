import { useMemo } from "react";
import { useMutationState, useQueryClient } from "@tanstack/react-query";

import type {
  ZBookmark,
  ZGetBookmarksRequest,
  ZGetBookmarksResponse,
  ZUpdateBookmarksRequest,
} from "@karakeep/shared/types/bookmarks";

import { useTRPC } from "../trpc";
import { useUpdateBookmarkOptions } from "./bookmarks";

type BookmarkUpdate = Pick<
  ZUpdateBookmarksRequest,
  "bookmarkId" | "archived" | "favourited"
>;

// Tells these updates apart from the ones that wait for the server, like bulk
// actions.
const OPTIMISTIC_META = { optimisticBookmark: true };

function applyUpdates(bookmark: ZBookmark, updates: BookmarkUpdate[]) {
  return updates.reduce(
    (b, { bookmarkId, archived = b.archived, favourited = b.favourited }) =>
      b.id !== bookmarkId ||
      (b.archived === archived && b.favourited === favourited)
        ? b
        : { ...b, archived, favourited },
    bookmark,
  );
}

/**
 * Archives or favourites a bookmark, showing it before the server confirms it.
 *
 * Nothing is written to the cache until then. useOptimisticBookmarks applies the
 * pending updates on top of it instead, so a refetch landing in the meantime
 * can't undo them, and one that fails goes away by itself.
 */
export function useOptimisticUpdateBookmark(
  opts?: Pick<
    NonNullable<Parameters<typeof useUpdateBookmarkOptions>[0]>,
    "onSuccess" | "onError"
  >,
) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const options = useUpdateBookmarkOptions({
    ...opts,
    meta: OPTIMISTIC_META,
    // Offline, fail rather than show an update that may never be sent.
    networkMode: "always",
    onSuccess: async (res, req, meta, context) => {
      // The update stops being pending after this, so the cache takes over
      // until the refetch. Fetches from before the update would revert it.
      const lists = [
        api.bookmarks.getBookmarks.pathFilter(),
        api.bookmarks.searchBookmarks.pathFilter(),
      ];
      const bookmark = api.bookmarks.getBookmark.queryFilter({
        bookmarkId: req.bookmarkId,
      });
      await Promise.all([
        ...lists.map((f) => queryClient.cancelQueries(f)),
        // If it's on screen, useUpdateBookmarkOptions already restarted it.
        queryClient.cancelQueries({ ...bookmark, type: "inactive" }),
      ]);

      const updatePage = <T extends Pick<ZGetBookmarksResponse, "bookmarks">>(
        page: T,
      ): T => ({
        ...page,
        bookmarks: page.bookmarks.map((b) => applyUpdates(b, [req])),
      });
      for (const filter of lists) {
        queryClient.setQueriesData<
          ZGetBookmarksResponse | { pages: ZGetBookmarksResponse[] }
        >(filter, (data) => {
          const pages = !data ? [] : "pages" in data ? data.pages : [data];
          const isListed = pages.some((p) =>
            p.bookmarks.some((b) => b.id === req.bookmarkId),
          );
          // Setting the same data would still mark the list as updated, and
          // the mobile app stores updated lists on the device again.
          if (!data || !isListed) {
            return undefined;
          }
          return "pages" in data
            ? { ...data, pages: data.pages.map(updatePage) }
            : updatePage(data);
        });
      }
      queryClient.setQueriesData<ZBookmark>(
        bookmark,
        (data) => data && applyUpdates(data, [req]),
      );
      // Setting the data marked it as fresh, but it's still due a refetch.
      queryClient.invalidateQueries({ ...bookmark, refetchType: "none" });
      return opts?.onSuccess?.(res, req, meta, context);
    },
  });
  return {
    mutate: (update: BookmarkUpdate) => {
      // useMutation has one scope for all its updates. This needs one for each
      // bookmark, so that quickly toggling one ends on the last tap.
      queryClient
        .getMutationCache()
        .build(queryClient, {
          ...options,
          scope: { id: `bookmark-${update.bookmarkId}` },
        })
        .execute(update)
        // Handled by onError
        .catch(() => undefined);
    },
  };
}

function usePendingUpdates(bookmarkId?: string) {
  const api = useTRPC();
  return useMutationState({
    filters: {
      mutationKey: api.bookmarks.updateBookmark.mutationKey(),
      status: "pending",
      predicate: (m) =>
        m.meta?.optimisticBookmark === true &&
        (bookmarkId === undefined ||
          (m.state.variables as BookmarkUpdate).bookmarkId === bookmarkId),
    },
    select: (m) => m.state.variables as BookmarkUpdate,
  });
}

/** The bookmarks as they'll be once the pending optimistic updates are through. */
export function useOptimisticBookmarks(bookmarks: ZBookmark[]) {
  const updates = usePendingUpdates();
  return useMemo(
    () => bookmarks.map((b) => applyUpdates(b, updates)),
    [bookmarks, updates],
  );
}

export function useOptimisticBookmark<T extends ZBookmark | undefined>(
  bookmark: T,
) {
  // Only its own updates, so that archiving one card doesn't render them all.
  const updates = usePendingUpdates(bookmark?.id ?? "");
  return useMemo(
    () => (bookmark ? (applyUpdates(bookmark, updates) as T) : bookmark),
    [bookmark, updates],
  );
}

/** Whether a page showing the results of this query still shows the bookmark. */
export function staysOnPage(
  bookmark: ZBookmark,
  query: Pick<ZGetBookmarksRequest, "archived" | "favourited">,
) {
  return (
    (query.archived === undefined || bookmark.archived === query.archived) &&
    (query.favourited === undefined || bookmark.favourited === query.favourited)
  );
}
