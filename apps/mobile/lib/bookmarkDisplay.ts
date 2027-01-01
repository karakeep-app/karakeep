import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import {
  getBookmarkTitle,
  getBookmarkDisplayTitle as getSharedDisplayTitle,
  getTextDisplayTitle,
} from "@karakeep/shared/utils/bookmarkUtils";
import { getDisplayDomain } from "@karakeep/shared/utils/url";

import { getIntlLocale, i18n } from "@/lib/i18n";
import { isAfter, subYears } from "date-fns";

/** What to call a bookmark, with a stand-in for one that has nothing to go by. */
export function getBookmarkDisplayTitle(bookmark: ZBookmark): string {
  return (
    getSharedDisplayTitle(bookmark) ??
    (bookmark.content.type === BookmarkTypes.ASSET
      ? i18n.t("bookmarks.photo_title")
      : i18n.t("bookmarks.untitled"))
  );
}

/** The note text to show under the title, without repeating a derived title. */
export function getNoteBody(bookmark: ZBookmark): string {
  if (bookmark.content.type !== BookmarkTypes.TEXT) {
    return "";
  }
  const text = bookmark.content.text.trim();
  if (getBookmarkTitle(bookmark)?.trim()) {
    return text;
  }
  const lines = text.split("\n");
  const titleLine = lines.findIndex((line) => getTextDisplayTitle(line));
  // Only the title's line goes, so a code fence opened above it stays.
  return lines
    .filter((_, i) => i !== titleLine)
    .join("\n")
    .trim();
}

/** The day a bookmark was saved, with the year only once it's a while ago. */
export function formatSavedDate(createdAt: Date): string {
  // Intl puts the day and month in each language's own order ("Nov 8", "8 lis").
  return createdAt.toLocaleDateString(getIntlLocale(), {
    month: "short",
    day: "numeric",
    year: isAfter(createdAt, subYears(new Date(), 1)) ? undefined : "numeric",
  });
}

export function getDisplayHost(url: string): string {
  return getDisplayDomain(url, { includePort: true });
}
