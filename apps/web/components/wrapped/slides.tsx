"use client";

import type { TFunction } from "i18next";
import type { z } from "zod";
import { cn } from "@/lib/utils";

import type { zBookmarkSourceSchema } from "@karakeep/shared/types/bookmarks";
import type { zWrappedStatsResponseSchema } from "@karakeep/shared/types/users";

import { Overprint } from "./Overprint";

export type WrappedStats = z.infer<typeof zWrappedStatsResponseSchema>;
type BookmarkSource = z.infer<typeof zBookmarkSourceSchema>;

// Blue and pink multiplied. Used for the densest marks.
const VIOLET = "#2F1695";

export interface SlideContext {
  stats: WrappedStats;
  t: TFunction;
  userName?: string;
  fmt: Formatters;
}

export interface Formatters {
  number: (n: number) => string;
  hour: (h: number) => string;
  weekday: (d: number) => string;
  monthNarrow: (m: number) => string;
  // A YYYY-MM-DD key.
  day: (key: string) => string;
  // An instant, in the user's timezone.
  instant: (d: Date) => string;
}

export function makeFormatters(
  locale: string | undefined,
  timeZone: string,
): Formatters {
  // Fall back to the browser's locale, or timezone, if we're handed one Intl
  // doesn't know.
  const make = <T,>(build: (locale: string | undefined) => T): T => {
    try {
      return build(locale);
    } catch {
      return build(undefined);
    }
  };
  const number = make((l) => new Intl.NumberFormat(l));
  const dateFormat = (options: Intl.DateTimeFormatOptions) =>
    make((l) => new Intl.DateTimeFormat(l, { timeZone: "UTC", ...options }));
  const hour = dateFormat({ hour: "numeric" });
  const weekday = dateFormat({ weekday: "long" });
  const monthNarrow = dateFormat({ month: "narrow" });
  const day = dateFormat({ month: "long", day: "numeric" });
  let instant: Intl.DateTimeFormat;
  try {
    instant = dateFormat({ month: "long", day: "numeric", timeZone });
  } catch {
    instant = day;
  }
  return {
    number: (n) => number.format(n),
    hour: (h) => hour.format(Date.UTC(2026, 0, 1, h)),
    // 2026-01-04 is a Sunday.
    weekday: (d) => weekday.format(Date.UTC(2026, 0, 4 + d)),
    monthNarrow: (m) => monthNarrow.format(Date.UTC(2026, m - 1, 1)),
    day: (key) =>
      day.format(
        Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8)),
      ),
    instant: (d) => instant.format(d),
  };
}

// The font size, in container width units, at which a run of big condensed
// figures fills the card without overflowing it.
function fitSize(text: string, max: number, width = 84) {
  // Condensed heavy figures are roughly half an em wide.
  return Math.min(max, width / Math.max(1, text.length * 0.52));
}

// Keep this after any text size in cn(): tailwind-merge drops a line height
// that comes before a font size.
const display =
  "font-extrabold leading-[0.82] tracking-[-0.02em] [font-stretch:75%]";
const lead = "text-[6.4cqw] font-semibold leading-[1.1] [font-stretch:88%]";
const body = "text-[4.4cqw] leading-[1.35]";
const small = "text-[3.4cqw] leading-[1.3]";

function Frame({
  children,
  year,
  className,
}: {
  children: React.ReactNode;
  year: number;
  className?: string;
}) {
  return (
    <div className="flex h-full flex-col p-[7cqw]">
      <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
        {children}
      </div>
      <div
        className={cn(
          small,
          "mt-[5cqw] flex items-baseline justify-between font-semibold",
        )}
      >
        <span>Karakeep</span>
        <span className="tabular-nums">{year}</span>
      </div>
    </div>
  );
}

function BigNumber({ value, max = 44 }: { value: string; max?: number }) {
  return (
    <Overprint className={cn(display, "tabular-nums")} as="p">
      <span style={{ fontSize: `${fitSize(value, max)}cqw` }}>{value}</span>
    </Overprint>
  );
}

function CoverSlide({ stats, t, userName }: SlideContext) {
  const year = String(stats.year);
  return (
    <Frame year={stats.year} className="justify-between">
      <p className={cn(body, "font-medium")}>{userName}</p>
      <h1 className="-mx-[1cqw]">
        <Overprint className={cn("text-[62cqw] tabular-nums", display)}>
          <span className="block">{year.slice(0, 2)}</span>
          <span className="block">{year.slice(2)}</span>
        </Overprint>
        <span className="sr-only">{t("wrapped.title", { year })}</span>
      </h1>
      <div className="space-y-[2.5cqw]">
        <p className={lead}>{t("wrapped.cover.title")}</p>
        <p className={body}>{t("wrapped.cover.hint")}</p>
      </div>
    </Frame>
  );
}

