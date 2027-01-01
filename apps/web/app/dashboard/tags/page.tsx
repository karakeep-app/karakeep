import type { Metadata } from "next";
import AllTagsView from "@/components/dashboard/tags/AllTagsView";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("tags.all_tags")} | Karakeep`,
  };
}

export default async function TagsPage() {
  return <AllTagsView />;
}
