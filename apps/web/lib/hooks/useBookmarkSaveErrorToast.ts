import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { toast as sonnerToast } from "sonner";

import {
  canPurchaseFromWeb,
  useResolveBookmarkLimit,
} from "@karakeep/shared-react/hooks/bookmark-limit";

/** Explains why a bookmark couldn't be saved, offering to upgrade if it helps. */
export function useBookmarkSaveErrorToast() {
  const { t } = useTranslation();
  const router = useRouter();
  const resolveBookmarkLimit = useResolveBookmarkLimit(canPurchaseFromWeb);

  return async (error: unknown, fallbackMessage: string) => {
    const limit = await resolveBookmarkLimit(error);
    if (!limit) {
      toast({ description: fallbackMessage, variant: "destructive" });
      return;
    }
    sonnerToast.error(
      limit.canUpgrade
        ? t("bookmark_limit.free_used", { count: limit.quota })
        : t("bookmark_limit.reached", { quota: limit.quota }),
      {
        // Saving several at once fails for each of them.
        id: "bookmark-limit",
        duration: 10_000,
        action: limit.canUpgrade
          ? {
              label: t("bookmark_limit.upgrade"),
              onClick: () => router.push("/settings/subscription"),
            }
          : undefined,
      },
    );
  };
}
