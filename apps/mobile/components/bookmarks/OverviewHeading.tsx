import type { Ref } from "react";
import type { HostInstance } from "react-native";
import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text as RNText,
  useWindowDimensions,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Text } from "@/components/ui/Text";
import {
  formatSavedDate,
  getBookmarkDisplayTitle,
  getDisplayHost,
} from "@/lib/bookmarkDisplay";
import { isIOS26 } from "@/lib/ios";
import { READABLE_CONTENT_MAX_WIDTH, useShowSidebar } from "@/lib/responsive";
import useAppSettings from "@/lib/settings";
import { useColorScheme } from "@/lib/useColorScheme";
import { buildApiHeaders, cn } from "@/lib/utils";

import { useWhoAmI } from "@karakeep/shared-react/hooks/users";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { getBookmarkLinkImageUrl } from "@karakeep/shared/utils/bookmarkUtils";

// Images smaller than this are icons or tracking pixels, not pictures.
const MIN_IMAGE_SIZE = 200;
// Enough to tell a few topics apart without pushing the title up the screen.
const MAX_COLLAPSED_TAGS = 6;

/**
 * Looks like the reader's ReaderHeading, which is DOM and can't be used here.
 * Keep the two in step.
 */
export default function OverviewHeading({
  bookmark,
  image,
  headerInset,
  fontFamily,
  titleRef,
  onImageUnusable,
}: {
  bookmark: ZBookmark;
  image: ReturnType<typeof getBookmarkLinkImageUrl>;
  /** Height of the native header floating over the image. */
  headerInset: number;
  fontFamily: string | undefined;
  titleRef: Ref<HostInstance>;
  onImageUnusable: () => void;
}) {
  const router = useRouter();
  const { settings } = useAppSettings();
  const { isDarkColorScheme: isDark } = useColorScheme();
  const { height: windowHeight } = useWindowDimensions();
  const showSidebar = useShowSidebar();
  const { data: currentUser } = useWhoAmI();
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    throw new Error("Wrong content type rendered");
  }
  const link = bookmark.content;

  const hasImage = !!image;
  const canOpenTags = currentUser?.id === bookmark.userId;
  const shownTags = showAllTags
    ? bookmark.tags
    : bookmark.tags.slice(0, MAX_COLLAPSED_TAGS);
  const hiddenTagCount = bookmark.tags.length - shownTags.length;

  const renderTag = (key: string, label: string, onPress?: () => void) => (
    <Pressable
      key={key}
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      className={cn(
        "max-w-full rounded-full border px-2.5 py-0.5 active:opacity-60",
        hasImage
          ? "border-white/30 bg-black/45"
          : "border-transparent bg-card dark:bg-muted/25",
      )}
    >
      <Text
        variant="footnote"
        numberOfLines={1}
        className={
          hasImage
            ? "text-white"
            : "text-muted-foreground dark:text-foreground/80"
        }
      >
        {label}
      </Text>
    </Pressable>
  );

  const metaClassName = hasImage ? "text-white/90" : "text-muted-foreground";
  const text = (
    <View
      className={cn(
        "w-full gap-3 self-center px-6",
        hasImage ? "pb-5" : "pb-1 pt-4",
      )}
      style={{ maxWidth: READABLE_CONTENT_MAX_WIDTH }}
    >
      <RNText
        ref={titleRef}
        accessibilityRole="header"
        className={hasImage ? "text-white" : "text-foreground"}
        style={{ fontFamily, fontSize: 28, lineHeight: 34, fontWeight: "700" }}
      >
        {getBookmarkDisplayTitle(bookmark)}
      </RNText>
      {bookmark.tags.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {shownTags.map((tag) =>
            renderTag(
              tag.id,
              tag.name,
              canOpenTags
                ? () => router.push(`/dashboard/tags/${tag.id}`)
                : undefined,
            ),
          )}
          {hiddenTagCount > 0
            ? renderTag("more", `+${hiddenTagCount}`, () =>
                setShowAllTags(true),
              )
            : null}
        </View>
      ) : null}
      <View className="flex-row items-center gap-2">
        {link.favicon && !faviconFailed ? (
          <Image
            source={{ uri: link.favicon }}
            style={{ width: 16, height: 16, borderRadius: 3 }}
            onError={() => setFaviconFailed(true)}
          />
        ) : null}
        <Text
          variant="footnote"
          numberOfLines={1}
          className={cn("shrink", metaClassName)}
        >
          {getDisplayHost(link.url)}
        </Text>
        <Text variant="footnote" className={metaClassName}>
          ·
        </Text>
        <Text variant="footnote" className={metaClassName}>
          {formatSavedDate(bookmark.createdAt)}
        </Text>
      </View>
    </View>
  );

  if (!image) {
    return text;
  }

  // Next to a light sidebar, the image fades to the page's colour instead.
  const scrimColor = showSidebar && !isDark ? "#f2f2f7" : "#000000";
  return (
    <View
      className="justify-end overflow-hidden"
      style={{
        minHeight: Math.min(Math.max(windowHeight * 0.45, 360), 480),
        // Shows until the image is there.
        backgroundColor: "#1c1c1e",
      }}
    >
      <Image
        source={
          image.localAsset
            ? {
                uri: `${settings.address}${image.url}`,
                headers: buildApiHeaders(
                  settings.apiKey,
                  settings.customHeaders,
                ),
              }
            : { uri: image.url }
        }
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        transition={200}
        onLoad={({ source: { width, height } }) => {
          if (Math.min(width, height) < MIN_IMAGE_SIZE) {
            onImageUnusable();
          }
        }}
        onError={onImageUnusable}
      />
      {/* Keeps the status bar and header buttons readable. Glass buttons bring
          their own background. Others need it strong for the whole header. */}
      <View
        className="absolute left-0 right-0 top-0"
        style={{
          height: headerInset + 24,
          backgroundImage: isIOS26
            ? `linear-gradient(${scrimColor}99, ${scrimColor}00)`
            : `linear-gradient(${scrimColor}99, ${scrimColor}80 ${headerInset}px, ${scrimColor}00)`,
        }}
      />
      {/* Sits behind the text itself, so however long that gets, it's always on
          the dark part. The padding leaves a strip of image above long titles. */}
      <View style={{ paddingTop: headerInset + 72 }}>
        <View
          className="absolute bottom-0 left-0 right-0"
          style={{
            top: headerInset - 8,
            backgroundImage:
              "linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.6) 80px, rgba(0, 0, 0, 0.75))",
          }}
        />
        {text}
      </View>
    </View>
  );
}
