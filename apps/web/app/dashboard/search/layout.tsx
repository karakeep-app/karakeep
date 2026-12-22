import type { Metadata } from "next";
import { getServerTranslation } from "@/lib/i18n/server";

// The page is a client component, so its title is set here.
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("common.search")} | Karakeep`,
  };
}

export default function SearchLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
