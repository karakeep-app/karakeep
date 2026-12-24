import type { Metadata } from "next";
import { redirect } from "next/navigation";
import ConnectedApps from "@/components/settings/ConnectedApps";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { getServerTranslation } from "@/lib/i18n/server";

import serverConfig from "@karakeep/shared/config";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.connected_apps.connected_apps")} | Karakeep`,
  };
}

export default async function ConnectedAppsPage() {
  if (!serverConfig.auth.oauthServer.enabled) {
    redirect("/settings");
  }

  const { t } = await getServerTranslation();
  return (
    <SettingsPage
      title={t("settings.connected_apps.connected_apps")}
      description={t("settings.connected_apps.page_description")}
    >
      <ConnectedApps />
    </SettingsPage>
  );
}
