import type { HostInstance } from "react-native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Text as RNText,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ImageView from "react-native-image-viewing";
import WebView from "react-native-webview";
import {
  ShouldStartLoadRequest,
  WebViewSourceUri,
} from "react-native-webview/lib/WebViewTypes";
import { Image } from "expo-image";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import * as WebBrowser from "expo-web-browser";
import QueryPageState from "@/components/QueryPageState";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  formatSavedDate,
  getBookmarkDisplayTitle,
  getDisplayHost,
} from "@/lib/bookmarkDisplay";
import { loadImageDataUri } from "@/lib/imageDataUri";
import { buildApiHeaders, cn } from "@/lib/utils";
import { useAssetUrl } from "@/lib/hooks";
import { isIOS26, shouldUseGlassPill } from "@/lib/ios";
import {
  getOfflineLibraryScope,
  useOfflineArticleContent,
} from "@/lib/offlineLibrary";
import {
  MOBILE_FONT_FAMILIES,
  useReaderSettings,
  WEBVIEW_FONT_FAMILIES,
} from "@/lib/readerSettings";
import { READABLE_CONTENT_MAX_WIDTH, useShowSidebar } from "@/lib/responsive";
import useAppSettings from "@/lib/settings";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import {
  useCommonActions,
  useCommonStrings,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, X } from "lucide-react-native";

import {
  useCreateHighlight,
  useDeleteHighlight,
  useUpdateHighlight,
} from "@karakeep/shared-react/hooks/highlights";
import { useReadingProgress } from "@karakeep/shared-react/hooks/reading-progress";
import { useWhoAmI } from "@karakeep/shared-react/hooks/users";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import { getBookmarkLinkImageUrl } from "@karakeep/shared/utils/bookmarkUtils";
import type { ReadingPosition } from "@karakeep/shared/utils/reading-progress-dom";

import type { BookmarkLinkType } from "./BookmarkLinkTypeSelector";
import type { ReaderTitlePosition } from "./ReaderHeading";
import BookmarkHtmlHighlighterDom from "./BookmarkHtmlHighlighterDom";
import OverviewHeading from "./OverviewHeading";
import { PDFViewer } from "./PDFViewer";

/** What the reader or overview and the screen around it tell each other. */
export const ReaderChromeContext = createContext<{
  /** Shown behind the title, with the header floating over it. */
  image: ReturnType<typeof getBookmarkLinkImageUrl>;
  onImageUnusable: () => void;
  /** Whether the header is on top of the image, rather than scrolled past it. */
  setHeaderOverImage: (isOverImage: boolean) => void;
  /** Hides the floating toolbar while someone is reading. */
  setToolbarHidden: (hidden: boolean) => void;
}>({
  image: null,
  onImageUnusable: () => undefined,
  setHeaderOverImage: () => undefined,
  setToolbarHidden: () => undefined,
});

const HIGHLIGHT_HINT_KEY = "reader-highlight-hint-seen";

function openUrlExternally(url: string) {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    void WebBrowser.openBrowserAsync(url);
  } else if (
    url.startsWith("mailto:") ||
    url.startsWith("tel:") ||
    url.startsWith("sms:")
  ) {
    void Linking.openURL(url);
  }
  // Ignore javascript: and other schemes
}

export function BookmarkLinkBrowserPreview({
  bookmark,
}: {
  bookmark: ZBookmark;
}) {
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }

  const bookmarkUrl = bookmark.content.url;

  const onShouldStartLoadWithRequest = useCallback(
    (request: ShouldStartLoadRequest) => {
      const bookmarkOrigin = new URL(bookmarkUrl).origin;
      if (request.url.startsWith(bookmarkOrigin)) {
        return true;
      }
      // Embeds, trackers and redirects load in place. Only a person tapping a
      // link should open something else, or a captcha frame can pop up a sheet.
      if (!request.isTopFrame || request.navigationType !== "click") {
        return true;
      }
      openUrlExternally(request.url);
      return false;
    },
    [bookmarkUrl],
  );

  return (
    <WebView
      startInLoadingState={true}
      mediaPlaybackRequiresUserAction={true}
      source={{ uri: bookmarkUrl }}
      setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
    />
  );
}

export function BookmarkLinkPdfPreview({ bookmark }: { bookmark: ZBookmark }) {
  const { t } = useTranslation();
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }

  const asset = bookmark.assets.find((r) => r.assetType == "pdf");

  const assetSource = useAssetUrl(asset?.id ?? "");

  if (!asset) {
    return (
      <View className="flex-1 bg-background">
        <Text>{t("bookmarks.asset_no_pdf")}</Text>
      </View>
    );
  }

  return (
    <View className="flex flex-1">
      <PDFViewer source={assetSource.uri ?? ""} headers={assetSource.headers} />
    </View>
  );
}

