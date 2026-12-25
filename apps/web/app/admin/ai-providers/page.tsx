import type { Metadata } from "next";
import AiProvidersSection from "@/components/admin/AiProvidersSection";
import { getServerTranslation } from "@/lib/i18n/server";
import { getQueryClient, serverTrpc } from "@/server/api/trpc";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("admin.ai_providers.ai_providers")} | Karakeep`,
  };
}

export default async function AdminAiProvidersPage() {
  const queryClient = getQueryClient();
  await Promise.all([
    queryClient.prefetchQuery(
      serverTrpc.aiProviders.listProviders.queryOptions(),
    ),
    queryClient.prefetchQuery(
      serverTrpc.aiProviders.listTaskAssignments.queryOptions(),
    ),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AiProvidersSection />
    </HydrationBoundary>
  );
}
