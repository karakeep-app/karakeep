import type { Metadata } from "next";
import BookmarkDebugger from "@/components/admin/BookmarkDebugger";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("admin.admin_tools.admin_tools")} | Karakeep`,
  };
}

export default function AdminToolsPage() {
  return (
    <div className="flex flex-col gap-6">
      <BookmarkDebugger />
    </div>
  );
}
