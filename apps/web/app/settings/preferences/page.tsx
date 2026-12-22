import type { Metadata } from "next";
import { SettingsPage } from "@/components/settings/SettingsPage";
import UserOptions from "@/components/settings/UserOptions";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.preferences.title")} | Karakeep`,
  };
}

export default async function PreferencesPage() {
  const { t } = await getServerTranslation();
  return (
    <SettingsPage
      title={t("settings.preferences.title")}
      description={t("settings.preferences.description")}
    >
      <UserOptions />
    </SettingsPage>
  );
}
