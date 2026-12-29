import BookmarkContentLoading from "@/components/bookmarks/BookmarkContentLoading";
import {
  BookmarkLinkArchivePreview,
  BookmarkLinkBrowserPreview,
  BookmarkLinkOverview,
  BookmarkLinkPdfPreview,
  BookmarkLinkReaderPreview,
  BookmarkLinkScreenshotPreview,
} from "@/components/bookmarks/BookmarkLinkPreview";
import BookmarkLinkVideoPreview from "@/components/bookmarks/BookmarkLinkVideoPreview";

import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import { isBookmarkStillCrawling } from "@karakeep/shared/utils/bookmarkUtils";

import { BookmarkLinkType } from "./BookmarkLinkTypeSelector";

interface BookmarkLinkViewProps {
  bookmark: ZBookmark;
  bookmarkPreviewType: BookmarkLinkType;
  onChangePreviewType: (type: BookmarkLinkType) => void;
}

export default function BookmarkLinkView({
  bookmark,
  bookmarkPreviewType,
  onChangePreviewType,
}: BookmarkLinkViewProps) {
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }

  // Every view but the browser one renders crawled content, so there's nothing
  // to show until the crawl is done.
  if (bookmarkPreviewType !== "browser" && isBookmarkStillCrawling(bookmark)) {
    return <BookmarkContentLoading />;
  }

  switch (bookmarkPreviewType) {
    case "overview":
      return (
        <BookmarkLinkOverview
          bookmark={bookmark}
          onChangePreviewType={onChangePreviewType}
        />
      );
    case "browser":
      return <BookmarkLinkBrowserPreview bookmark={bookmark} />;
    case "reader":
      return <BookmarkLinkReaderPreview bookmark={bookmark} />;
    case "screenshot":
      return <BookmarkLinkScreenshotPreview bookmark={bookmark} />;
    case "archive":
      return <BookmarkLinkArchivePreview bookmark={bookmark} />;
    case "pdf":
      return <BookmarkLinkPdfPreview bookmark={bookmark} />;
    case "video":
      return <BookmarkLinkVideoPreview bookmark={bookmark} />;
  }
}