export function BookmarkLinkReaderPreview({
  bookmark,
}: {
  bookmark: ZBookmark;
}) {
  const { t } = useTranslation();
  const actions = useCommonActions();
  const { isDarkColorScheme: isDark, colors } = useColorScheme();
  const { highlightId } = useLocalSearchParams<{ highlightId?: string }>();
  const insets = useSafeAreaInsets();
  const { settings: readerSettings } = useReaderSettings();
  const { settings } = useAppSettings();
  const api = useTRPC();
  const offlineHtmlContent = useOfflineArticleContent(
    getOfflineLibraryScope(settings),
    bookmark.id,
  );

  const {
    data: bookmarkWithContent,
    error,
    refetch,
  } = useQuery(
    api.bookmarks.getBookmark.queryOptions({
      bookmarkId: bookmark.id,
      includeContent: true,
    }),
  );
  // Undefined until it loads. The heading shows in the meantime.
  const htmlContent =
    bookmarkWithContent?.content.type === BookmarkTypes.LINK
      ? (bookmarkWithContent.content.htmlContent ?? "")
      : offlineHtmlContent;
  const isContentLoaded = htmlContent !== undefined;
  const connectionStatus = useConnectionStatus();
  const isOffline =
    connectionStatus === "device-offline" ||
    connectionStatus === "server-unreachable";

  const { data: highlights } = useQuery(
    api.highlights.getForBookmark.queryOptions({
      bookmarkId: bookmark.id,
    }),
  );

  const { toast } = useToast();
  const { somethingWentWrong } = useCommonStrings();
  // Closing the dock and selecting again retries.
  const { mutate: createHighlight } = useCreateHighlight({
    onError: () =>
      toast({
        message: somethingWentWrong,
        variant: "destructive",
        showProgress: false,
      }),
  });
  const { mutate: updateHighlight } = useUpdateHighlight();
  const { mutate: deleteHighlight } = useDeleteHighlight();

  const {
    showBanner,
    bannerPercent,
    onContinue,
    onDismiss,
    restorePosition,
    readingProgressOffset,
    readingProgressAnchor,
    onSavePosition,
    onScrollPositionChange,
  } = useReadingProgress({
    bookmarkId: bookmark.id,
  });

  // Leaving the reader tears down its web view before it can report back, so
  // save the last position it told us about.
  const lastPosition = useRef<ReadingPosition | null>(null);
  const saveLastPosition = useRef(onSavePosition);
  saveLastPosition.current = onSavePosition;
  useEffect(
    () => () => {
      if (lastPosition.current && lastPosition.current.offset > 0) {
        saveLastPosition.current(lastPosition.current);
      }
    },
    [],
  );

  const dockLabels = useMemo(
    () => ({
      chooseColor: t("highlights.dock_choose_color"),
      saved: t("highlights.dock_saved"),
      colorGroup: t("highlights.dock_color_group"),
      colors: {
        yellow: t("highlights.dock_color_yellow"),
        red: t("highlights.dock_color_red"),
        green: t("highlights.dock_color_green"),
        blue: t("highlights.dock_color_blue"),
      },
      deleteHighlight: t("highlights.dock_delete"),
      saveNote: t("highlights.dock_save_note"),
      close: actions.close,
      addNote: t("highlights.dock_add_note"),
    }),
    [t, actions.close],
  );

  // Nothing on screen says selecting text can create a highlight, so say it once.
  useEffect(() => {
    if (highlightId) {
      return;
    }
    void AsyncStorage.getItem(HIGHLIGHT_HINT_KEY).then((seen) => {
      if (!seen) {
        void AsyncStorage.setItem(HIGHLIGHT_HINT_KEY, "1");
        toast({
          message: t("bookmarks.highlight_tip"),
          duration: 4000,
          showProgress: false,
        });
      }
    });
  }, []);

  const { image, onImageUnusable, setHeaderOverImage, setToolbarHidden } =
    useContext(ReaderChromeContext);
  const [titlePosition, setTitlePosition] =
    useState<ReaderTitlePosition | null>(null);
  const headerHeight = useHeaderHeight();
  const showSidebar = useShowSidebar();
  const router = useRouter();
  const { data: currentUser } = useWhoAmI();

  const hasImage = !!image;
  useEffect(() => {
    setHeaderOverImage(hasImage && titlePosition === "visible");
    return () => setHeaderOverImage(false);
  }, [hasImage, titlePosition, setHeaderOverImage]);

  // Other views don't scroll the toolbar back in, so don't leave it hidden.
  useEffect(() => () => setToolbarHidden(false), [setToolbarHidden]);

  const lastOffsetForDirection = useRef(0);
  const [viewingImage, setViewingImage] = useState<string | null>(null);

  const handleLinkPress = useCallback((url: string) => {
    openUrlExternally(url);
  }, []);

  const handleImagePress = useCallback((src: string) => {
    setViewingImage(src);
  }, []);

  if (!isContentLoaded && (error || isOffline)) {
    return <QueryPageState error={error} onRetry={refetch} />;
  }

  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }

  const link = bookmark.content;
  const headerInset = hasImage ? headerHeight : 0;

  // Same as the screen behind it, so short articles don't end in a seam.
  const readerBackground = isDark ? "#000000" : "#f2f2f7";
  const scrimColor = showSidebar && !isDark ? readerBackground : "#000000";
  // Glass buttons bring their own background. Others need the scrim to stay
  // strong for the whole header, to be readable on a bright image.
  const headerScrim = isIOS26
    ? `linear-gradient(${scrimColor}99, ${scrimColor}00)`
    : `linear-gradient(${scrimColor}99, ${scrimColor}80 calc(100% - 24px), ${scrimColor}00)`;
  const contentStyle: React.CSSProperties = {
    fontFamily: WEBVIEW_FONT_FAMILIES[readerSettings.fontFamily],
    fontSize: `${readerSettings.fontSize}px`,
    lineHeight: String(readerSettings.lineHeight),
    color: isDark ? "#e5e7eb" : "#374151",
    padding: "20px 24px",
    background: readerBackground,
    // Keep lines at a readable length on tablets.
    maxWidth: `${READABLE_CONTENT_MAX_WIDTH}px`,
    margin: "0 auto",
  };

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen
        options={{
          headerTitle:
            titlePosition === "away" ? getBookmarkDisplayTitle(bookmark) : "",
        }}
      />
      <ImageView
        visible={!!viewingImage}
        imageIndex={0}
        onRequestClose={() => setViewingImage(null)}
        doubleTapToZoomEnabled={true}
        images={viewingImage ? [{ uri: viewingImage }] : []}
      />
      {isContentLoaded && showBanner && !highlightId && (
        <View
          className={cn(
            "flex-row items-center gap-2 px-4 py-2",
            hasImage
              ? "absolute left-4 right-4 z-10 rounded-2xl bg-card shadow-lg shadow-black/20"
              : "border-b border-border bg-background",
          )}
          // The header floats over the page, so clear it.
          style={hasImage && { top: headerHeight + 8 }}
        >
          <BookOpen size={16} color={colors.foreground} />
          <Text className="flex-1 text-sm text-muted-foreground">
            {bannerPercent && bannerPercent > 0
              ? t("bookmarks.reader_continue_from", { percent: bannerPercent })
              : t("bookmarks.reader_continue_plain")}
          </Text>
          <TouchableOpacity
            onPress={onContinue}
            className="rounded-md bg-primary px-3 py-1"
          >
            <Text className="text-xs font-medium text-primary-foreground">
              {t("bookmarks.reader_continue")}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onDismiss} className="p-1">
            <X size={14} color={colors.foreground} />
          </TouchableOpacity>
        </View>
      )}
      <BookmarkHtmlHighlighterDom
        htmlContent={htmlContent}
        contentStyle={contentStyle}
        isDark={isDark}
        highlights={highlights?.highlights ?? []}
        readingProgressOffset={readingProgressOffset}
        readingProgressAnchor={readingProgressAnchor}
        // Coming from a highlight, the highlight decides where to open.
        restoreReadingPosition={highlightId ? false : restorePosition}
        focusHighlightId={highlightId}
        progressColor={colors.primary}
        fadeBottom={shouldUseGlassPill}
        onPageTap={() => setToolbarHidden(false)}
        heading={{
          title: getBookmarkDisplayTitle(bookmark),
          host: getDisplayHost(link.url),
          favicon: link.favicon ?? null,
          date: formatSavedDate(bookmark.createdAt),
          tags: bookmark.tags.map(({ id, name }) => ({ id, name })),
          canOpenTags: currentUser?.id === bookmark.userId,
          // Left out when the article repeats it, which takes the article to tell.
          description: isContentLoaded ? (link.description ?? null) : null,
          imageUrl: image?.url ?? null,
        }}
        headerInset={headerInset}
        headerScrim={headerScrim}
        loadHeadingImage={async () =>
          image &&
          (await loadImageDataUri(
            image.localAsset ? `${settings.address}${image.url}` : image.url,
            image.localAsset
              ? buildApiHeaders(settings.apiKey, settings.customHeaders)
              : undefined,
          ))
        }
        onHeadingImageUnusable={onImageUnusable}
        onTitlePositionChange={setTitlePosition}
        onTagPress={(tagId) => router.push(`/dashboard/tags/${tagId}`)}
        // Clears the floating reader toolbar, which overlays the content.
        dockFormAt={shouldUseGlassPill ? insets.bottom + 68 : 12}
        dockLabels={dockLabels}
        onSavePosition={onSavePosition}
        onScrollPositionChange={(position) => {
          lastPosition.current = position;
          const previousOffset = lastOffsetForDirection.current;
          lastOffsetForDirection.current = position.offset;
          if (position.percent >= 98 || position.percent <= 1) {
            setToolbarHidden(false);
          } else if (Math.abs(position.offset - previousOffset) >= 8) {
            setToolbarHidden(position.offset > previousOffset);
          }
          onScrollPositionChange(position);
        }}
        onLinkPress={handleLinkPress}
        onImagePress={handleImagePress}
        onHighlight={(h) =>
          createHighlight({
            startOffset: h.startOffset,
            endOffset: h.endOffset,
            color: h.color,
            bookmarkId: bookmark.id,
            text: h.text,
            prefix: h.prefix ?? null,
            suffix: h.suffix ?? null,
            note: h.note ?? null,
          })
        }
        onUpdateHighlight={(h) =>
          updateHighlight({
            highlightId: h.id,
            color: h.color,
            note: h.note,
          })
        }
        onDeleteHighlight={(h) =>
          Alert.alert(
            t("highlights.delete_title"),
            t("highlights.delete_article_unaffected"),
            [
              { text: actions.cancel, style: "cancel" },
              {
                text: t("bookmark_actions.delete"),
                style: "destructive",
                onPress: () => deleteHighlight({ highlightId: h.id }),
              },
            ],
          )
        }
        dom={{
          scrollEnabled: true,
          // The page makes room for the header itself, to run under it.
          contentInsetAdjustmentBehavior: "never",
          style: { backgroundColor: readerBackground },
        }}
      />
      {/* The web view is empty until it has started and rendered the title. */}
      {titlePosition === null && (
        <View
          className="absolute inset-0 items-center justify-center"
          pointerEvents="none"
        >
          <ActivityIndicator />
        </View>
      )}
    </View>
  );
}

