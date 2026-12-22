import type { Metadata } from "next";
import React from "react";
import Bookmarks from "@/components/dashboard/bookmarks/Bookmarks";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("common.home")} | Karakeep`,
  };
}

export default async function DashboardPage() {
  return (
    <div>
      <Bookmarks query={{ archived: false }} showEditorCard={true} />
    </div>
  );
}
