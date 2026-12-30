import { useState } from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";

import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import { getBookmarkLinkImageUrl } from "@karakeep/shared/utils/bookmarkUtils";

// Images smaller than this are icons or tracking pixels, not pictures.
const MIN_IMAGE_SIZE = 200;
// Past this, an image that's fine on a phone looks blurry on a wide screen.
const MAX_UPSCALE = 2;

function isTooSmall({
  naturalWidth,
  naturalHeight,
  clientWidth,
  clientHeight,
}: HTMLImageElement) {
  return (
    Math.min(naturalWidth, naturalHeight) < MIN_IMAGE_SIZE ||
    Math.max(clientWidth / naturalWidth, clientHeight / naturalHeight) >
      MAX_UPSCALE
  );
}

/** The image to open a link's article with, until it turns out to be unusable. */
export function useBannerImage(bookmark: ZBookmark) {
  const [unusableUrl, setUnusableUrl] = useState<string | null>(null);
  const link =
    bookmark.content.type == BookmarkTypes.LINK ? bookmark.content : null;
  const url = link && getBookmarkLinkImageUrl(link)?.url;
  if (!link || !url || url === unusableUrl) {
    return null;
  }
  return {
    url,
    isScreenshot: !link.imageAssetId && !!link.screenshotAssetId,
    onUnusable: () => setUnusableUrl(url),
  };
}

/** Prints as just what's on top of it, without the image. */
export default function ArticleBanner({
  image,
  className,
  style,
  contentClassName,
  children,
}: {
  image: NonNullable<ReturnType<typeof useBannerImage>>;
  className?: string;
  style?: React.CSSProperties;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  return (
    <div
      className={cn(
        // The top padding keeps a strip of image clear above long titles.
        "relative flex min-h-[clamp(18rem,45vh,28rem)] flex-col justify-end overflow-hidden bg-neutral-900 pt-16 print:mx-0 print:mt-0 print:block print:min-h-0 print:bg-transparent print:p-0",
        // Without an edge, a white image runs into the page around it.
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-foreground/15 print:after:hidden",
        className,
      )}
      style={style}
    >
      <Image
        key={image.url}
        src={image.url}
        alt=""
        fill
        unoptimized
        className={cn(
          "object-cover transition-opacity duration-200 print:hidden",
          // The middle of a page is a fragment of text, the top is what it looks like
          image.isScreenshot ? "object-top" : "dark:brightness-95",
          loadedUrl !== image.url && "opacity-0",
        )}
        onLoad={({ currentTarget }) =>
          isTooSmall(currentTarget)
            ? image.onUnusable()
            : setLoadedUrl(image.url)
        }
        onError={image.onUnusable}
      />
      {/* The scrim sits behind the text itself, so however long that gets, it's
          always on the dark part. */}
      <div
        className={cn(
          "relative bg-[linear-gradient(transparent,rgb(0_0_0/0.6)_5rem,rgb(0_0_0/0.75))] pb-6 pt-20 print:bg-none print:p-0",
          contentClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
