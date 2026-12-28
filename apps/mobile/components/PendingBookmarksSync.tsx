import { useEffect } from "react";
import { AppState } from "react-native";
import { useTranslation } from "@/lib/i18n/hooks";
import { getOfflineLibraryScope } from "@/lib/offlineLibrary";
import {
  flushPendingBookmarks,
  getPendingBookmarks,
  queuePendingBookmark,
  usePendingBookmarkCount,
} from "@/lib/pendingBookmarks";
import useAppSettings from "@/lib/settings";
import { takeQueuedShares, takeShareExtensionUse } from "@/lib/shareExtension";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useIsRestoring, useQueryClient } from "@tanstack/react-query";
import { toast as sonnerToast } from "sonner-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

// Long enough to clear the server's per-minute rate limit on new bookmarks.
const RETRY_DELAY = 60_000;

/** Sends links and notes saved while offline as soon as the server answers. */
export function PendingBookmarksSync() {
  const status = useConnectionStatus();
  const { settings, setSettings } = useAppSettings();
  const scope = getOfflineLibraryScope(settings);
  const hasPending = usePendingBookmarkCount(scope) > 0;
  const api = useTRPC();
  const queryClient = useQueryClient();
  const isRestoring = useIsRestoring();
  const { t } = useTranslation();

  // Pick up what the iOS share extension left while the app was in the
  // background.
  useEffect(() => {
    // Restoring the cache would undo the refresh below.
    if (!settings.apiKey || isRestoring) {
      return;
    }
    const sync = () => {
      takeQueuedShares(settings, (share, savedAt) =>
        queuePendingBookmark(settings, share, savedAt),
      );
      if (takeShareExtensionUse()) {
        void queryClient.invalidateQueries(api.bookmarks.pathFilter());
        void queryClient.invalidateQueries(api.lists.pathFilter());
        void queryClient.invalidateQueries(api.tags.pathFilter());
        if (!settings.shareSheetTipSeen) {
          void setSettings({ ...settings, shareSheetTipSeen: true });
        }
      }
    };
    sync();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        sync();
      }
    });
    return () => subscription.remove();
  }, [api, isRestoring, queryClient, settings, setSettings]);

  useEffect(() => {
    if (status !== "online" || !hasPending || !settings.apiKey) {
      return;
    }
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      void flushPendingBookmarks(settings).then((saved) => {
        if (!active) {
          return;
        }
        if (saved > 0) {
          queryClient.invalidateQueries(
            api.bookmarks.getBookmarks.pathFilter(),
          );
          queryClient.invalidateQueries(
            api.bookmarks.searchBookmarks.pathFilter(),
          );
          queryClient.invalidateQueries(api.lists.stats.pathFilter());
          sonnerToast.success(t("pending_bookmarks.flushed", { count: saved }));
        }
        // Whatever stopped this pass (a timeout, rate limiting, a server
        // error, or a request still in flight from before a reconnect) can
        // leave the status online, so nothing else would try again.
        if (getPendingBookmarks(scope).length > 0) {
          retry = setTimeout(flush, RETRY_DELAY);
        }
      });
    };
    flush();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [status, hasPending, scope]);

  return null;
}
