import { useEffect, useState } from "react";
import { View } from "react-native";
import WebView from "react-native-webview";
import { Directory, File, Paths } from "expo-file-system";
import FullPageError from "@/components/FullPageError";
import QueryPageState from "@/components/QueryPageState";
import { Text } from "@/components/ui/Text";
import { useAssetUrl } from "@/lib/hooks";
import { useTranslation } from "@/lib/i18n/hooks";
import { useQuery } from "@tanstack/react-query";

import { ZBookmark } from "@karakeep/shared/types/bookmarks";

const PLAYER_HTML = `<!DOCTYPE html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<body style="margin:0;background:#000">
<video src="video.mp4" controls playsinline
  style="display:block;width:100vw;height:100vh"
  onerror="window.ReactNativeWebView.postMessage('error')"></video>`;

const VIDEOS = new Directory(Paths.cache, "videos");
// Left behind if the app was closed while a video was open.
if (VIDEOS.exists) {
  VIDEOS.delete();
}

/**
 * Plays the saved video from a temporary local copy. A web view's player can't
 * send the API key as a header, and the key must not end up in a URL.
 */
export default function BookmarkLinkVideoPreview({
  bookmark,
}: {
  bookmark: ZBookmark;
}) {
  const { t } = useTranslation();
  const asset = bookmark.assets.find((a) => a.assetType === "video");
  const assetSource = useAssetUrl(asset?.id ?? "");
  const [directory] = useState(
    () => new Directory(VIDEOS, Date.now().toString()),
  );
  const [failedToPlay, setFailedToPlay] = useState(false);

  const {
    data: playerUri,
    error,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["video", asset?.id, directory.uri],
    queryFn: async ({ signal }) => {
      try {
        directory.create({ intermediates: true, idempotent: true });
        await File.downloadFileAsync(
          assetSource.uri,
          new File(directory, "video.mp4"),
          { headers: assetSource.headers, idempotent: true, signal },
        );
        const player = new File(directory, "index.html");
        player.create({ overwrite: true });
        player.write(PLAYER_HTML);
        return player.uri;
      } catch {
        throw new Error(t("bookmarks.failed_load_video"));
      }
    },
    enabled: !!asset,
    staleTime: Infinity,
    gcTime: 0,
  });

  useEffect(
    () => () => {
      if (directory.exists) {
        directory.delete();
      }
    },
    [directory],
  );

  if (!asset) {
    return (
      <View className="flex-1 bg-background">
        <Text>{t("bookmarks.asset_no_video")}</Text>
      </View>
    );
  }

  if (failedToPlay) {
    return (
      <FullPageError
        error={t("bookmarks.failed_load_video")}
        onRetry={() => {
          setFailedToPlay(false);
          void refetch();
        }}
      />
    );
  }

  if (isFetching || error || !playerUri) {
    return (
      <QueryPageState error={isFetching ? null : error} onRetry={refetch} />
    );
  }

  return (
    <WebView
      source={{ uri: playerUri }}
      originWhitelist={["file://*"]}
      allowFileAccess
      allowingReadAccessToURL={directory.uri}
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      style={{ backgroundColor: "#000" }}
      onMessage={() => setFailedToPlay(true)}
    />
  );
}
