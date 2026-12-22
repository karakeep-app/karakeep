import type { Metadata } from "next";
import BasicStats from "@/components/admin/BasicStats";
import ServiceConnections from "@/components/admin/ServiceConnections";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("admin.admin_settings")} | Karakeep`,
  };
}

export default function AdminOverviewPage() {
  return (
    <div className="flex flex-col gap-6">
      <BasicStats />
      <ServiceConnections />
    </div>
  );
}