export function BookmarkLinkArchivePreview({
  bookmark,
}: {
  bookmark: ZBookmark;
}) {
  const { t } = useTranslation();
  const asset =
    bookmark.assets.find((r) => r.assetType == "precrawledArchive") ??
    bookmark.assets.find((r) => r.assetType == "fullPageArchive");

  const assetSource = useAssetUrl(asset?.id ?? "");

  const originUri = assetSource.uri;
  const onShouldStartLoadWithRequest = useCallback(
    (request: ShouldStartLoadRequest) => {
      // Allow loading the archive asset itself
      if (
        originUri &&
        (request.url === originUri || request.url.startsWith(originUri))
      ) {
        return true;
      }
      if (!request.isTopFrame || request.navigationType !== "click") {
        return true;
      }
      openUrlExternally(request.url);
      return false;
    },
    [originUri],
  );

  if (!asset) {
    return (
      <View className="flex-1 bg-background">
        <Text>{t("bookmarks.asset_no_archive")}</Text>
      </View>
    );
  }

  const webViewUri: WebViewSourceUri = {
    uri: assetSource.uri!,
    headers: assetSource.headers,
  };

  return (
    <WebView
      startInLoadingState={true}
      mediaPlaybackRequiresUserAction={true}
      source={webViewUri}
      decelerationRate={0.998}
      setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
    />
  );
}

