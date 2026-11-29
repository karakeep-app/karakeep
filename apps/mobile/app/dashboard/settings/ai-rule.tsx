import type { ZPrompt } from "@karakeep/shared/types/prompts";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  TextInput,
  View,
} from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsMenuRow,
  SettingsScreen,
} from "@/components/settings/settings-list";
import { HeaderTextButton, useDiscardGuard } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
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

  // Compare against the rule as it was when the editor opened, not a later
  // refetch, which the inputs don't follow.
  const [initial] = useState({
    text: prompt?.text ?? "",
    appliesTo: prompt?.appliesTo ?? "all_tagging",
  });
  const [text, setText] = useState(initial.text);
  const [appliesTo, setAppliesTo] = useState<ZPrompt["appliesTo"]>(
    initial.appliesTo,
  );
  const isDirty = text !== initial.text || appliesTo !== initial.appliesTo;
  const leave = useDiscardGuard(isDirty);

  const onSuccess = () => {
    void queryClient.invalidateQueries(api.prompts.list.pathFilter());
  };
  // Passed per call, so it's skipped if the editor was already left: a
  // mutation-level callback would pop whatever screen is showing by then.
  const close = {
    onSuccess: () => {
      leave();
      router.back();
    },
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
  // One request at a time, and no edits while it runs, so nothing typed after
  // Save is lost when the screen closes.
  const isBusy = isSaving || isDeleting;
  const save = () => {
    if (prompt) {
      updatePrompt({ promptId: prompt.id, text: trimmed, appliesTo }, close);
    } else {
      createPrompt({ text: trimmed, appliesTo }, close);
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
          onPress: () => deletePrompt({ promptId: prompt.id }, close),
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
                disabled={trimmed.length === 0 || !isDirty || isBusy}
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
            editable={!isBusy}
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
            onSelect={(value) => {
              if (!isBusy) setAppliesTo(value);
            }}
            options={getPromptAppliesToOptions(tShared)}
            value={appliesTo}
          />
        </SettingsGroup>

        {prompt ? (
          <SettingsGroup>
            <SettingsActionRow
              centered
              disabled={isBusy}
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
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const {
    data: prompts,
    error,
    refetch,
  } = useQuery(api.prompts.list.queryOptions(undefined, { enabled: !!id }));

  if (!id) {
    return <RuleEditor />;
  }
  if (!prompts) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }
  const prompt = prompts.find((candidate) => candidate.id === id);
  if (!prompt) {
    // Deleted elsewhere, or a stale link.
    return (
      <View className="flex-1 items-center justify-center px-8">
        <Text color="tertiary" className="text-center">
          {t("settings.ai_rule_not_found")}
        </Text>
      </View>
    );
  }
  return <RuleEditor prompt={prompt} />;
}
