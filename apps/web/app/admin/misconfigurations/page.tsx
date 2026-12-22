import type { Metadata } from "next";
import Misconfigurations from "@/components/admin/Misconfigurations";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("admin.misconfigurations.title")} | Karakeep`,
  };
}

export default function MisconfigurationsPage() {
  return <Misconfigurations />;
}
