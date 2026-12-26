import type { ZFeed } from "@karakeep/shared/types/feeds";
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
import EmptyState from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { getDateFnsLocale } from "@/lib/i18n";
import type { MobileTFunction } from "@/lib/i18n/hooks";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Plus, Rss } from "lucide-react-native";

import { useTRPC } from "@karakeep/shared-react/trpc";

function describeStatus(t: MobileTFunction, feed: ZFeed) {
  const parts = feed.enabled ? [] : [t("settings.feeds_paused")];
  if (feed.lastFetchedAt) {
    const ago = formatDistanceToNow(feed.lastFetchedAt, {
      addSuffix: true,
      locale: getDateFnsLocale(),
    });
    parts.push(
      feed.lastFetchedStatus === "failure"
        ? t("settings.feeds_failed_ago", { ago })
        : t("settings.feeds_fetched_ago", { ago }),
    );
  } else {
    parts.push(t("settings.feeds_not_fetched"));
  }
  return parts.join(" · ");
}

export default function FeedsPage() {
  const api = useTRPC();
  const router = useRouter();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { colors } = useColorScheme();
  const { data, error, refetch } = useQuery(api.feeds.list.queryOptions());

  if (!data) {
    return <QueryPageState error={error} onRetry={() => void refetch()} />;
  }

  const addFeed = () => router.push("/dashboard/settings/feed-editor");

  return (
    <SettingsScreen>
      {data.feeds.length > 0 ? (
        <>
          <SettingsGroup footer={t("settings.feeds_footer")}>
            {data.feeds.map((feed, index) => (
              <React.Fragment key={feed.id}>
                {index > 0 ? <SettingsSeparator /> : null}
                <Pressable
                  accessibilityRole="button"
                  className="min-h-11 flex-row items-center px-4 py-2.5 active:bg-muted/10"
                  onPress={() =>
                    router.push({
                      pathname: "/dashboard/settings/feed",
                      params: { id: feed.id },
                    })
                  }
                >
                  <View className="mr-3 flex-1 gap-0.5">
                    <Text numberOfLines={1}>{feed.name}</Text>
                    <Text variant="footnote" color="tertiary" numberOfLines={1}>
                      {feed.url}
                    </Text>
                    <Text
                      variant="footnote"
                      color="tertiary"
                      className={
                        feed.enabled && feed.lastFetchedStatus === "failure"
                          ? "text-destructive"
                          : undefined
                      }
                    >
                      {describeStatus(t, feed)}
                    </Text>
                  </View>
                  <ChevronRight size={16} />
                </Pressable>
              </React.Fragment>
            ))}
          </SettingsGroup>
          <SettingsGroup>
            <SettingsActionRow
              label={t("settings.feeds_add")}
              leading={
                <Plus color={colors.primary} size={20} strokeWidth={2} />
              }
              onPress={addFeed}
              tone="primary"
            />
          </SettingsGroup>
        </>
      ) : (
        <EmptyState
          icon={Rss}
          title={t("settings.feeds_empty_title")}
          subtitle={tShared("settings.feeds.page_description")}
          actionLabel={t("settings.feeds_add")}
          onAction={addFeed}
        />
      )}
    </SettingsScreen>
  );
}
