import { ADMIN_HOME, adminNavGroups } from "@/components/admin/adminNav";
import { SectionIndex } from "@/components/settings/SectionNav";
import { getServerTranslation } from "@/lib/i18n/server";

export default async function AdminHomepage() {
  const { t } = await getServerTranslation();
  return (
    <SectionIndex
      title={t("admin.admin_settings")}
      groups={adminNavGroups(t)}
      desktopPath={ADMIN_HOME}
    />
  );
}
