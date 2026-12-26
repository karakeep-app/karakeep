import { ActivityIndicator, Alert, Switch, View } from "react-native";
import { ShareableLink } from "@/components/lists/shareable-link";
import { SettingsActionRow } from "@/components/settings/settings-list";
import { GroupedSection, RowSeparator } from "@/components/ui/GroupedList";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonActions,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Rss } from "lucide-react-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

/** Only the list's owner may read or change its RSS link. */
export function ListRssSettings({
  listId,
  isPublic,
}: {
  listId: string;
  isPublic: boolean;
}) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { colors } = useColorScheme();
  const { toast } = useToast();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const actions = useCommonActions();
  const { data: config } = useQuery(api.config.clientConfig.queryOptions());
  const { data } = useQuery(api.lists.getRssToken.queryOptions({ listId }));

  const setToken = async (token: string | null) => {
    const queryKey = api.lists.getRssToken.queryKey({ listId });
    // A read that started earlier could bring the old token back.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, { token });
  };
  const onError = (error: { message: string }) =>
    toast({
      message: error.message,
      variant: "destructive",
      showProgress: false,
    });
  const regenerate = useMutation(
    api.lists.regenRssToken.mutationOptions({
      onError,
      onSuccess: ({ token }) => setToken(token),
    }),
  );
  const clear = useMutation(
    api.lists.clearRssToken.mutationOptions({
      onError,
      onSuccess: () => setToken(null),
    }),
  );
  const isUpdating = regenerate.isPending || clear.isPending;
  const isDisabled = isUpdating || !config || !!config.demoMode;

  // Without a known state, an "off" switch could be wrong.
  if (!data) return null;

  const confirmDroppingLink = (
    title: string,
    action: string,
    onConfirm: () => void,
  ) =>
    Alert.alert(
      title,
      // The server serves a public list's feed whatever the token.
      isPublic
        ? t("list_sharing.rss_link_works_while_public")
        : t("list_sharing.rss_link_stops_working"),
      [
        { text: actions.cancel, style: "cancel" },
        { text: action, style: "destructive", onPress: onConfirm },
      ],
    );

  return (
    <GroupedSection>
      <View className="flex-row items-center gap-3 px-4 py-3">
        <Rss size={22} color={colors.grey} />
        <View className="flex-1 gap-1">
          <Text>{tShared("lists.rss.title")}</Text>
          <Text variant="footnote" color="tertiary">
            {t("list_sharing.rss_description")}
          </Text>
        </View>
        {isUpdating ? <ActivityIndicator size="small" /> : null}
        <Switch
          accessibilityLabel={tShared("lists.rss.title")}
          value={!!data.token}
          disabled={isDisabled}
          onValueChange={(value) => {
            if (value) {
              regenerate.mutate({ listId });
            } else {
              confirmDroppingLink(
                t("list_sharing.rss_turn_off_title"),
                t("list_sharing.turn_off"),
                () => clear.mutate({ listId }),
              );
            }
          }}
        />
      </View>
      {data.token && config && (
        <>
          <RowSeparator />
          <ShareableLink
            url={`${config.publicApiUrl}/v1/rss/lists/${listId}?token=${data.token}`}
            copiedMessage={t("list_sharing.rss_link_copied")}
          />
          <RowSeparator />
          <SettingsActionRow
            label={tShared("actions.regenerate")}
            disabled={isDisabled}
            tone="primary"
            onPress={() =>
              confirmDroppingLink(
                t("list_sharing.rss_regenerate_title"),
                tShared("actions.regenerate"),
                () => regenerate.mutate({ listId }),
              )
            }
          />
        </>
      )}
    </GroupedSection>
  );
}
