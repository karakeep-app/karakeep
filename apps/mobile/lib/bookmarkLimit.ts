import { useResolveBookmarkLimit } from "@karakeep/shared-react/hooks/bookmark-limit";

import { useSharedTranslation } from "./i18n/hooks";
import { canPurchaseInApp } from "./purchases";

export interface BookmarkLimitError {
  message: string;
  canUpgrade: boolean;
}

/**
 * Explains an error from saving a bookmark if it's about the bookmark limit,
 * and resolves to null otherwise.
 *
 * Where the app can't sell subscriptions, the message must not hint at paying
 * elsewhere, which the App Store doesn't allow.
 */
export function useBookmarkLimitError() {
  const { t } = useSharedTranslation();
  const resolveBookmarkLimit = useResolveBookmarkLimit(canPurchaseInApp);

  return async (error: unknown): Promise<BookmarkLimitError | null> => {
    const limit = await resolveBookmarkLimit(error);
    if (!limit) {
      return null;
    }
    return {
      message: limit.canUpgrade
        ? t("bookmark_limit.free_used", { count: limit.quota })
        : t("bookmark_limit.reached", { quota: limit.quota }),
      canUpgrade: limit.canUpgrade,
    };
  };
}
