import { redirect } from "next/navigation";
import { SectionMobileBar } from "@/components/settings/SectionNav";
import SectionSidebar from "@/components/settings/SectionSidebar";
import { settingsNavGroups } from "@/components/settings/settingsNav";
import SidebarLayout from "@/components/shared/sidebar/SidebarLayout";
import { getServerTranslation } from "@/lib/i18n/server";
import { ReaderSettingsProvider } from "@/lib/readerSettings";
import { UserSettingsContextProvider } from "@/lib/userSettings";
import { api, getCachedClientConfig } from "@/server/api/client";
import { getServerAuthSession } from "@/server/auth";
import { TRPCError } from "@trpc/server";

import { tryCatch } from "@karakeep/shared/tryCatch";

export default async function SettingsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getServerAuthSession();
  if (!session) {
    redirect("/");
  }

  const { t } = await getServerTranslation();
  const userSettings = await tryCatch(api.users.settings());
  const clientConfig = await getCachedClientConfig();

  if (userSettings.error) {
    if (userSettings.error instanceof TRPCError) {
      if (
        userSettings.error.code === "NOT_FOUND" ||
        userSettings.error.code === "UNAUTHORIZED"
      ) {
        redirect("/logout");
      }
    }
    throw userSettings.error;
  }

  return (
    <UserSettingsContextProvider userSettings={userSettings.data}>
      <ReaderSettingsProvider>
        <SidebarLayout
          sidebar={
            <SectionSidebar
              groups={settingsNavGroups(t, clientConfig.inference.isConfigured)}
            />
          }
          mobileSidebar={null}
        >
          <SectionMobileBar
            indexPath="/settings"
            indexLabel={t("settings.user_settings")}
            backToAppLabel={t("settings.back_to_app")}
          />
          {children}
        </SidebarLayout>
      </ReaderSettingsProvider>
    </UserSettingsContextProvider>
  );
}