export function BookmarkLinkScreenshotPreview({
  bookmark,
}: {
  bookmark: ZBookmark;
}) {
  const { t } = useTranslation();
  const asset = bookmark.assets.find((r) => r.assetType == "screenshot");

  const assetSource = useAssetUrl(asset?.id ?? "");
  const [imageZoom, setImageZoom] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(1);

  if (!asset) {
    return (
      <View className="flex-1 bg-background">
        <Text>{t("bookmarks.asset_no_screenshot")}</Text>
      </View>
    );
  }

  return (
    <View className="flex flex-1 gap-2">
      <ImageView
        visible={imageZoom}
        imageIndex={0}
        onRequestClose={() => setImageZoom(false)}
        doubleTapToZoomEnabled={true}
        images={[assetSource]}
      />
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          gap: 8,
        }}
      >
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={t("bookmarks.screenshot_zoom_label")}
          onPress={() => setImageZoom(true)}
        >
          <Image
            source={assetSource}
            style={{ width: "100%", aspectRatio }}
            contentFit="contain"
            onLoad={(event) => {
              const { width, height } = event.source;
              if (width > 0 && height > 0) {
                setAspectRatio(width / height);
              }
            }}
          />
        </Pressable>
        <Text variant="footnote" color="tertiary" className="text-center">
          {t("bookmarks.tap_to_zoom")}
        </Text>
      </ScrollView>
    </View>
  );
}

