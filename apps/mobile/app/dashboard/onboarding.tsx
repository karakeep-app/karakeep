import type { SharedValue } from "react-native-reanimated";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  interpolate,
  interpolateColor,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { router } from "expo-router";
import {
  FirstBookmarkIllustration,
  ListsIllustration,
  SaveIllustration,
  SmartListsIllustration,
  TagsIllustration,
} from "@/components/onboarding/illustrations";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { showOrganizeToast, showUndoToast } from "@/components/ui/Toast";
import { useClientConfig } from "@/lib/client-config";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { isUnreachableError } from "@/lib/pendingBookmarks";
import { useColorScheme } from "@/lib/useColorScheme";
import { useQuery } from "@tanstack/react-query";
import { toast as sonnerToast } from "sonner-native";

import {
  useCreateBookmark,
  useDeleteBookmark,
} from "@karakeep/shared-react/hooks/bookmarks";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { pickSampleBookmarkUrl } from "@karakeep/shared/utils/onboarding";

// One per slide.
const BACKGROUNDS = {
  light: ["#FFEBC2", "#D6E8FF", "#FFDDD1", "#D3F0E0", "#E6E0FF"],
  dark: ["#3F2B0B", "#10264A", "#43211A", "#10352A", "#2A2350"],
};

// With larger text, leave room on the screen for the body, which has no limit.
const MAX_TITLE_SCALE = 1.4;
const MAX_CONTROL_SCALE = 1.6;

function useSlides() {
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { inference } = useClientConfig();
  const api = useTRPC();
  const { data: userSettings } = useQuery(api.users.settings.queryOptions());
  const autoTagging =
    inference.isConfigured &&
    inference.enableAutoTagging &&
    userSettings?.autoTaggingEnabled !== false;

  return [
    {
      Illustration: SaveIllustration,
      title: t("onboarding.save_title"),
      body: tShared("onboarding.save_body"),
    },
    {
      Illustration: TagsIllustration,
      title: autoTagging
        ? t("onboarding.auto_tags_title")
        : t("onboarding.tags_title"),
      body: autoTagging
        ? tShared("onboarding.auto_tags_body")
        : tShared("onboarding.tags_body"),
    },
    {
      Illustration: ListsIllustration,
      title: t("onboarding.lists_title"),
      body: tShared("onboarding.lists_body"),
    },
    {
      Illustration: SmartListsIllustration,
      title: t("onboarding.smart_lists_title"),
      body: tShared("onboarding.smart_lists_body"),
    },
    {
      Illustration: FirstBookmarkIllustration,
      title: t("onboarding.first_bookmark_title"),
      body: autoTagging
        ? tShared("onboarding.first_bookmark_auto_tags_body")
        : tShared("onboarding.first_bookmark_body"),
    },
  ];
}

function Dot({ index, page }: { index: number; page: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const distance = Math.min(Math.abs(page.value - index), 1);
    return {
      width: interpolate(distance, [0, 1], [22, 8]),
      opacity: interpolate(distance, [0, 1], [1, 0.25]),
    };
  });

  return (
    <Animated.View className="h-2 rounded-full bg-foreground" style={style} />
  );
}

