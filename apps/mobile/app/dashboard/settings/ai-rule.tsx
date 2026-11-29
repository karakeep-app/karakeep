import type { ZPrompt } from "@karakeep/shared/types/prompts";
import { useState } from "react";
import { ActivityIndicator, Alert, Platform, TextInput } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsMenuRow,
  SettingsScreen,
} from "@/components/settings/settings-list";
import { HeaderTextButton, useDiscardGuard } from "@/components/ui/SheetHeader";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useCommonStrings,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { getPromptAppliesToOptions } from "@/lib/settings-display";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

const MAX_RULE_LENGTH = 500;

function RuleEditor({ prompt }: { prompt?: ZPrompt }) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const actions = useCommonActions();
  const strings = useCommonStrings();
  const { colors } = useColorScheme();
  const { toast } = useToast();

  const [text, setText] = useState(prompt?.text ?? "");
  const [appliesTo, setAppliesTo] = useState<ZPrompt["appliesTo"]>(
    prompt?.appliesTo ?? "all_tagging",
  );
  const isDirty =
    text !== (prompt?.text ?? "") ||
    appliesTo !== (prompt?.appliesTo ?? "all_tagging");
  const leave = useDiscardGuard(isDirty);

  const onSuccess = () => {
    void queryClient.invalidateQueries(api.prompts.list.pathFilter());
    leave();
    router.back();
  };
  const onError = () =>
    toast({ message: strings.somethingWentWrong, variant: "destructive" });

  const { mutate: createPrompt, isPending: isCreating } = useMutation(
    api.prompts.create.mutationOptions({ onSuccess, onError }),
  );
  const { mutate: updatePrompt, isPending: isUpdating } = useMutation(
    api.prompts.update.mutationOptions({ onSuccess, onError }),
  );
  const { mutate: deletePrompt, isPending: isDeleting } = useMutation(
    api.prompts.delete.mutationOptions({ onSuccess, onError }),
  );

  const trimmed = text.trim();
  const isSaving = isCreating || isUpdating;
  const save = () => {
    if (prompt) {
      updatePrompt({ promptId: prompt.id, text: trimmed, appliesTo });
    } else {
      createPrompt({ text: trimmed, appliesTo });
    }
  };

  const confirmDelete = () => {
    if (!prompt) return;
    Alert.alert(
      t("settings.ai_delete_rule_title"),
      t("settings.ai_delete_rule_message"),
      [
        { text: actions.cancel, style: "cancel" },
        {
          text: actions.delete,
          style: "destructive",
          onPress: () => deletePrompt({ promptId: prompt.id }),
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: prompt
            ? t("settings.ai_edit_rule")
            : t("settings.ai_new_rule"),
          headerRight: () =>
            isSaving ? (
              <ActivityIndicator className="px-2" size="small" />
            ) : (
              <HeaderTextButton
                disabled={trimmed.length === 0 || !isDirty}
                emphasized
                label={actions.save}
                onPress={save}
              />
            ),
        }}
      />
      <SettingsScreen keyboardShouldPersistTaps="handled">
        <SettingsGroup footer={t("settings.ai_rule_hint")}>
          <TextInput
            accessibilityLabel={tShared("settings.ai.tagging_rules")}
            autoFocus={!prompt}
            className="min-h-32 px-4 py-3 text-[17px] leading-[22px] text-foreground"
            maxLength={MAX_RULE_LENGTH}
            multiline
            onChangeText={setText}
            placeholder={t("settings.ai_rule_placeholder")}
            placeholderTextColor={colors.grey}
            selectionColor={Platform.OS === "ios" ? colors.primary : undefined}
            textAlignVertical="top"
            value={text}
          />
        </SettingsGroup>

        <SettingsGroup>
          <SettingsMenuRow
            label={tShared("settings.ai.applies_to")}
            onSelect={setAppliesTo}
            options={getPromptAppliesToOptions(tShared)}
            value={appliesTo}
          />
        </SettingsGroup>

        {prompt ? (
          <SettingsGroup>
            <SettingsActionRow
              centered
              disabled={isDeleting}
              isLoading={isDeleting}
              label={t("settings.ai_delete_rule")}
              onPress={confirmDelete}
            />
          </SettingsGroup>
        ) : null}
      </SettingsScreen>
    </>
  );
}

export default function AITaggingRulePage() {
  const api = useTRPC();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const {
    data: prompts,
    error,
    refetch,
  } = useQuery(api.prompts.list.queryOptions(undefined, { enabled: !!id }));

  if (!id) {
    return <RuleEditor />;
  }
  const prompt = prompts?.find((candidate) => candidate.id === id);
  if (!prompt) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }
  return <RuleEditor prompt={prompt} />;
}
