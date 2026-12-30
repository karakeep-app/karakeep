import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { SymbolView } from "expo-symbols";
import Animated, {
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import { useKeepAwake } from "expo-keep-awake";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import BookmarkAssetView from "@/components/bookmarks/BookmarkAssetView";
import BookmarkLinkTypeSelector, {
  BookmarkLinkType,
} from "@/components/bookmarks/BookmarkLinkTypeSelector";
import { ReaderChromeContext } from "@/components/bookmarks/BookmarkLinkPreview";
import BookmarkLinkView from "@/components/bookmarks/BookmarkLinkView";
import BookmarkTextView from "@/components/bookmarks/BookmarkTextView";
import BottomActions from "@/components/bookmarks/BottomActions";
import { SidebarToggleButton } from "@/components/navigation/SidebarToggleButton";
import QueryPageState from "@/components/QueryPageState";
import { useTranslation } from "@/lib/i18n/hooks";
import { isIOS26, shouldUseGlassPill } from "@/lib/ios";
import {
  getOfflineLibraryScope,
  useOfflineArticle,
} from "@/lib/offlineLibrary";
import { useShowSidebar, useSidebarHidden } from "@/lib/responsive";
import useAppSettings from "@/lib/settings";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useQuery } from "@tanstack/react-query";
import { ALargeSmall } from "lucide-react-native";
import { useColorScheme } from "nativewind";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import {
  getBookmarkLinkImageUrl,
  getBookmarkRefreshInterval,
  isBookmarkStillCrawling,
} from "@karakeep/shared/utils/bookmarkUtils";

function SymbolOrAa({ color }: { color: string }) {
  return Platform.OS === "ios" ? (
    <SymbolView name="textformat.size" size={20} tintColor={color} />
  ) : (
    <ALargeSmall size={24} color={color} />
  );
}

function KeepScreenOn() {
  useKeepAwake();
  return null;
}

