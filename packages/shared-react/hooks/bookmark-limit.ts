import { useQueryClient } from "@tanstack/react-query";

import type { ZClientConfig } from "@karakeep/shared/types/config";

import { useTRPC } from "../trpc";

export interface BookmarkLimit {
  quota: number;
  canUpgrade: boolean;
}

/**
 * The user's bookmark quota if that's what `error` is about. Servers that
 * predate the field give null, which leaves callers with the error's message.
 */
export function getExceededBookmarkQuota(error: unknown): number | null {
  const data = (error as { data?: { bookmarkQuota?: unknown } } | null)?.data;
  return typeof data?.bookmarkQuota === "number" ? data.bookmarkQuota : null;
}

/** Whether a server's /settings/subscription page can lead to a purchase. */
export function canPurchaseFromWeb({ stripe, revenueCat }: ZClientConfig) {
  return (
    stripe.isConfigured ||
    // The page then points to the mobile app.
    (revenueCat.isConfigured && revenueCat.purchasePlatforms.length > 0)
  );
}

/**
 * Resolves an error from saving a bookmark to the limit the user has reached,
 * or to null if it's about something else.
 *
 * `canPurchase` says whether this client can lead to a purchase on a server
 * with the given config.
 */
export function useResolveBookmarkLimit(
  canPurchase: (config: ZClientConfig) => boolean,
) {
  const api = useTRPC();
  const queryClient = useQueryClient();

  return async (error: unknown): Promise<BookmarkLimit | null> => {
    const quota = getExceededBookmarkQuota(error);
    if (quota === null) {
      return null;
    }
    // Fails when offline instead of waiting to be back online, which would hold
    // back the message.
    const networkMode = "always";
    try {
      const [config, { tier }] = await Promise.all([
        queryClient.fetchQuery(
          api.config.clientConfig.queryOptions(undefined, { networkMode }),
        ),
        queryClient.fetchQuery(
          api.subscriptions.getSubscriptionStatus.queryOptions(undefined, {
            // They may have upgraded since it was last fetched.
            staleTime: 0,
            networkMode,
          }),
        ),
      ]);
      return { quota, canUpgrade: tier === "free" && canPurchase(config) };
    } catch {
      return { quota, canUpgrade: false };
    }
  };
}
