import Image from "next/image";
import { BookmarkMarkdownComponent } from "@/components/dashboard/bookmarks/BookmarkMarkdownComponent";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useTranslation } from "@/lib/i18n/client";
import { Pencil } from "lucide-react";

import type { ZBookmarkTypeText } from "@karakeep/shared/types/bookmarks";
import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";

import ArticleTitleBlock from "./ArticleTitleBlock";

export function TextContentSection({
  bookmark,
  onEdit,
}: {
  bookmark: ZBookmark;
  /** Opens the note's editor. Left out when it can't be edited. */
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  if (bookmark.content.type != BookmarkTypes.TEXT) {
    throw new Error("Invalid content type");
  }
  const banner = bookmark.assets.find(
    (asset) => asset.assetType == "bannerImage",
  );

  return (
    <ScrollArea className="h-full">
      {banner && (
        <div className="relative h-52 min-w-full">
          <Image
            alt="banner"
            src={getAssetUrl(banner.id)}
            width={0}
            height={0}
            unoptimized
            layout="fill"
            objectFit="cover"
          />
        </div>
      )}
      <div className="tts-reader mx-auto max-w-3xl px-4 py-4">
        {/* Without a title of its own, a note just starts with its first line. */}
        {bookmark.title && (
          <ArticleTitleBlock bookmark={bookmark} compactOnPhone />
        )}
        {onEdit && (
          <Button
            variant="outline"
            size="sm"
            className="mb-3 text-muted-foreground hover:text-foreground max-sm:h-11 [@media(pointer:coarse)]:h-11"
            onClick={onEdit}
          >
            <Pencil className="size-4" />
            {t("preview.edit_note")}
          </Button>
        )}
        <BookmarkMarkdownComponent>
          {bookmark as ZBookmarkTypeText}
        </BookmarkMarkdownComponent>
      </div>
    </ScrollArea>
  );
}
