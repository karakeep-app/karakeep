import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "@/lib/auth/client";
import { formatLocalDate } from "@/lib/date-format";
import { useTranslation } from "@/lib/i18n/client";
import { useReaderSettings } from "@/lib/readerSettings";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import {
  getBookmarkDisplayTitle,
  getSourceUrl,
} from "@karakeep/shared/utils/bookmarkUtils";

import ArticleBanner, { useBannerImage } from "./ArticleBanner";
import { hostname } from "./SavedPageOverview";

const WORDS_READ_PER_MINUTE = 200;
// Enough to tell a few topics apart without covering up the image.
const MAX_COLLAPSED_TAGS = 6;

function estimateReadingMinutes(html: string) {
  const words = html
    .replace(/<[^>]+>/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_READ_PER_MINUTE));
}

/** Shares its cache entry with the article that ReaderView loads. */
export function useReadingMinutes(bookmarkId: string, enabled = true) {
  const api = useTRPC();
  const { data } = useQuery(
    api.bookmarks.getBookmark.queryOptions(
      {
        bookmarkId,
        includeContent: true,
      },
      {
        enabled,
        select: (data) =>
          data.content.type == BookmarkTypes.LINK && data.content.htmlContent
            ? estimateReadingMinutes(data.content.htmlContent)
            : null,
      },
    ),
  );
  return data;
}

/** Set after mount, as the server doesn't know the reader's timezone. */
function useLocalDay(date: Date | null | undefined) {
  const { i18n } = useTranslation();
  const [day, setDay] = useState("");
  const time = date?.getTime();
  useEffect(() => {
    setDay(
      time === undefined
        ? ""
        : formatLocalDate(new Date(time), "PP", i18n.language),
    );
  }, [time, i18n.language]);
  return day;
}

/**
 * Whether the title has scrolled out of view, for the bars above an article.
 * Also sees a title scrolled out of an ancestor that scrolls by itself.
 */
export function useTitleScrolledAway(chromeHeight = 0) {
  const [title, setTitle] = useState<HTMLHeadingElement | null>(null);
  const [isAway, setIsAway] = useState(false);
  useEffect(() => {
    if (!title) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setIsAway(!entry.isIntersecting),
      { rootMargin: `-${chromeHeight}px 0px 0px 0px` },
    );
    observer.observe(title);
    return () => {
      observer.disconnect();
      setIsAway(false);
    };
  }, [title, chromeHeight]);
  return { titleRef: setTitle, isTitleAway: isAway };
}

function BannerTags({ bookmark }: { bookmark: ZBookmark }) {
  const { data: session } = useSession();
  const [showAll, setShowAll] = useState(false);
  const isOwner = session?.user?.id === bookmark.userId;
  const tags = showAll
    ? bookmark.tags
    : bookmark.tags.slice(0, MAX_COLLAPSED_TAGS);
  const hiddenCount = bookmark.tags.length - tags.length;
  if (tags.length === 0) {
    return null;
  }
  const tagClass =
    "block min-w-0 max-w-full truncate rounded-full border border-white/30 bg-black/45 px-2.5 py-1 text-[13px] leading-4 text-white max-sm:py-2";
  // 44px to tap on phones, without the tag itself looking that big.
  const targetClass =
    "group/tag flex max-w-full items-center outline-none max-sm:h-11 max-sm:min-w-11";
  const interactiveTagClass = cn(
    tagClass,
    "transition-colors group-hover/tag:bg-black/70 group-focus-visible/tag:ring-[3px] group-focus-visible/tag:ring-white/60",
  );
  return (
    <div className="flex flex-wrap gap-1.5 font-sans max-sm:gap-y-0 print:hidden">
      {tags.map((tag) =>
        isOwner ? (
          <Link
            key={tag.id}
            href={`/dashboard/tags/${tag.id}`}
            className={targetClass}
          >
            <span className={interactiveTagClass}>{tag.name}</span>
          </Link>
        ) : (
          <span key={tag.id} className={cn(tagClass, "max-sm:my-1.5")}>
            {tag.name}
          </span>
        ),
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          className={targetClass}
          onClick={() => setShowAll(true)}
        >
          <span className={interactiveTagClass}>+{hiddenCount}</span>
        </button>
      )}
    </div>
  );
}

