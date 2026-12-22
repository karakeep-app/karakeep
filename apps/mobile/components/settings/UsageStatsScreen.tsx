import type { LucideIcon } from "lucide-react-native";
import { RefreshControl, View } from "react-native";
import { AppIcon } from "@/components/ui/AppIcon";
import QueryPageState from "@/components/QueryPageState";
import {
  SettingsScreen,
  SettingsSeparator,
} from "@/components/settings/settings-list";
import EmptyState from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Text } from "@/components/ui/Text";
import { getIntlLocale } from "@/lib/i18n";
import { useTranslation } from "@/lib/i18n/hooks";
import type { MobileTFunction } from "@/lib/i18n/hooks";
import { useContainerWidth } from "@/lib/responsive";
import { formatStorageSize } from "@/lib/storageSize";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  BookOpen,
  Chrome,
  CircleHelp,
  Clock3,
  Code2,
  Database,
  FileText,
  Globe2,
  Star,
  Tag,
  PenLine,
  Image as ImageIcon,
  Link2,
  List,
  Rss,
  Smartphone,
  Upload,
  Zap,
} from "lucide-react-native";
import type { z } from "zod";

import { useTRPC } from "@karakeep/shared-react/trpc";
import type { ZBookmarkSource } from "@karakeep/shared/types/bookmarks";
import { zUserStatsResponseSchema } from "@karakeep/shared/types/users";

type UserStats = z.infer<typeof zUserStatsResponseSchema>;

const numberFormatters = new Map<string, Intl.NumberFormat>();
const countFormatters = new Map<string, Intl.NumberFormat>();
const hourFormatters = new Map<string, Intl.DateTimeFormat>();
const dayNamesCache = new Map<string, string[]>();

function getNumberFormatter() {
  const locale = getIntlLocale();
  let fmt = numberFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      notation: "compact",
      maximumFractionDigits: 1,
    });
    numberFormatters.set(locale, fmt);
  }
  return fmt;
}

function getCountFormatter() {
  const locale = getIntlLocale();
  let fmt = countFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale);
    countFormatters.set(locale, fmt);
  }
  return fmt;
}

/**
 * Narrow weekday names starting Sunday, localized via Intl for the active
 * app language.
 */
function getDayNames(locale: string): string[] {
  let names = dayNamesCache.get(locale);
  if (!names) {
    // 2024-01-07 was a Sunday; step through one week.
    const base = new Date(2024, 0, 7);
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
    names = Array.from({ length: 7 }, (_, i) =>
      fmt.format(new Date(base.getTime() + i * 86400000)),
    );
    dayNamesCache.set(locale, names);
  }
  return names;
}

type SourceLabelKey =
  | "stats.source_api"
  | "stats.source_web"
  | "stats.source_cli"
  | "stats.source_mobile"
  | "stats.source_extension"
  | "stats.source_singlefile"
  | "stats.source_rss"
  | "stats.source_import"
  | "stats.source_unknown";

const SOURCE_DETAILS: Record<
  ZBookmarkSource,
  { labelKey: SourceLabelKey; icon: LucideIcon }
> = {
  api: { labelKey: "stats.source_api", icon: Zap },
  web: { labelKey: "stats.source_web", icon: Globe2 },
  cli: { labelKey: "stats.source_cli", icon: Code2 },
  mobile: { labelKey: "stats.source_mobile", icon: Smartphone },
  extension: { labelKey: "stats.source_extension", icon: Chrome },
  singlefile: { labelKey: "stats.source_singlefile", icon: FileText },
  rss: { labelKey: "stats.source_rss", icon: Rss },
  import: { labelKey: "stats.source_import", icon: Upload },
};

function formatNumber(value: number) {
  return getNumberFormatter().format(value);
}

function formatBytes(bytes: number) {
  return formatStorageSize(bytes, getIntlLocale());
}

function formatHour(hour: number, locale: string) {
  let fmt = hourFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      // Fixed, so a cached formatter outlives a change of the device's timezone
      timeZone: "UTC",
    });
    hourFormatters.set(locale, fmt);
  }
  return fmt.format(new Date(Date.UTC(2024, 0, 7, hour)));
}

