import type { Metadata } from "next";
import TTSSettings from "@/components/settings/TTSSettings";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.tts.tts_settings")} | Karakeep`,
  };
}

export default function TTSSettingsPage() {
  return <TTSSettings />;
}
