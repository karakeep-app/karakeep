import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/lib/i18n/client";
import { MessageSquare } from "lucide-react";
import { useTheme } from "next-themes";

import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";

import { ContentRenderer } from "./types";

const EMBED_ORIGIN = "https://platform.twitter.com";

function extractTweetId(url: string): string | null {
  const patterns = [
    /(?:twitter\.com|x\.com)\/\w+\/status\/(\d+)/,
    /(?:twitter\.com|x\.com)\/i\/web\/status\/(\d+)/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return null;
}

function canRenderX(bookmark: ZBookmark): boolean {
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    return false;
  }

  const url = bookmark.content.url;
  return extractTweetId(url) !== null;
}

function TweetEmbed({ tweetId }: { tweetId: string }) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>();
  const [isUnavailable, setIsUnavailable] = useState(false);

  // The embed reports its height, and whether the post exists, in the messages
  // that X's own widgets.js listens to.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== EMBED_ORIGIN ||
        event.source !== iframeRef.current?.contentWindow
      ) {
        return;
      }
      const message = event.data?.["twttr.embed"];
      if (message?.method === "twttr.private.resize") {
        setHeight(message.params?.[0]?.height);
      } else if (message?.method === "twttr.private.no_results") {
        setIsUnavailable(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (isUnavailable) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        {t("preview.tweet_unavailable")}
      </p>
    );
  }

  const theme = resolvedTheme === "dark" ? "dark" : "light";
  return (
    <iframe
      ref={iframeRef}
      src={`${EMBED_ORIGIN}/embed/Tweet.html?id=${tweetId}&theme=${theme}&dnt=true`}
      title="X post"
      // The embed is a light page with a transparent background. Browsers paint
      // it white if the iframe's color scheme is dark.
      className="mx-auto h-full w-full max-w-[550px] border-0 [color-scheme:light]"
      style={{ height }}
      // The embed always shows a scrollbar otherwise, even at its full height.
      scrolling="no"
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
    />
  );
}

function XRendererComponent({ bookmark }: { bookmark: ZBookmark }) {
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    return null;
  }

  const tweetId = extractTweetId(bookmark.content.url);
  if (!tweetId) {
    return null;
  }

  return (
    <div className="h-full w-full overflow-auto p-4">
      <TweetEmbed key={tweetId} tweetId={tweetId} />
    </div>
  );
}

export const xRenderer: ContentRenderer = {
  id: "x",
  name: "X (Twitter)",
  icon: MessageSquare,
  canRender: canRenderX,
  component: XRendererComponent,
  priority: 10,
};