/** What we know about a page whose content couldn't be read. */
export function BookmarkLinkOverview({
  bookmark,
  onChangePreviewType,
}: {
  bookmark: ZBookmark;
  onChangePreviewType: (type: BookmarkLinkType) => void;
}) {
  const { t } = useTranslation();
  const { settings: readerSettings } = useReaderSettings();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { image, onImageUnusable, setHeaderOverImage } =
    useContext(ReaderChromeContext);
  const [titlePosition, setTitlePosition] =
    useState<ReaderTitlePosition>("visible");
  const scrollOffset = useRef(0);
  const contentRef = useRef<HostInstance>(null);
  const titleRef = useRef<HostInstance>(null);

  const hasImage = !!image;
  const headerInset = hasImage ? headerHeight : 0;
  useEffect(() => {
    setHeaderOverImage(hasImage && titlePosition === "visible");
    return () => setHeaderOverImage(false);
  }, [hasImage, titlePosition, setHeaderOverImage]);

  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }
  const link = bookmark.content;
  const description = link.description?.trim();
  const fontFamily = MOBILE_FONT_FAMILIES[readerSettings.fontFamily];

  const updateTitlePosition = () => {
    if (!contentRef.current) {
      return;
    }
    titleRef.current?.measureLayout(
      contentRef.current,
      (_left, titleTop, _width, height) => {
        const top = titleTop - scrollOffset.current;
        setTitlePosition(
          top + height <= headerInset
            ? "away"
            : top < headerInset
              ? "under-header"
              : "visible",
        );
      },
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          headerTitle:
            titlePosition === "away" ? getBookmarkDisplayTitle(bookmark) : "",
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        // The heading makes room for the header itself, to run under it.
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          scrollOffset.current = nativeEvent.contentOffset.y;
          updateTitlePosition();
        }}
      >
        <View
          ref={contentRef}
          onLayout={updateTitlePosition}
          // Clears the floating toolbar, which overlays the content.
          style={{
            paddingBottom: shouldUseGlassPill ? insets.bottom + 84 : 16,
          }}
        >
          <OverviewHeading
            bookmark={bookmark}
            image={image}
            headerInset={headerInset}
            fontFamily={fontFamily}
            titleRef={titleRef}
            onImageUnusable={onImageUnusable}
          />
          <View
            className="w-full gap-4 self-center px-4 pt-4"
            style={{ maxWidth: READABLE_CONTENT_MAX_WIDTH }}
          >
            {description ? (
              <View className="rounded-2xl bg-card p-4">
                <RNText
                  className="text-gray-700 dark:text-gray-200"
                  style={{
                    fontFamily,
                    fontSize: readerSettings.fontSize,
                    lineHeight:
                      readerSettings.fontSize * readerSettings.lineHeight,
                  }}
                >
                  {description}
                </RNText>
              </View>
            ) : null}
            <View className="flex-row flex-wrap gap-2 px-2">
              <Button
                variant="tonal"
                onPress={() => onChangePreviewType("browser")}
              >
                <Text>{t("bookmarks.view_original")}</Text>
              </Button>
              {link.readerViewStatus !== "unavailable" ? (
                <Button
                  variant="plain"
                  onPress={() => onChangePreviewType("reader")}
                >
                  <Text className="text-primary">
                    {t("bookmarks.try_reader_view")}
                  </Text>
                </Button>
              ) : null}
            </View>
          </View>
        </View>
      </ScrollView>
    </>
  );
}
