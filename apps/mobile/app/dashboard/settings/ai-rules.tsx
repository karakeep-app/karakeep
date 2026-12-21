import React from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsScreen,
  SettingsSeparator,
} from "@/components/settings/settings-list";
import ChevronRight from "@/components/ui/ChevronRight";
import { Text } from "@/components/ui/Text";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { getPromptAppliesToOptions } from "@/lib/settings-display";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

export default function AITaggingRulesPage() {
  const api = useTRPC();
  const router = useRouter();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();
  const {
    data: prompts,
    error,
    refetch,
  } = useQuery(api.prompts.list.queryOptions());

  if (!prompts) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }

  const appliesToLabels = Object.fromEntries(
    getPromptAppliesToOptions(tShared).map((option) => [
      option.value,
      option.label,
    ]),
  );

  return (
    <SettingsScreen>
      {prompts.length > 0 ? (
        <SettingsGroup footer={t("settings.ai_rules_footer")}>
          {prompts.map((prompt, index) => (
            <React.Fragment key={prompt.id}>
              {index > 0 ? <SettingsSeparator /> : null}
              <Pressable
                accessibilityRole="button"
                className="min-h-11 flex-row items-center px-4 py-2.5 active:bg-muted/10"
                onPress={() =>
                  router.push({
                    pathname: "/dashboard/settings/ai-rule",
                    params: { id: prompt.id },
                  })
                }
              >
                <View className="mr-3 flex-1 gap-0.5">
                  <Text numberOfLines={3}>{prompt.text}</Text>
                  <Text variant="footnote" color="tertiary">
                    {appliesToLabels[prompt.appliesTo]}
                  </Text>
                </View>
                <ChevronRight size={16} />
              </Pressable>
            </React.Fragment>
          ))}
        </SettingsGroup>
      ) : (
        <View className="items-center gap-1 px-8 py-10">
          <Text variant="heading" className="text-center">
            {tShared("settings.ai.no_custom_prompts")}
          </Text>
          <Text color="tertiary" className="text-center">
            {t("settings.ai_rules_footer")}
          </Text>
        </View>
      )}

      <SettingsGroup>
        <SettingsActionRow
          label={t("settings.ai_add_rule")}
          leading={<Plus color={colors.primary} size={20} strokeWidth={2} />}
          onPress={() => router.push("/dashboard/settings/ai-rule")}
          tone="primary"
        />
      </SettingsGroup>
    </SettingsScreen>
  );
}
