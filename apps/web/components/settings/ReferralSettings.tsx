"use client";

import { useState } from "react";
import { toast } from "@/components/ui/sonner";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Gift } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Skeleton } from "../ui/skeleton";
import { SettingsSection } from "./SettingsPage";

export default function ReferralSettings() {
  const api = useTRPC();
  const { t } = useTranslation();
  const clientConfig = useClientConfig();
  const [copied, setCopied] = useState(false);

  const { data: overview, isLoading } = useQuery({
    ...api.referrals.getOverview.queryOptions(),
    enabled: clientConfig.referrals.enabled,
  });

  if (!clientConfig.referrals.enabled) {
    return null;
  }

  const handleCopy = async (shareUrl: string) => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast({
        description: t("settings.subscription.referrals.link_copied"),
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({
        description: t("common.something_went_wrong"),
        variant: "destructive",
      });
    }
  };

  const getIneligibleMessage = (
    reason: NonNullable<typeof overview>["ineligibleReason"],
  ) => {
    switch (reason) {
      case "in_app_subscription":
        return t("settings.subscription.referrals.ineligible_in_app");
      case "custom_tier":
        return t("settings.subscription.referrals.ineligible_custom_tier");
      case "payment_failed":
        return t("settings.subscription.referrals.ineligible_payment_failed");
      case "canceled_subscription":
        return t("settings.subscription.referrals.ineligible_canceled");
      default:
        return t("settings.subscription.referrals.ineligible_free");
    }
  };

  const description = overview?.enabled
    ? t("settings.subscription.referrals.description", {
        days: overview.holdDays,
      })
    : t("settings.subscription.referrals.description_short");

  return (
    <SettingsSection
      title={t("settings.subscription.referrals.title")}
      description={description}
    >
      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        </div>
      ) : !overview || !overview.enabled ? null : (
        <div className="space-y-6">
          {overview.eligible && overview.shareUrl ? (
            <div className="space-y-2">
              <label
                htmlFor="referral-share-url"
                className="text-sm font-medium"
              >
                {t("settings.subscription.referrals.your_link")}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="referral-share-url"
                  value={overview.shareUrl}
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-sm"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleCopy(overview.shareUrl!)}
                  className="shrink-0"
                >
                  {copied ? (
                    <Check className="mr-2 size-4 text-green-600 dark:text-green-400" />
                  ) : (
                    <Copy className="mr-2 size-4" />
                  )}
                  {copied
                    ? t("settings.subscription.referrals.copied")
                    : t("settings.subscription.referrals.copy_link")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
              <Gift className="mt-0.5 size-4 shrink-0" />
              <p>{getIneligibleMessage(overview.ineligibleReason)}</p>
            </div>
          )}

          {(overview.eligible ||
            overview.freeMonthsEarned > 0 ||
            overview.pendingCount > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border p-4">
                <div className="text-xs text-muted-foreground">
                  {t("settings.subscription.referrals.free_months_earned")}
                </div>
                <div className="mt-1 text-2xl font-semibold">
                  {overview.freeMonthsEarned}
                </div>
              </div>
              <div className="rounded-lg border p-4">
                <div className="text-xs text-muted-foreground">
                  {t("settings.subscription.referrals.pending_referrals")}
                </div>
                <div className="mt-1 text-2xl font-semibold">
                  {overview.pendingCount}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
