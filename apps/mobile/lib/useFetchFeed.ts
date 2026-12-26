import { useToast } from "@/components/ui/Toast";
import { useTranslation } from "@/lib/i18n/hooks";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

const FETCH_POLL_INTERVAL_MS = 2000;
const FETCH_POLL_ATTEMPTS = 30;

/**
 * Fetches a feed now and reports the result in a toast, even if the screen that
 * started it was left. Callers decide how to show a failure to start the fetch.
 */
export function useFetchFeed() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { toast } = useToast();

  // The server only queues the fetch, so check back until a newer one is
  // recorded. Gives up quietly if that takes too long or the feed is gone.
  const waitForFetch = async (
    feedId: string,
    previousFetchAt?: Date | null,
  ) => {
    for (let attempt = 0; attempt < FETCH_POLL_ATTEMPTS; attempt++) {
      await new Promise((resolve) =>
        setTimeout(resolve, FETCH_POLL_INTERVAL_MS),
      );
      const latest = await queryClient
        .fetchQuery(api.feeds.get.queryOptions({ feedId }, { staleTime: 0 }))
        .catch(() => null);
      if (!latest) return;
      if (latest.lastFetchedAt?.getTime() === previousFetchAt?.getTime()) {
        continue;
      }
      void queryClient.invalidateQueries(api.feeds.list.pathFilter());
      if (latest.lastFetchedStatus === "failure") {
        toast({
          message: t("settings.feeds_fetch_failed", { name: latest.name }),
          variant: "destructive",
        });
        return;
      }
      void queryClient.invalidateQueries(
        api.bookmarks.getBookmarks.pathFilter(),
      );
      toast({
        message: t("settings.feeds_fetch_done", { name: latest.name }),
        variant: "success",
        showProgress: false,
      });
      return;
    }
  };

  return useMutation(
    api.feeds.fetchNow.mutationOptions({
      // Ask the server, since the cached feed may predate an hourly fetch, which
      // would then pass for this one.
      onMutate: async ({ feedId }) => {
        const feed = await queryClient.fetchQuery(
          api.feeds.get.queryOptions({ feedId }, { staleTime: 0 }),
        );
        return feed.lastFetchedAt;
      },
      onSuccess: (_, { feedId }, previousFetchAt) =>
        waitForFetch(feedId, previousFetchAt),
    }),
  );
}
