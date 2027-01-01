import type { Metadata } from "next";
import WebhookSettings from "@/components/settings/WebhookSettings";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.webhooks.webhooks")} | Karakeep`,
  };
}

export default function WebhookSettingsPage() {
  return <WebhookSettings />;
}
