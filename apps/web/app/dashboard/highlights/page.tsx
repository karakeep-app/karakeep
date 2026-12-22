import type { Metadata } from "next";
import AllHighlights from "@/components/dashboard/highlights/AllHighlights";
import { PageHeader } from "@/components/ui/page-header";
import { getServerTranslation } from "@/lib/i18n/server";
import { api } from "@/server/api/client";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("common.highlights")} | Karakeep`,
  };
}

export default async function HighlightsPage() {
  const { t } = await getServerTranslation();
  const highlights = await api.highlights.getAll({});
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("common.highlights")} />
      <AllHighlights highlights={highlights} />
    </div>
  );
}
