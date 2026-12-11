import { useState } from "react";
import { Platform, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsGroup,
  SettingsNavigationRow,
  SettingsScreen,
  SettingsSeparator,
  SettingsToggleRow,
} from "@/components/settings/settings-list";
import { Text } from "@/components/ui/Text";
import { useClientConfig } from "@/lib/client-config";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { getTagStyleOptions } from "@/lib/settings-display";
import { useColorScheme } from "@/lib/useColorScheme";
import { useUpdateUserSettingsOptimistic } from "@/lib/userSettings";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

function InferenceLanguageRow({
  defaultLanguage,
  label,
  onSave,
  value,
}: {
  defaultLanguage: string;
  label: string;
  onSave: (value: string | null) => void;
  value: string | null;
}) {
  const { t } = useTranslation();
  const { colors } = useColorScheme();
  const [draft, setDraft] = useState(value ?? "");
  const [isEditing, setIsEditing] = useState(false);
  // Follow the saved value when it changes, e.g. after a save or refetch, but
  // never over text that's still being typed.
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== syncedValue && !isEditing) {
    setSyncedValue(value);
    setDraft(value ?? "");
  }

  const save = () => {
    const next = draft.trim();
    if (next !== (value ?? "")) {
      onSave(next.length > 0 ? next : null);
    }
  };

  return (
    <View className="min-h-11 flex-row items-center px-4 py-1.5">
      <Text className="mr-3">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="flex-1 py-1 text-right text-[17px] text-foreground"
        onBlur={() => setIsEditing(false)}
        onChangeText={setDraft}
        onEndEditing={save}
        onFocus={() => setIsEditing(true)}
        placeholder={t("settings.ai_language_default", {
          language: defaultLanguage,
        })}
        placeholderTextColor={colors.grey}
        returnKeyType="done"
        selectionColor={Platform.OS === "ios" ? colors.primary : undefined}
        value={draft}
      />
    </View>
  );
}

export default function AISettingsPage() {
  const router = useRouter();
  const api = useTRPC();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const clientConfig = useClientConfig();
  const {
    data: settings,
    error,
    refetch,
  } = useQuery(api.users.settings.queryOptions());
  const { data: prompts } = useQuery(api.prompts.list.queryOptions());
  const updateSettings = useUpdateUserSettingsOptimistic();

  if (!settings) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }

  const { enableAutoTagging, enableAutoSummarization } = clientConfig.inference;
  const curatedTagCount = settings.curatedTagIds?.length ?? 0;
  const tagStyleLabel = getTagStyleOptions(tShared).find(
    (option) => option.value === settings.tagStyle,
  )?.label;

  return (
    <SettingsScreen keyboardShouldPersistTaps="handled">
      {enableAutoTagging || enableAutoSummarization ? (
        <SettingsGroup
          header={tShared("settings.ai.preferences_title")}
          footer={tShared("settings.ai.page_description")}
        >
          {enableAutoTagging ? (
            <SettingsToggleRow
              label={tShared("settings.ai.auto_tagging")}
              onValueChange={(autoTaggingEnabled) =>
                updateSettings({ autoTaggingEnabled })
              }
              value={settings.autoTaggingEnabled ?? true}
            />
          ) : null}
          {enableAutoTagging && enableAutoSummarization ? (
            <SettingsSeparator />
          ) : null}
          {enableAutoSummarization ? (
            <SettingsToggleRow
              label={tShared("settings.ai.auto_summarization")}
              onValueChange={(autoSummarizationEnabled) =>
                updateSettings({ autoSummarizationEnabled })
              }
              value={settings.autoSummarizationEnabled ?? true}
            />
          ) : null}
        </SettingsGroup>
      ) : null}

      <SettingsGroup
        header={tShared("settings.ai.inference_language")}
        footer={tShared("settings.ai.inference_language_description")}
      >
        <InferenceLanguageRow
          defaultLanguage={clientConfig.inference.inferredTagLang}
          label={t("settings.language")}
          onSave={(inferredTagLang) => updateSettings({ inferredTagLang })}
          value={settings.inferredTagLang}
        />
      </SettingsGroup>

      <SettingsGroup header={t("settings.ai_tagging_group")}>
        <SettingsNavigationRow
          label={tShared("settings.ai.tag_style")}
          onPress={() => router.push("/dashboard/settings/ai-tag-style")}
          value={tagStyleLabel}
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={tShared("settings.ai.curated_tags")}
          onPress={() => router.push("/dashboard/settings/ai-curated-tags")}
          value={
            curatedTagCount > 0
              ? t("settings.ai_curated_tags_count", { count: curatedTagCount })
              : t("settings.ai_curated_tags_any")
          }
        />
        <SettingsSeparator />
        <SettingsNavigationRow
          label={tShared("settings.ai.tagging_rules")}
          onPress={() => router.push("/dashboard/settings/ai-rules")}
          value={prompts ? String(prompts.length) : undefined}
        />
      </SettingsGroup>
    </SettingsScreen>
  );
}
