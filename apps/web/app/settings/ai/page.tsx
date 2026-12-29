import type { Metadata } from "next";
import AISettings from "@/components/settings/AISettings";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.ai.ai_settings")} | Karakeep`,
  };
}

export default function AISettingsPage() {
  return <AISettings />;
}