/**
 * The title, source and byline at the top of a reading column. Sizes itself in
 * em, so it follows the font size set on the column. A link with a usable image
 * gets them on top of it, in a banner that reaches past the column.
 */
export default function ArticleTitleBlock({
  bookmark,
  compactOnPhone,
  titleRef,
  column,
  bannerClassName,
  showBannerTags,
}: {
  bookmark: ZBookmark;
  compactOnPhone?: boolean;
  titleRef?: (title: HTMLHeadingElement | null) => void;
  /** The font and width of the article below, which the text lines up with. */
  column?: { fontFamily: string; fontSize: string; maxWidth: string };
  /** For undoing the padding around it, so it's full width on phones. */
  bannerClassName?: string;
  /** For places that don't show the bookmark's tags next to the article. */
  showBannerTags?: boolean;
}) {
  const { t } = useTranslation();
  const { settings } = useReaderSettings();
  const link =
    bookmark.content.type == BookmarkTypes.LINK ? bookmark.content : null;
  const image = useBannerImage(bookmark);
  const readingMinutes = useReadingMinutes(bookmark.id, !!link);
  const publishedDay = useLocalDay(link?.datePublished);
  const sourceUrl = getSourceUrl(bookmark);
  const details = [
    sourceUrl && (
      <a
        key="source"
        href={sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={t("preview.view_original")}
        className={cn(
          "inline-flex items-center gap-1 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 max-sm:min-h-11",
          image
            ? "hover:text-white focus-visible:ring-white/60"
            : "hover:text-foreground",
        )}
      >
        {hostname(sourceUrl)}
        <ExternalLink className="size-4" />
      </a>
    ),
    link?.author && t("preview.by_author", { author: link.author }),
    publishedDay && t("preview.published_on", { date: publishedDay }),
    readingMinutes && t("preview.reading_time", { minutes: readingMinutes }),
  ].filter(Boolean);

  const marginClass = cn("mb-8", compactOnPhone && "max-sm:mb-4");
  const heading = (
    <header
      className={cn(
        "space-y-4 lining-nums",
        compactOnPhone && "max-sm:space-y-1",
        !image && marginClass,
      )}
    >
      <h1
        ref={titleRef}
        className={cn(
          "break-words text-[2.25em] font-semibold max-sm:text-[1.875em]",
          compactOnPhone && "max-sm:text-[1.5em]",
          image && "text-white print:text-foreground",
        )}
        style={{ lineHeight: settings.lineHeight * 0.8 }}
      >
        {getBookmarkDisplayTitle(bookmark) ?? t("common.untitled")}
      </h1>
      {image && showBannerTags && <BannerTags bookmark={bookmark} />}
      {details.length > 0 && (
        // Every item leads with its dot, and the row starts a dot's width to the
        // left of the clipped edge, so the dot opening each line is cut off. The
        // 4px left inside the edge is room for the link's focus ring.
        <div className="-ml-1 overflow-x-clip pl-1">
          <div
            className={cn(
              "-ml-5 flex flex-wrap items-center gap-y-1 font-sans text-sm max-sm:gap-y-0",
              image
                ? "text-white/90 print:text-muted-foreground"
                : "text-muted-foreground",
            )}
          >
            {details.map((detail, i) => (
              <span key={i} className="flex min-w-0 items-center">
                <span aria-hidden className="w-5 shrink-0 text-center">
                  ·
                </span>
                {detail}
              </span>
            ))}
          </div>
        </div>
      )}
    </header>
  );
  const text = column ? (
    <div className="mx-auto" style={column}>
      {heading}
    </div>
  ) : (
    heading
  );

  return image ? (
    <ArticleBanner
      image={image}
      className={cn("sm:mx-auto sm:rounded-xl", marginClass, bannerClassName)}
      // Has the column's font as well, for its width in ch. That can get wider
      // than the banner usually is, plus the banner's own padding.
      style={{
        ...column,
        maxWidth: column
          ? `max(56rem, calc(${column.maxWidth} + 3rem))`
          : "56rem",
      }}
      contentClassName={cn("px-4 sm:px-6", compactOnPhone && "max-sm:px-3")}
    >
      {text}
    </ArticleBanner>
  ) : (
    text
  );
}