export default function BookmarkView() {
  const router = useRouter();
  const { slug, highlightId } = useLocalSearchParams();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";
  const { settings } = useAppSettings();
  const connectionStatus = useConnectionStatus();
  const { t } = useTranslation();
  const api = useTRPC();

  const [isChromeHidden, setIsChromeHidden] = useState(false);
  const [isHeaderOverImage, setIsHeaderOverImage] = useState(false);
  const [unusableImageUrl, setUnusableImageUrl] = useState<string | null>(null);
  const isFocused = useIsFocused();
  const showSidebar = useShowSidebar();
  const sidebarHidden = useSidebarHidden();
  const toolbarStyle = useAnimatedStyle(() => ({
    opacity: withTiming(isChromeHidden ? 0 : 1, { duration: 200 }),
    transform: [
      { translateY: withTiming(isChromeHidden ? 100 : 0, { duration: 200 }) },
    ],
  }));

  // Stays unset until someone picks a view, so the default can follow the
  // bookmark once it loads.
  const [pickedLinkType, setPickedLinkType] = useState<BookmarkLinkType | null>(
    // A highlight can only be shown in the reader.
    highlightId ? "reader" : null,
  );

  if (typeof slug !== "string") {
    throw new Error("Unexpected param type");
  }

  const offlineArticle = useOfflineArticle(
    getOfflineLibraryScope(settings),
    slug,
  );

  const {
    data: cachedBookmark,
    error,
    refetch,
    isError,
    isFetchedAfterMount,
  } = useQuery(
    api.bookmarks.getBookmark.queryOptions(
      // The same input as BookmarkCard, so this opens with what the card shows.
      { bookmarkId: slug },
      {
        // The card can be older than its cache entry says.
        refetchOnMount: "always",
        refetchInterval: (query) => {
          const data = query.state.data;
          if (!data) return false;
          return getBookmarkRefreshInterval(data);
        },
      },
    ),
  );
  const isOffline =
    connectionStatus === "device-offline" ||
    connectionStatus === "server-unreachable";
  // The card's copy outlives a bookmark deleted elsewhere, and offline it can
  // be stuck waiting for a crawl that has since finished.
  const knownBookmark =
    error?.data?.code === "NOT_FOUND" ? undefined : cachedBookmark;
  const isStuckCrawling =
    isOffline && !!knownBookmark && isBookmarkStillCrawling(knownBookmark);
  const displayedBookmark = isStuckCrawling
    ? (offlineArticle?.bookmark ?? knownBookmark)
    : (knownBookmark ?? offlineArticle?.bookmark);
  let defaultLinkType: BookmarkLinkType =
    settings.defaultBookmarkView === "externalBrowser"
      ? "browser"
      : settings.defaultBookmarkView;
  // Pages the reader can't make sense of open on what the server suggests.
  if (
    defaultLinkType === "reader" &&
    displayedBookmark?.content.type === BookmarkTypes.LINK
  ) {
    const preferred = displayedBookmark.content.preferredPreview;
    if (preferred === "overview" || preferred === "screenshot") {
      defaultLinkType = preferred;
    }
  }
  const displayedBookmarkLinkType: BookmarkLinkType =
    isOffline && offlineArticle
      ? "reader"
      : (pickedLinkType ?? defaultLinkType);

  if (
    !displayedBookmark ||
    // Only the live page can be shown without the crawl.
    (isStuckCrawling &&
      !offlineArticle &&
      displayedBookmarkLinkType !== "browser")
  ) {
    return <QueryPageState error={error} onRetry={refetch} />;
  }

  let comp;
  let title = null;
  switch (displayedBookmark.content.type) {
    case BookmarkTypes.LINK:
      title = displayedBookmark.title ?? displayedBookmark.content.title;
      comp = (
        <BookmarkLinkView
          bookmark={displayedBookmark}
          bookmarkPreviewType={displayedBookmarkLinkType}
          onChangePreviewType={setPickedLinkType}
        />
      );
      break;
    case BookmarkTypes.TEXT:
      // An untitled note's first line is right there in the body.
      title = displayedBookmark.title?.trim() || t("bookmarks.note_title");
      comp = (
        <BookmarkTextView
          bookmark={displayedBookmark}
          // Editing the card's copy could save over newer text, so wait for a
          // successful refresh unless there's no connection to get one.
          canEdit={isOffline || (isFetchedAfterMount && !isError)}
        />
      );
      break;
    case BookmarkTypes.ASSET:
      title = displayedBookmark.title ?? displayedBookmark.content.fileName;
      comp = <BookmarkAssetView bookmark={displayedBookmark} />;
      break;
  }
  // These views open under the bookmark's image, with its title on top.
  const hasOwnHeading =
    displayedBookmark.content.type === BookmarkTypes.LINK &&
    (displayedBookmarkLinkType === "reader" ||
      displayedBookmarkLinkType === "overview");
  // A live web page has its own fixed footers and banners, which a floating
  // toolbar would cover, so it gets its own space instead.
  const hostsThirdPartyPage =
    displayedBookmark.content.type === BookmarkTypes.LINK && !hasOwnHeading;

  // Known before the reader opens: making the header transparent later would
  // resize the page, which loses its scroll position on Android.
  const linkImage =
    displayedBookmark.content.type === BookmarkTypes.LINK &&
    hasOwnHeading &&
    !isBookmarkStillCrawling(displayedBookmark)
      ? getBookmarkLinkImageUrl(displayedBookmark.content)
      : null;
  const headingImage = linkImage?.url === unusableImageUrl ? null : linkImage;

  // A light sidebar shares the status bar with the image, so next to one the
  // image fades to light instead of dark.
  const isHeaderOverDark = isHeaderOverImage && !showSidebar;
  // Glass buttons bring their own background, so they keep their usual colour.
  const headerTintColor =
    isDark || (isHeaderOverDark && !isIOS26) ? "#fff" : "#000";

  return (
    <KeyboardAvoidingView
      // BottomActions owns the safe-area inset. Adding it to this wrapper as
      // well leaves a visible gap below the toolbar on Android and legacy iOS.
      style={{ flex: 1 }}
      behavior="height"
    >
      {settings.keepScreenOnWhileReading && <KeepScreenOn />}
      {/* iOS sets this per screen below. Doing that on Android would turn the
          status bar light on every screen that doesn't set it. */}
      {Platform.OS === "android" && isFocused && isHeaderOverDark && (
        <StatusBar style="light" />
      )}
      <Stack.Screen
        options={{
          // These show the title themselves once their heading scrolls away.
          ...(hasOwnHeading ? {} : { headerTitle: title ?? "" }),
          headerTransparent: !!headingImage,
          // Before iOS 26, the app's transparent headers blur what's below them.
          headerBlurEffect: isIOS26 ? undefined : "none",
          // A background colour set through headerStyle is see-through on iOS 26.
          headerBackground:
            headingImage && !isHeaderOverImage
              ? () => <View className="flex-1 bg-background" />
              : undefined,
          ...(Platform.OS === "ios" && {
            statusBarStyle: isHeaderOverDark ? "light" : "auto",
          }),
          headerShown: true,
          headerTintColor,
          // Notes manage their own Edit/Save buttons.
          ...(displayedBookmark.content.type === BookmarkTypes.TEXT
            ? {}
            : {
                // The dashboard's own button doesn't follow the header's colour.
                headerLeft: sidebarHidden
                  ? () => <SidebarToggleButton color={headerTintColor} />
                  : undefined,
                headerRight: () =>
                  displayedBookmark.content.type === BookmarkTypes.LINK ? (
                    <View
                      className={`flex-row items-center gap-3${shouldUseGlassPill ? " px-2" : ""}`}
                    >
                      {displayedBookmarkLinkType === "reader" && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t("settings.reader_text_layout")}
                          hitSlop={8}
                          onPress={() =>
                            router.push("/dashboard/settings/reader-settings")
                          }
                        >
                          <SymbolOrAa color={headerTintColor} />
                        </Pressable>
                      )}
                      <BookmarkLinkTypeSelector
                        type={displayedBookmarkLinkType}
                        onChange={setPickedLinkType}
                        bookmark={displayedBookmark}
                        color={headerTintColor}
                      />
                    </View>
                  ) : undefined,
              }),
        }}
      />
      <ReaderChromeContext.Provider
        value={{
          image: headingImage,
          onImageUnusable: () => setUnusableImageUrl(headingImage?.url ?? null),
          setHeaderOverImage: setIsHeaderOverImage,
          setToolbarHidden: setIsChromeHidden,
        }}
      >
        {comp}
      </ReaderChromeContext.Provider>
      {shouldUseGlassPill && !hostsThirdPartyPage ? (
        <Animated.View
          style={[
            { position: "absolute", left: 0, right: 0, bottom: 0 },
            toolbarStyle,
          ]}
        >
          <BottomActions bookmark={displayedBookmark} />
        </Animated.View>
      ) : (
        <BottomActions bookmark={displayedBookmark} />
      )}
    </KeyboardAvoidingView>
  );
}
