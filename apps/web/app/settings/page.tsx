import { SectionIndex } from "@/components/settings/SectionNav";
import {
  SETTINGS_HOME,
  settingsNavGroups,
} from "@/components/settings/settingsNav";
import { getServerTranslation } from "@/lib/i18n/server";

export default async function SettingsHomepage() {
  const { t } = await getServerTranslation();
  return (
    <SectionIndex
      title={t("settings.user_settings")}
      groups={settingsNavGroups(t)}
      desktopPath={SETTINGS_HOME}
    />
  );
}
