import type { Metadata } from "next";
import ImportExport from "@/components/settings/ImportExport";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.import.import_export")} | Karakeep`,
  };
}

export default function ImportSettingsPage() {
  return <ImportExport />;
}