function TotalSlide({ stats, t, fmt }: SlideContext) {
  const { link, text, asset } = stats.bookmarksByType;
  const total = Math.max(1, link + text + asset);
  const parts = [
    { key: "links", value: link, color: "var(--kk-blue)" },
    { key: "notes", value: text, color: "var(--kk-pink)" },
    { key: "files", value: asset, color: VIOLET },
  ] as const;
  return (
    <Frame year={stats.year} className="justify-center gap-[4cqw]">
      <p className={lead}>{t("wrapped.total.before", { year: stats.year })}</p>
      <BigNumber value={fmt.number(stats.totalBookmarks)} />
      <p className={lead}>
        {t("wrapped.total.after", { count: stats.totalBookmarks })}
      </p>
      <div className="mt-[6cqw] space-y-[3cqw]">
        <div className="flex h-[5cqw] w-full overflow-hidden">
          {parts.map(
            (p) =>
              p.value > 0 && (
                <span
                  key={p.key}
                  style={{
                    width: `${(p.value / total) * 100}%`,
                    background: p.color,
                  }}
                />
              ),
          )}
        </div>
        <dl className={cn(small, "grid grid-cols-3 gap-[3cqw]")}>
          {parts.map((p) => (
            <div key={p.key}>
              <dt className="flex items-center gap-[1.5cqw]">
                <span
                  aria-hidden
                  className="inline-block size-[2.4cqw] rounded-full"
                  style={{ background: p.color }}
                />
                {t(`wrapped.total.${p.key}`)}
              </dt>
              <dd className="text-[5.6cqw] font-bold tabular-nums [font-stretch:80%]">
                {fmt.number(p.value)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Frame>
  );
}

function CalendarSlide({ stats, t, fmt }: SlideContext) {
  const counts = new Map(stats.dailyActivity.map((d) => [d.date, d.count]));
  const max = Math.max(1, ...stats.dailyActivity.map((d) => d.count));
  const inkFor = (count: number) => {
    if (count === 0) return undefined;
    if (count <= Math.max(1, max * 0.25)) return "var(--kk-pink)";
    if (count <= max * 0.6) return "var(--kk-blue)";
    return VIOLET;
  };
  const daysIn = (month: number) =>
    new Date(Date.UTC(stats.year, month, 0)).getUTCDate();

  return (
    <Frame year={stats.year} className="justify-center gap-[4cqw]">
      <div>
        <BigNumber value={fmt.number(stats.activeDays)} max={40} />
        <p className={cn(lead, "mt-[3cqw]")}>
          {t("wrapped.calendar.after", { count: stats.activeDays })}
        </p>
      </div>
      <div
        aria-hidden
        className="grid grid-cols-[auto_1fr] items-center gap-x-[2cqw] gap-y-[1.1cqw]"
      >
        {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => (
          <div key={month} className="contents">
            <span className="w-[3cqw] text-[2.8cqw] font-semibold leading-none">
              {fmt.monthNarrow(month)}
            </span>
            <div className="grid grid-cols-[repeat(31,1fr)] gap-[0.5cqw]">
              {Array.from({ length: 31 }, (_, d) => d + 1).map((day) => {
                if (day > daysIn(month)) return <span key={day} />;
                const key = `${stats.year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const count = counts.get(key) ?? 0;
                const ink = inkFor(count);
                return (
                  <span
                    key={day}
                    title={
                      count > 0
                        ? t("wrapped.calendar.day", {
                            date: fmt.day(key),
                            count,
                          })
                        : undefined
                    }
                    className={cn(
                      "aspect-square rounded-full",
                      !ink && "scale-[0.4] bg-[var(--kk-blue)] opacity-30",
                    )}
                    style={ink ? { background: ink } : undefined}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className={cn(body, "space-y-[1.5cqw]")}>
        {stats.longestStreak > 1 && (
          <p>{t("wrapped.calendar.streak", { count: stats.longestStreak })}</p>
        )}
        {stats.mostActiveDay && (
          <p>
            {t("wrapped.calendar.busiest", {
              date: fmt.day(stats.mostActiveDay.date),
              count: stats.mostActiveDay.count,
            })}
          </p>
        )}
      </div>
    </Frame>
  );
}

function RhythmSlide({ stats, t, fmt }: SlideContext) {
  const max = Math.max(1, ...stats.hourlyActivity);
  return (
    <Frame year={stats.year} className="justify-center gap-[4cqw]">
      <BigNumber value={fmt.hour(stats.peakHour)} max={40} />
      <p className={lead}>{t("wrapped.rhythm.after")}</p>
      <figure className="mt-[4cqw]">
        <div
          role="img"
          aria-label={t("wrapped.rhythm.chart")}
          className="flex h-[30cqw] items-end gap-[0.8cqw] border-b-[0.5cqw] border-[var(--kk-blue)]"
        >
          {stats.hourlyActivity.map((count, hour) => (
            <span
              key={hour}
              className="flex-1"
              style={{
                height: `${Math.max(2, (count / max) * 100)}%`,
                background:
                  hour === stats.peakHour ? "var(--kk-pink)" : "var(--kk-blue)",
                opacity: count === 0 ? 0.3 : 1,
              }}
            />
          ))}
        </div>
        <div
          aria-hidden
          className={cn(small, "mt-[1.5cqw] grid grid-cols-4 tabular-nums")}
        >
          {[0, 6, 12, 18].map((h) => (
            <span key={h}>{fmt.hour(h)}</span>
          ))}
        </div>
      </figure>
      <p className={cn(body, "mt-[2cqw]")}>
        {t("wrapped.rhythm.weekday", { day: fmt.weekday(stats.peakDayOfWeek) })}
      </p>
    </Frame>
  );
}

function SitesSlide({ stats, t, fmt }: SlideContext) {
  const [top, ...rest] = stats.topDomains;
  return (
    <Frame year={stats.year} className="justify-center">
      <p className={lead}>{t("wrapped.sites.title")}</p>
      <ol className="mt-[7cqw]">
        <li className="mb-[5cqw]">
          <Overprint className={cn(display, "break-all")}>
            <span style={{ fontSize: `${fitSize(top.domain, 20, 150)}cqw` }}>
              {top.domain}
            </span>
          </Overprint>
          <p className={cn(body, "mt-[2cqw]")}>
            {t("wrapped.sites.count", { count: top.count })}
          </p>
        </li>
        {rest.map((d, i) => (
          <li
            key={d.domain}
            className="flex items-baseline gap-[3cqw] border-t-[0.4cqw] border-[var(--kk-blue)] py-[2.4cqw]"
          >
            <span className={cn(small, "w-[4cqw] font-bold tabular-nums")}>
              {i + 2}
            </span>
            <span className="min-w-0 flex-1 truncate text-[5.4cqw] font-semibold [font-stretch:85%]">
              {d.domain}
            </span>
            <span className={cn(small, "tabular-nums")}>
              {fmt.number(d.count)}
            </span>
          </li>
        ))}
      </ol>
    </Frame>
  );
}

function TagsSlide({ stats, t }: SlideContext) {
  const max = Math.max(1, ...stats.topTags.map((tag) => tag.count));
  return (
    <Frame year={stats.year} className="justify-center">
      <p className={lead}>{t("wrapped.tags.title")}</p>
      <ul className="mt-[6cqw] space-y-[1cqw]">
        {stats.topTags.map((tag, i) => {
          // Scale by count, then shrink long names so they stay on the card.
          const size = Math.min(
            9 + 13 * Math.sqrt(tag.count / max),
            fitSize(`#${tag.name}`, 30, 100),
          );
          return (
            <li
              key={tag.name}
              className={cn(display, "break-words mix-blend-multiply")}
              style={{
                fontSize: `${size}cqw`,
                color: i % 2 === 0 ? "var(--kk-blue)" : "var(--kk-pink)",
              }}
            >
              #{tag.name}
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

const SOURCE_LABELS = {
  api: "wrapped.sources.api",
  web: "wrapped.sources.web",
  extension: "wrapped.sources.extension",
  cli: "wrapped.sources.cli",
  mobile: "wrapped.sources.mobile",
  singlefile: "wrapped.sources.singlefile",
  rss: "wrapped.sources.rss",
  import: "wrapped.sources.import",
} as const satisfies Record<BookmarkSource, string>;

function SourcesSlide({ stats, t, fmt }: SlideContext) {
  const sources = stats.bookmarksBySource.slice(0, 6);
  const max = Math.max(1, ...sources.map((s) => s.count));
  return (
    <Frame year={stats.year} className="justify-center">
      <p className={lead}>{t("wrapped.sources.title")}</p>
      <ul className="mt-[8cqw] space-y-[4.5cqw]">
        {sources.map((s, i) => (
          <li key={s.source ?? "unknown"}>
            <div
              className={cn(
                body,
                "flex items-baseline justify-between gap-[3cqw]",
              )}
            >
              <span className="font-semibold">
                {t(
                  s.source
                    ? SOURCE_LABELS[s.source]
                    : "wrapped.sources.unknown",
                )}
              </span>
              <span className="tabular-nums">{fmt.number(s.count)}</span>
            </div>
            <div
              className="mt-[1.5cqw] h-[3.2cqw]"
              style={{
                width: `${Math.max(2, (s.count / max) * 100)}%`,
                background: i === 0 ? "var(--kk-pink)" : "var(--kk-blue)",
              }}
            />
          </li>
        ))}
      </ul>
    </Frame>
  );
}

function ExtrasSlide({ stats, t, fmt }: SlideContext) {
  const figures = [
    { key: "favourites", value: stats.totalFavorites },
    { key: "highlights", value: stats.totalHighlights },
    { key: "tags_created", value: stats.totalTags },
    { key: "lists_created", value: stats.totalLists },
  ] as const;
  const first = stats.firstBookmark;
  return (
    <Frame year={stats.year} className="justify-center gap-[10cqw]">
      {first && (
        <div className="space-y-[3cqw]">
          <p className={lead}>
            {first.title
              ? t("wrapped.extras.first_save", {
                  date: fmt.instant(new Date(first.createdAt)),
                })
              : t("wrapped.extras.first_save_untitled", {
                  date: fmt.instant(new Date(first.createdAt)),
                })}
          </p>
          {first.title && (
            <p className="line-clamp-3 border-l-[1.2cqw] border-[var(--kk-pink)] pl-[3.5cqw] text-[5.4cqw] font-medium leading-[1.25]">
              {first.title}
            </p>
          )}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-[6cqw] gap-y-[7cqw]">
        {figures.map((f) => (
          // The figure leads visually; the label comes first for readers.
          <div key={f.key} className="flex flex-col-reverse">
            <dt className={cn(body, "mt-[1.5cqw] font-medium")}>
              {t(`wrapped.extras.${f.key}`)}
            </dt>
            <dd>
              <Overprint className={cn("text-[17cqw] tabular-nums", display)}>
                {fmt.number(f.value)}
              </Overprint>
            </dd>
          </div>
        ))}
      </dl>
    </Frame>
  );
}

function SummarySlide({ stats, t, userName, fmt }: SlideContext) {
  const rows = [
    {
      label: t("wrapped.summary.saves"),
      value: fmt.number(stats.totalBookmarks),
    },
    {
      label: t("wrapped.summary.active_days"),
      value: fmt.number(stats.activeDays),
    },
    {
      label: t("wrapped.summary.streak"),
      value: t("wrapped.summary.streak_value", { count: stats.longestStreak }),
    },
    { label: t("wrapped.summary.peak_hour"), value: fmt.hour(stats.peakHour) },
    stats.topDomains[0] && {
      label: t("wrapped.summary.top_site"),
      value: stats.topDomains[0].domain,
    },
    stats.topTags[0] && {
      label: t("wrapped.summary.top_tag"),
      value: `#${stats.topTags[0].name}`,
    },
  ].filter((r): r is { label: string; value: string } => !!r);
  const year = String(stats.year);
  return (
    <Frame year={stats.year} className="justify-between">
      <div>
        <Overprint
          className={cn("-mx-[0.6cqw] text-[34cqw] tabular-nums", display)}
        >
          {year}
        </Overprint>
        {userName && <p className={cn(lead, "mt-[3cqw]")}>{userName}</p>}
      </div>
      <dl>
        {rows.map((r) => (
          <div
            key={r.label}
            className="flex items-baseline justify-between gap-[4cqw] border-t-[0.4cqw] border-[var(--kk-blue)] py-[2.2cqw]"
          >
            <dt className={body}>{r.label}</dt>
            <dd className="min-w-0 truncate text-[5.6cqw] font-bold tabular-nums [font-stretch:82%]">
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
    </Frame>
  );
}

export interface SlideDef {
  key: string;
  render: (ctx: SlideContext) => React.ReactNode;
}

export function buildSlides(stats: WrappedStats): SlideDef[] {
  const slides: (SlideDef | false)[] = [
    { key: "cover", render: (c) => <CoverSlide {...c} /> },
    { key: "total", render: (c) => <TotalSlide {...c} /> },
    stats.activeDays > 0 && {
      key: "calendar",
      render: (c) => <CalendarSlide {...c} />,
    },
    stats.totalBookmarks > 0 && {
      key: "rhythm",
      render: (c) => <RhythmSlide {...c} />,
    },
    stats.topDomains.length > 0 && {
      key: "sites",
      render: (c) => <SitesSlide {...c} />,
    },
    stats.topTags.length > 0 && {
      key: "tags",
      render: (c) => <TagsSlide {...c} />,
    },
    stats.bookmarksBySource.length > 0 && {
      key: "sources",
      render: (c) => <SourcesSlide {...c} />,
    },
    { key: "extras", render: (c) => <ExtrasSlide {...c} /> },
    { key: "summary", render: (c) => <SummarySlide {...c} /> },
  ];
  return slides.filter((s): s is SlideDef => !!s);
}