type AssetTypeLabelKey =
  | "stats.asset_saved_pages"
  | "stats.asset_page_images"
  | "stats.asset_screenshots"
  | "stats.asset_full_page_archives"
  | "stats.asset_archives"
  | "stats.asset_pdfs"
  | "stats.asset_videos"
  | "stats.asset_uploads"
  | "stats.asset_backups";

const ASSET_TYPE_LABEL_KEYS: Record<string, AssetTypeLabelKey> = {
  linkHtmlContent: "stats.asset_saved_pages",
  linkBannerImage: "stats.asset_page_images",
  linkScreenshot: "stats.asset_screenshots",
  linkFullPageArchive: "stats.asset_full_page_archives",
  linkPrecrawledArchive: "stats.asset_archives",
  linkPdf: "stats.asset_pdfs",
  linkVideo: "stats.asset_videos",
  bookmarkAsset: "stats.asset_uploads",
  backup: "stats.asset_backups",
};

function formatAssetType(type: string, t: MobileTFunction) {
  const known = ASSET_TYPE_LABEL_KEYS[type];
  if (known) {
    return t(known);
  }

  const spaced = type.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <Text className="px-4 text-[13px] uppercase leading-5 text-muted-foreground">
      {children}
    </Text>
  );
}

function SectionCard({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  const { colors } = useColorScheme();

  return (
    <View
      className="overflow-hidden rounded-2xl bg-card"
      style={{ borderCurve: "continuous" }}
    >
      <View className="flex-row items-center gap-2 px-4 pb-3 pt-4">
        <AppIcon icon={Icon} size={18} color={colors.primary} />
        <Text className="font-semibold">{title}</Text>
      </View>
      <SettingsSeparator className="mx-4 my-0" />
      <View className="gap-4 p-4">{children}</View>
    </View>
  );
}

function MetricTile({
  label,
  value,
  icon: Icon,
  width,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  width: number;
}) {
  const { colors } = useColorScheme();

  return (
    <View
      className="rounded-2xl bg-card"
      style={{
        borderCurve: "continuous",
        minHeight: 96,
        padding: 12,
        width,
      }}
    >
      <View className="mb-4 h-8 w-8 items-center justify-center rounded-full bg-primary/10">
        <AppIcon icon={Icon} size={16} color={colors.primary} />
      </View>
      <Text
        selectable
        className="text-2xl font-semibold tabular-nums tracking-tight"
      >
        {value}
      </Text>
      <Text className="mt-0.5 text-sm text-muted-foreground">{label}</Text>
    </View>
  );
}

function ProgressRow({
  label,
  value,
  total,
  icon: Icon,
  color,
  detail,
  valueLabel,
}: {
  label: string;
  value: number;
  total: number;
  icon?: LucideIcon;
  color: string;
  detail?: string;
  valueLabel?: string;
}) {
  const { colors } = useColorScheme();
  const percentage = total > 0 ? Math.min(100, (value / total) * 100) : 0;

  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        {Icon ? <Icon size={16} color={colors.grey} /> : null}
        <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
          {label}
        </Text>
        {detail ? (
          <Text className="text-xs text-muted-foreground">{detail}</Text>
        ) : null}
        <Text selectable className="text-sm font-medium tabular-nums">
          {valueLabel ?? getCountFormatter().format(value)}
        </Text>
      </View>
      <View
        className="bg-muted/30"
        style={{ borderRadius: 4, height: 8, overflow: "hidden" }}
      >
        <View
          style={{
            backgroundColor: color,
            borderRadius: 4,
            height: 8,
            width: `${percentage}%`,
          }}
        />
      </View>
    </View>
  );
}

