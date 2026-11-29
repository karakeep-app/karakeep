import { useEffect } from "react";
import { useTranslation } from "@/lib/i18n/hooks";
import { getOfflineLibraryScope } from "@/lib/offlineLibrary";
import { flushPendingLinks, usePendingLinkCount } from "@/lib/pendingLinks";
import useAppSettings from "@/lib/settings";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useQueryClient } from "@tanstack/react-query";
import { toast as sonnerToast } from "sonner-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

/** Sends links saved while offline as soon as the server answers again. */
export function PendingLinksSync() {
  const status = useConnectionStatus();
  const { settings } = useAppSettings();
  const scope = getOfflineLibraryScope(settings);
  const hasPending = usePendingLinkCount(scope) > 0;
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  useEffect(() => {
    if (status !== "online" || !hasPending || !settings.apiKey) {
      return;
    }
    void flushPendingLinks(settings).then((saved) => {
      if (saved === 0) {
        return;
      }
      queryClient.invalidateQueries(api.bookmarks.getBookmarks.pathFilter());
      queryClient.invalidateQueries(api.bookmarks.searchBookmarks.pathFilter());
      queryClient.invalidateQueries(api.lists.stats.pathFilter());
      sonnerToast.success(t("pending_links.flushed", { count: saved }));
    });
  }, [status, hasPending, scope]);

  return null;
}
