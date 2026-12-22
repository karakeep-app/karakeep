import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SettingsPage } from "@/components/settings/SettingsPage";
import ReferralSettings from "@/components/settings/ReferralSettings";
import SubscriptionSettings from "@/components/settings/SubscriptionSettings";
import { QuotaProgress } from "@/components/subscription/QuotaProgress";
import { getServerTranslation } from "@/lib/i18n/server";

import serverConfig from "@karakeep/shared/config";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.subscription.subscription")} | Karakeep`,
  };
}

export default async function SubscriptionPage() {
  if (
    !serverConfig.stripe.isConfigured &&
    !serverConfig.revenueCat.isConfigured
  ) {
    redirect("/settings");
  }

  const { t } = await getServerTranslation();

  return (
    <SettingsPage
      title={t("settings.subscription.subscription")}
      description={t("settings.subscription.manage_subscription")}
    >
      <SubscriptionSettings />
      {serverConfig.referrals.enabled && <ReferralSettings />}
      <QuotaProgress />
    </SettingsPage>
  );
}
