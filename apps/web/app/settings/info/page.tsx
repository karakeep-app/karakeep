import type { Metadata } from "next";
import { ChangePassword } from "@/components/settings/ChangePassword";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { SettingsPage } from "@/components/settings/SettingsPage";
import UserDetails from "@/components/settings/UserDetails";
import { getServerTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation();
  return {
    title: `${t("settings.info.user_info")} | Karakeep`,
  };
}

export default async function InfoPage() {
  const { t } = await getServerTranslation();
  return (
    <SettingsPage
      title={t("settings.info.user_info")}
      description={t("settings.info.page_description")}
    >
      <UserDetails />
      <ChangePassword />
      <DeleteAccount />
    </SettingsPage>
  );
}
