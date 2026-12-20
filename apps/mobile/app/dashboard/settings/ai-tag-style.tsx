import { View } from "react-native";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsChoiceRow,
  SettingsGroup,
  SettingsScreen,
  SettingsSeparator,
} from "@/components/settings/settings-list";
import { useSharedTranslation } from "@/lib/i18n/hooks";
import { getTagStyleOptions } from "@/lib/settings-display";
import { useUpdateUserSettingsOptimistic } from "@/lib/userSettings";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

export default function AITagStylePage() {
  const api = useTRPC();
  const { t: tShared } = useSharedTranslation();
  const {
    data: settings,
    error,
    refetch,
  } = useQuery(api.users.settings.queryOptions());
  const updateSettings = useUpdateUserSettingsOptimistic();

  if (!settings) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }

  return (
    <SettingsScreen>
      <SettingsGroup footer={tShared("settings.ai.tag_style_description")}>
        {getTagStyleOptions(tShared).map((option, index) => (
          <View key={option.value}>
            {index > 0 ? <SettingsSeparator /> : null}
            <SettingsChoiceRow
              description={option.examples}
              label={option.label}
              onPress={() => updateSettings({ tagStyle: option.value })}
              selected={settings.tagStyle === option.value}
            />
          </View>
        ))}
      </SettingsGroup>
    </SettingsScreen>
  );
}
