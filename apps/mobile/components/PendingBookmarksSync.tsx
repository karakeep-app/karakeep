import { useEffect } from "react";
import { useTranslation } from "@/lib/i18n/hooks";
import { getOfflineLibraryScope } from "@/lib/offlineLibrary";
import {
  flushPendingBookmarks,
  getPendingBookmarks,
  usePendingBookmarkCount,
} from "@/lib/pendingBookmarks";
import useAppSettings from "@/lib/settings";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useQueryClient } from "@tanstack/react-query";
import { toast as sonnerToast } from "sonner-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

// Long enough to clear the server's per-minute rate limit on new bookmarks.
const RETRY_DELAY = 60_000;

/** Sends links and notes saved while offline as soon as the server answers. */
export function PendingBookmarksSync() {
  const status = useConnectionStatus();
  const { settings } = useAppSettings();
  const scope = getOfflineLibraryScope(settings);
  const hasPending = usePendingBookmarkCount(scope) > 0;
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();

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