export default function Onboarding() {
  const { t } = useTranslation();
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const slides = useSlides();
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(windowWidth);
  const [index, setIndex] = useState(0);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  // The scroll position in slides, e.g. 1.5 is halfway from the second one to
  // the third.
  const page = useSharedValue(0);
  const isLast = index === slides.length - 1;

  const { mutate: deleteBookmark } = useDeleteBookmark();
  const { mutate: createBookmark, isPending: isSaving } = useCreateBookmark({
    onSuccess: (bookmark) => {
      if (bookmark.alreadyExists) {
        showOrganizeToast(t("bookmarks.already_saved"), bookmark.id);
      } else {
        showUndoToast(t("bookmarks.saved_toast"), () =>
          deleteBookmark({ bookmarkId: bookmark.id }),
        );
      }
      // Home is where the new bookmark shows up, even if the slides were
      // opened from the settings.
      router.dismissTo("/dashboard/(tabs)/(home)");
    },
    onError: (e) => {
      sonnerToast.error(
        isUnreachableError(e)
          ? t("auth.connection_error")
          : t("bookmarks.save_failed", { error: e.message }),
      );
    },
  });

  const saveSampleBookmark = () =>
    createBookmark({
      type: BookmarkTypes.LINK,
      url: pickSampleBookmarkUrl(),
      source: "mobile",
    });

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      page.value = e.contentOffset.x / e.layoutMeasurement.width;
    },
  });
  useAnimatedReaction(
    () => Math.round(page.value),
    (current, previous) => {
      if (previous !== null && current !== previous) {
        scheduleOnRN(setIndex, current);
      }
    },
  );

  // Stay on the same slide when the window is resized.
  useEffect(() => {
    scrollRef.current?.scrollTo({ x: index * width, animated: false });
  }, [width]);

  const backgrounds = BACKGROUNDS[colorScheme];
  const pages = backgrounds.map((_, i) => i);
  const backgroundStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(page.value, pages, backgrounds),
  }));

  return (
    <Animated.View
      style={[
        {
          flex: 1,
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 16),
        },
        backgroundStyle,
      ]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <View className="min-h-11 flex-row items-center justify-end px-6">
        {isLast ? null : (
          <Pressable
            accessibilityRole="button"
            className="active:opacity-60"
            hitSlop={12}
            onPress={() => router.back()}
          >
            <Text
              className="font-medium text-foreground/70"
              maxFontSizeMultiplier={MAX_CONTROL_SCALE}
            >
              {t("onboarding.skip")}
            </Text>
          </Pressable>
        )}
      </View>

      <Animated.ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        className="flex-1"
      >
        {slides.map(({ Illustration, title, body }, i) => (
          // Scrolls only when large text leaves no room for the illustration.
          <ScrollView
            key={i}
            style={{ width }}
            contentContainerStyle={{ flexGrow: 1 }}
            alwaysBounceVertical={false}
          >
            <View className="flex-1 px-4 py-2" style={{ minHeight: 220 }}>
              <Illustration active={index === i} />
            </View>
            <View
              className="w-full max-w-lg gap-2 self-center px-8 pb-6 pt-4"
              // Keeps titles level across slides with shorter or longer text.
              style={{ minHeight: 160 }}
            >
              <Text
                accessibilityRole="header"
                maxFontSizeMultiplier={MAX_TITLE_SCALE}
                className="text-center text-[28px] font-bold leading-9"
              >
                {title}
              </Text>
              <Text className="text-center text-foreground/70">{body}</Text>
            </View>
          </ScrollView>
        ))}
      </Animated.ScrollView>

      <View className="w-full max-w-lg gap-5 self-center px-6 pt-2">
        <View
          accessible
          accessibilityLabel={t("onboarding.page_label", {
            page: index + 1,
            total: slides.length,
          })}
          className="flex-row justify-center gap-1.5"
        >
          {slides.map((_, i) => (
            <Dot key={i} index={i} page={page} />
          ))}
        </View>
        <View className="gap-1">
          <Button
            accessibilityRole="button"
            size="lg"
            className="ios:py-3 w-full bg-foreground py-3"
            androidRootClassName="w-full"
            disabled={isSaving}
            onPress={() =>
              isLast
                ? saveSampleBookmark()
                : scrollRef.current?.scrollTo({
                    x: (index + 1) * width,
                    animated: true,
                  })
            }
          >
            {isSaving && (
              <ActivityIndicator
                size="small"
                color={colorScheme === "dark" ? "black" : "white"}
              />
            )}
            <Text
              // Full width, or Android cuts off the last word after saving fails.
              className="flex-1 text-center font-semibold text-background"
              maxFontSizeMultiplier={MAX_CONTROL_SCALE}
            >
              {isLast ? t("onboarding.add_bookmark") : t("onboarding.continue")}
            </Text>
          </Button>
          {/* Always there, so the slides don't move when it shows up. */}
          <Button
            accessibilityRole="button"
            size="lg"
            variant="plain"
            className="w-full"
            androidRootClassName="w-full"
            style={{ opacity: isLast ? 1 : 0 }}
            disabled={!isLast}
            accessibilityElementsHidden={!isLast}
            importantForAccessibility={isLast ? "auto" : "no-hide-descendants"}
            onPress={() => router.back()}
          >
            <Text
              className="text-foreground/70"
              maxFontSizeMultiplier={MAX_CONTROL_SCALE}
            >
              {t("onboarding.not_now")}
            </Text>
          </Button>
        </View>
      </View>
    </Animated.View>
  );
}
