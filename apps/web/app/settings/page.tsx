import { SectionIndex } from "@/components/settings/SectionNav";
import {
  SETTINGS_HOME,
  settingsNavGroups,
} from "@/components/settings/settingsNav";
import { getServerTranslation } from "@/lib/i18n/server";
import { getCachedClientConfig } from "@/server/api/client";

export default async function SettingsHomepage() {
  const { t } = await getServerTranslation();
  const clientConfig = await getCachedClientConfig();
  return (
    <SectionIndex
      title={t("settings.user_settings")}
      groups={settingsNavGroups(t, clientConfig.inference.isConfigured)}
      desktopPath={SETTINGS_HOME}
    />
  );
}
