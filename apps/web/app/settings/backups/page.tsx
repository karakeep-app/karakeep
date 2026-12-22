import type { Metadata } from "next";
import BackupSettings from "@/components/settings/BackupSettings";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.backups.page_title")} | Karakeep`,
  };
}

export default async function BackupsPage() {
  const { t } = await getServerTranslation();
  return (
    <SettingsPage
      title={t("settings.backups.page_title")}
      description={t("settings.backups.page_description")}
    >
      <BackupSettings />
    </SettingsPage>
  );
}
