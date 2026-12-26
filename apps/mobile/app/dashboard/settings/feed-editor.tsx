import type { ZFeed } from "@karakeep/shared/types/feeds";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsGroup,
  SettingsScreen,
  SettingsSeparator,
  SettingsToggleRow,
} from "@/components/settings/settings-list";
import { Input } from "@/components/ui/Input";
import { HeaderTextButton, useDiscardGuard } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import {
  useCommonActions,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useFetchFeed } from "@/lib/useFetchFeed";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { zNewFeedSchema } from "@karakeep/shared/types/feeds";

function FeedEditor({ feed }: { feed?: ZFeed }) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const actions = useCommonActions();

  // Compare against the feed as it was when the editor opened, not a later
  // refetch, which the inputs don't follow.
  const [initial] = useState({
    name: feed?.name ?? "",
    url: feed?.url ?? "",
    importTags: feed?.importTags ?? false,
  });
  const [name, setName] = useState(initial.name);
  const [url, setUrl] = useState(initial.url);
  const [importTags, setImportTags] = useState(initial.importTags);
  // Shown in the form, since a toast would be hidden behind the keyboard.
  const [error, setError] = useState<string>();
  const isDirty =
    name !== initial.name ||
    url !== initial.url ||
    importTags !== initial.importTags;
  const leave = useDiscardGuard(isDirty);

  const options = {
    onSuccess: () => {
      void queryClient.invalidateQueries(api.feeds.pathFilter());
    },
    // Includes the server's limit on the number of feeds.
    onError: (e: { message: string }) => setError(e.message),
  };
  // Passed per call, so it's skipped if the editor was already left.
  const close = {
    onSuccess: () => {
      leave();
      router.back();
    },
  };
  const { mutate: fetchFeed } = useFetchFeed();
  const { mutate: createFeed, isPending: isCreating } = useMutation(
    api.feeds.create.mutationOptions({
      ...options,
      onSuccess: (created) => {
        options.onSuccess();
        // If this can't start, the feed is still added and the hourly check
        // picks it up.
        fetchFeed({ feedId: created.id });
      },
    }),
  );
  const { mutate: updateFeed, isPending: isUpdating } = useMutation(
    api.feeds.update.mutationOptions(options),
  );
  const isSaving = isCreating || isUpdating;

  const values = { name: name.trim(), url: url.trim(), importTags };
  const save = () => {
    if (!zNewFeedSchema.shape.url.safeParse(values.url).success) {
      setError(tShared("settings.feeds.url_error"));
      return;
    }
    setError(undefined);
    if (feed) {
      updateFeed({ feedId: feed.id, ...values }, close);
    } else {
      createFeed({ ...values, enabled: true }, close);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: feed ? t("settings.feeds_edit") : t("settings.feeds_add"),
          headerRight: () =>
            isSaving ? (
              <ActivityIndicator className="px-2" size="small" />
            ) : (
              <HeaderTextButton
                disabled={!values.name || !values.url || !isDirty}
                emphasized
                label={actions.save}
                onPress={save}
              />
            ),
        }}
      />
      <SettingsScreen keyboardShouldPersistTaps="handled">
        <View className="gap-1.5">
          <SettingsGroup>
            <Input
              accessibilityLabel={tShared("settings.feeds.name_placeholder")}
              autoFocus={!feed}
              editable={!isSaving}
              lineBreakModeIOS="tail"
              maxLength={zNewFeedSchema.shape.name.maxLength ?? undefined}
              onChangeText={setName}
              placeholder={tShared("settings.feeds.name_placeholder")}
              value={name}
            />
            <SettingsSeparator />
            <Input
              accessibilityLabel={tShared("common.url")}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isSaving}
              keyboardType="url"
              lineBreakModeIOS="tail"
              onChangeText={(value) => {
                setUrl(value);
                setError(undefined);
              }}
              placeholder="https://example.com/feed.xml"
              value={url}
            />
          </SettingsGroup>
          {error ? (
            <Text variant="footnote" className="px-4 text-destructive">
              {error}
            </Text>
          ) : null}
        </View>

        <SettingsGroup
          footer={tShared("settings.feeds.import_tags_description")}
        >
          <SettingsToggleRow
            disabled={isSaving}
            label={t("settings.feeds_import_tags")}
            onValueChange={setImportTags}
            value={importTags}
          />
        </SettingsGroup>
      </SettingsScreen>
    </>
  );
}

export default function FeedEditorPage() {
  const api = useTRPC();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const {
    data: feed,
    error,
    refetch,
  } = useQuery(
    api.feeds.get.queryOptions({ feedId: id ?? "" }, { enabled: !!id }),
  );

  if (!id) {
    return <FeedEditor />;
  }
  if (!feed) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }
  return <FeedEditor feed={feed} />;
}