function RankedList({
  items,
  emptyText,
}: {
  items: { label: string; count: number }[];
  emptyText: string;
}) {
  if (items.length === 0) {
    return <Text className="text-sm text-muted-foreground">{emptyText}</Text>;
  }

  const maxValue = Math.max(...items.map((item) => item.count), 0);

  return (
    <View className="gap-4">
      {items.slice(0, 5).map((item, index) => (
        <View key={item.label} className="flex-row items-center gap-3">
          <View className="h-7 w-7 items-center justify-center rounded-full bg-muted/20">
            <Text className="text-xs font-medium tabular-nums text-muted-foreground">
              {index + 1}
            </Text>
          </View>
          <View className="min-w-0 flex-1 gap-1.5">
            <View className="flex-row items-center justify-between gap-3">
              <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
                {item.label}
              </Text>
              <Text selectable className="text-sm font-medium tabular-nums">
                {getCountFormatter().format(item.count)}
              </Text>
            </View>
            <View
              className="bg-muted/30"
              style={{ borderRadius: 2, height: 4, overflow: "hidden" }}
            >
              <View
                className="bg-primary"
                style={{
                  borderRadius: 2,
                  height: 4,
                  width: `${maxValue > 0 ? (item.count / maxValue) * 100 : 0}%`,
                }}
              />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

function ActivityCharts({ stats }: { stats: UserStats }) {
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const locale = getIntlLocale();
  const dayNames = getDayNames(locale);
  const activityByDay = Array.from({ length: 7 }, (_, day) => {
    return (
      stats.bookmarkingActivity.byDayOfWeek.find((entry) => entry.day === day)
        ?.count ?? 0
    );
  });
  const maxDay = Math.max(...activityByDay, 0);
  const hourlyActivity = Array.from({ length: 24 }, (_, hour) => {
    return (
      stats.bookmarkingActivity.byHour.find((entry) => entry.hour === hour)
        ?.count ?? 0
    );
  });
  const maxHour = Math.max(...hourlyActivity, 0);
  const busiestHour = hourlyActivity.reduce(
    (bestHour, count, hour) =>
      count > hourlyActivity[bestHour] ? hour : bestHour,
    0,
  );

  return (
    <View className="gap-6">
      <View className="gap-3">
        <Text className="text-sm font-medium">
          {t("stats.most_active_days")}
        </Text>
        <View
          accessible
          accessibilityLabel={t("stats.by_weekday_a11y", {
            days: dayNames
              .map(
                (day, index) =>
                  `${day} ${getCountFormatter().format(activityByDay[index])}`,
              )
              .join(", "),
          })}
          className="h-28 flex-row items-end gap-2"
        >
          {activityByDay.map((count, index) => (
            <View
              key={dayNames[index]}
              className="h-full flex-1 justify-end gap-2"
            >
              <View className="flex-1 items-center justify-end gap-1">
                {count > 0 && (
                  <Text className="text-[10px] tabular-nums text-muted-foreground">
                    {getCountFormatter().format(count)}
                  </Text>
                )}
                <View
                  className="w-full min-w-1 rounded-t-md bg-primary"
                  style={{
                    height: maxDay > 0 ? Math.max(4, (count / maxDay) * 72) : 4,
                    opacity: count > 0 ? 1 : 0.18,
                  }}
                />
              </View>
              <Text className="text-center text-[10px] text-muted-foreground">
                {dayNames[index]}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View className="gap-3">
        <View className="flex-row items-center justify-between gap-3">
          <Text className="text-sm font-medium">{t("stats.time_of_day")}</Text>
          <Text className="text-xs text-muted-foreground">
            {maxHour > 0
              ? t("stats.busiest_around", {
                  time: formatHour(busiestHour, locale),
                })
              : t("stats.no_pattern")}
          </Text>
        </View>
        <View
          accessible
          accessibilityLabel={
            maxHour > 0
              ? t("stats.by_hour_a11y", {
                  time: formatHour(busiestHour, locale),
                })
              : t("stats.no_hourly_pattern")
          }
          className="h-16 flex-row items-end gap-1"
        >
          {hourlyActivity.map((count, hour) => (
            <View
              key={hour}
              className="min-w-0 flex-1 rounded-t-sm"
              style={{
                backgroundColor: colors.primary,
                height: maxHour > 0 ? Math.max(3, (count / maxHour) * 56) : 3,
                opacity: count > 0 ? 0.35 + (count / maxHour) * 0.65 : 0.12,
              }}
            />
          ))}
        </View>
        {/* Four equal columns start at hours 0, 6, 12 and 18, so each label sits
            under the bar it names. */}
        <View className="flex-row">
          {[0, 6, 12, 18].map((hour) => (
            <Text
              key={hour}
              className="flex-1 text-[10px] text-muted-foreground"
            >
              {formatHour(hour, locale)}
            </Text>
          ))}
        </View>
      </View>
    </View>
  );
}

function SourcesList({ stats }: { stats: UserStats }) {
  const { colors } = useColorScheme();
  const { t } = useTranslation();

  if (stats.bookmarksBySource.length === 0) {
    return (
      <Text className="text-sm text-muted-foreground">
        {t("stats.sources_empty")}
      </Text>
    );
  }

  return (
    <View className="gap-4">
      {stats.bookmarksBySource.map(({ source, count }) => {
        const detail: { labelKey: SourceLabelKey; icon: LucideIcon } = source
          ? SOURCE_DETAILS[source]
          : { labelKey: "stats.source_unknown", icon: CircleHelp };
        const Icon = detail.icon;

        return (
          <View
            key={source ?? "unknown"}
            className="flex-row items-center gap-3"
          >
            <View className="h-8 w-8 items-center justify-center rounded-full bg-muted/20">
              <Icon size={16} color={colors.grey} />
            </View>
            <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
              {t(detail.labelKey)}
            </Text>
            <Text selectable className="text-sm font-medium tabular-nums">
              {getCountFormatter().format(count)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function StatsSkeleton() {
  return (
    <SettingsScreen contentContainerStyle={{ gap: 12 }}>
      <View className="rounded-2xl bg-card p-5">
        <Skeleton className="mb-5 h-10 w-10 rounded-full" />
        <Skeleton className="mb-2 h-10 w-28" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="mt-6 h-12 w-full" />
      </View>
      <View className="flex-row flex-wrap gap-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton
            key={index}
            className="h-28 min-w-[145px] flex-1 rounded-2xl"
          />
        ))}
      </View>
      <Skeleton className="h-52 rounded-2xl" />
      <Skeleton className="h-72 rounded-2xl" />
    </SettingsScreen>
  );
}

export default function UsageStatsScreen() {
  const { width: metricGridWidth, onLayout: onMetricGridLayout } =
    useContainerWidth();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const api = useTRPC();
  const {
    data: stats,
    error,
    isPending,
    isRefetching,
    refetch,
  } = useQuery(api.users.stats.queryOptions());

  if (isPending) return <StatsSkeleton />;

  if (!stats) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  const assetsBySize = [...stats.assetsByType].sort(
    (left, right) => right.totalSize - left.totalSize,
  );
  const metricColumnCount = metricGridWidth >= 668 ? 3 : 2;
  const metricGridGap = 8;
  const metricTileWidth =
    (metricGridWidth - metricGridGap * (metricColumnCount - 1)) /
    metricColumnCount;

  return (
    <SettingsScreen
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => void refetch()}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
      contentContainerStyle={{ gap: 12 }}
    >
      <View
        className="overflow-hidden rounded-2xl bg-card"
        style={{ borderCurve: "continuous", padding: 20 }}
      >
        <View className="flex-row items-center justify-between gap-4">
          <View className="min-w-0 flex-1">
            <Text
              selectable
              className="text-foreground"
              style={{
                fontSize: 40,
                fontVariant: ["tabular-nums"],
                fontWeight: "600",
                letterSpacing: -1,
                lineHeight: 44,
              }}
            >
              {formatNumber(stats.numBookmarks)}
            </Text>
            <Text className="mt-1 text-muted-foreground">
              {t("stats.bookmarks_saved")}
            </Text>
          </View>
          <View
            className="items-center justify-center bg-primary/10"
            style={{ borderRadius: 22, height: 44, width: 44 }}
          >
            <AppIcon icon={BookOpen} size={20} color={colors.primary} />
          </View>
        </View>
        <SettingsSeparator className="mx-0" style={{ marginVertical: 18 }} />
        <View className="flex-row items-start gap-4">
          <View className="flex-1">
            <Text selectable className="font-semibold tabular-nums">
              {getCountFormatter().format(stats.bookmarkingActivity.thisMonth)}
            </Text>
            <Text className="mt-1 text-xs text-muted-foreground">
              {t("stats.added_this_month")}
            </Text>
          </View>
          <View className="flex-1 items-end border-l border-border pl-4">
            <Text selectable className="font-semibold tabular-nums">
              {formatBytes(stats.totalAssetSize)}
            </Text>
            <Text className="mt-1 text-xs text-muted-foreground">
              {t("stats.storage_used")}
            </Text>
          </View>
        </View>
      </View>

      <SectionLabel>{t("stats.at_a_glance")}</SectionLabel>
      <View className="flex-row flex-wrap gap-2" onLayout={onMetricGridLayout}>
        <MetricTile
          label={t("stats.favourites")}
          value={formatNumber(stats.numFavorites)}
          icon={Star}
          width={metricTileWidth}
        />
        <MetricTile
          label={t("stats.archived")}
          value={formatNumber(stats.numArchived)}
          icon={Archive}
          width={metricTileWidth}
        />
        <MetricTile
          label={t("stats.tags")}
          value={formatNumber(stats.numTags)}
          icon={Tag}
          width={metricTileWidth}
        />
        <MetricTile
          label={t("stats.lists")}
          value={formatNumber(stats.numLists)}
          icon={List}
          width={metricTileWidth}
        />
        <MetricTile
          label={t("stats.highlights")}
          value={formatNumber(stats.numHighlights)}
          icon={PenLine}
          width={metricTileWidth}
        />
        <MetricTile
          label={t("stats.added_this_year")}
          value={formatNumber(stats.bookmarkingActivity.thisYear)}
          icon={Clock3}
          width={metricTileWidth}
        />
      </View>

      {stats.numBookmarks === 0 ? (
        <View
          className="overflow-hidden rounded-2xl bg-card"
          style={{ borderCurve: "continuous" }}
        >
          <EmptyState
            icon={BookOpen}
            title={t("stats.library_ready_title")}
            subtitle={t("stats.library_ready_subtitle")}
          />
        </View>
      ) : (
        <>
          <SectionLabel>{t("stats.your_library")}</SectionLabel>
          <SectionCard title={t("stats.bookmark_types")} icon={BookOpen}>
            <ProgressRow
              label={t("stats.links")}
              value={stats.bookmarksByType.link}
              total={stats.numBookmarks}
              icon={Link2}
              color={colors.primary}
            />
            <ProgressRow
              label={t("stats.text_notes")}
              value={stats.bookmarksByType.text}
              total={stats.numBookmarks}
              icon={FileText}
              color="#34C759"
            />
            <ProgressRow
              label={t("stats.files_images")}
              value={stats.bookmarksByType.asset}
              total={stats.numBookmarks}
              icon={ImageIcon}
              color="#AF52DE"
            />
          </SectionCard>

          <SectionCard title={t("stats.saving_activity")} icon={Clock3}>
            <ActivityCharts stats={stats} />
          </SectionCard>

          <SectionCard title={t("stats.top_domains")} icon={Globe2}>
            <RankedList
              items={stats.topDomains.map(({ domain, count }) => ({
                label: domain,
                count,
              }))}
              emptyText={t("stats.domains_empty")}
            />
          </SectionCard>

          <SectionCard title={t("stats.most_used_tags")} icon={Tag}>
            <RankedList
              items={stats.tagUsage.map(({ name, count }) => ({
                label: name,
                count,
              }))}
              emptyText={t("stats.tags_empty")}
            />
          </SectionCard>

          <SectionCard title={t("stats.saved_with")} icon={Upload}>
            <SourcesList stats={stats} />
          </SectionCard>

          {assetsBySize.length > 0 ? (
            <SectionCard title={t("stats.storage_breakdown")} icon={Database}>
              {assetsBySize.map((asset) => (
                <ProgressRow
                  key={asset.type}
                  label={formatAssetType(asset.type, t)}
                  value={asset.totalSize}
                  total={stats.totalAssetSize}
                  color={colors.primary}
                  detail={`${getCountFormatter().format(asset.count)} ${t("stats.item", { count: asset.count })}`}
                  valueLabel={formatBytes(asset.totalSize)}
                />
              ))}
            </SectionCard>
          ) : null}
        </>
      )}
    </SettingsScreen>
  );
}
