import type { Metadata } from "next";
import ReadingSettings from "@/components/settings/ReadingSettings";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.reading.title")} | Karakeep`,
  };
}

export default async function ReadingPage() {
  const { t } = await getServerTranslation();
  return (
    <SettingsPage
      title={t("settings.reading.title")}
      description={t("settings.info.reader_settings.description")}
    >
      <ReadingSettings />
    </SettingsPage>
  );
}
