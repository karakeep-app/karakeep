import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useRouter } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import ErrorAnimation from "@/components/sharing/ErrorAnimation";
import LoadingAnimation from "@/components/sharing/LoadingAnimation";
import SuccessAnimation from "@/components/sharing/SuccessAnimation";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useTranslation } from "@/lib/i18n/hooks";
import useAppSettings, { useSettings } from "@/lib/settings";
import { useUploadAsset } from "@/lib/upload";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { useTRPC } from "@karakeep/shared-react/trpc";
import {
  BookmarkTypes,
  MAX_BOOKMARK_TITLE_LENGTH,
  ZBookmark,
} from "@karakeep/shared/types/bookmarks";

type Mode =
  | { type: "idle" }
  | { type: "success"; bookmarkId: string }
  | { type: "alreadyExists"; bookmarkId: string }
  | { type: "error"; message: string };

function SaveBookmark({ setMode }: { setMode: (mode: Mode) => void }) {
  const api = useTRPC();
  const queryClient = useQueryClient();

  const onSaved = (d: ZBookmark & { alreadyExists: boolean }) => {
    queryClient.invalidateQueries(api.bookmarks.getBookmarks.pathFilter());
    // They've found the share sheet, so the home tip has nothing left to say.
    // A slow save can finish after people have moved on and changed settings
    // or signed out, so write against the store as it is now.
    const current = useSettings.getState();
    if (!current.settings.settings.shareSheetTipSeen) {
      void current.setSettings({
        ...current.settings.settings,
        shareSheetTipSeen: true,
      });
    }
    setMode({
      type: d.alreadyExists ? "alreadyExists" : "success",
      bookmarkId: d.id,
    });
  };

  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  const { settings, isLoading } = useAppSettings();
  const { uploadAsset } = useUploadAsset(settings, {
    onSuccess: onSaved,
    onError: (message) => {
      setMode({ type: "error", message });
    },
  });

  useEffect(() => {
    if (isLoading) {
      return;
    }
    // Prefer the title reported by the sharing app (e.g. the browser) over
    // the crawled one, as many sites block the crawler. Bound it so an
    // overlong title can't fail the whole save (the server caps titles at
    // MAX_BOOKMARK_TITLE_LENGTH).
    const titleFromShare = (url: string | null | undefined) => {
      const title = shareIntent.meta?.title?.trim();
      if (!title || title === url) {
        return undefined;
      }
      return title.slice(0, MAX_BOOKMARK_TITLE_LENGTH);
    };
    if (!isPending && shareIntent.webUrl) {
      mutate({
        type: BookmarkTypes.LINK,
        url: shareIntent.webUrl,
        title: titleFromShare(shareIntent.webUrl),
        source: "mobile",
      });
    } else if (!isPending && shareIntent?.text) {
      const val = z.string().url();
      if (val.safeParse(shareIntent.text).success) {
        // This is a URL, else treated as text
        mutate({
          type: BookmarkTypes.LINK,
          url: shareIntent.text,
          title: titleFromShare(shareIntent.text),
          source: "mobile",
        });
      } else {
        mutate({
          type: BookmarkTypes.TEXT,
          text: shareIntent.text,
          source: "mobile",
        });
      }
    } else if (!isPending && shareIntent?.files) {
      uploadAsset({
        type: shareIntent.files[0].mimeType,
        name: shareIntent.files[0].fileName ?? "",
        uri: shareIntent.files[0].path,
      });
    }
    if (hasShareIntent) {
      resetShareIntent();
    }
  }, [isLoading]);

  const { mutate, isPending } = useMutation(
    api.bookmarks.createBookmark.mutationOptions({
      onSuccess: onSaved,
      onError: (error) => {
        setMode({ type: "error", message: error.message });
      },
    }),
  );

  return null;
}

// Saving normally settles in well under a second. If we're still idle after
// this long the save is wedged -- an empty share intent leaves nothing to
// mutate, and a request against an unreachable server can hang far longer --
// so offer a way out rather than an indefinite spinner.
const IDLE_ESCAPE_HATCH_MS = 5000;

export default function Sharing() {
  const router = useRouter();
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>({ type: "idle" });
  const [showIdleEscapeHatch, setShowIdleEscapeHatch] = useState(false);

  const autoCloseTimeoutId = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (mode.type !== "idle") {
      setShowIdleEscapeHatch(false);
      return;
    }
    const timeoutId = setTimeout(
      () => setShowIdleEscapeHatch(true),
      IDLE_ESCAPE_HATCH_MS,
    );
    return () => clearTimeout(timeoutId);
  }, [mode.type]);

  // Auto dismiss the modal after saving.
  useEffect(() => {
    if (mode.type === "idle") {
      return;
    }

    autoCloseTimeoutId.current = setTimeout(
      () => {
        router.replace("/dashboard/(home)");
      },
      mode.type === "error" ? 3000 : 2500,
    );

    return () => {
      if (autoCloseTimeoutId.current) {
        clearTimeout(autoCloseTimeoutId.current);
      }
    };
  }, [mode.type]);

  const handleManage = () => {
    if (mode.type === "success" || mode.type === "alreadyExists") {
      router.replace(`/dashboard/bookmarks/${mode.bookmarkId}/info`);
      if (autoCloseTimeoutId.current) {
        clearTimeout(autoCloseTimeoutId.current);
      }
    }
  };

  const handleDismiss = () => {
    if (autoCloseTimeoutId.current) {
      clearTimeout(autoCloseTimeoutId.current);
    }
    router.replace("/dashboard/(home)");
  };

  return (
    <View className="flex-1 items-center justify-center bg-background">
      {/* Hidden component that handles the save logic */}
      {mode.type === "idle" && <SaveBookmark setMode={setMode} />}

      {/* Loading State */}
      {mode.type === "idle" && (
        <View className="items-center gap-6">
          <LoadingAnimation />
          {showIdleEscapeHatch && (
            <Animated.View
              entering={FadeIn.duration(200)}
              className="items-center gap-2"
            >
              <Text variant="body" className="text-muted-foreground">
                {t("sharing.still_saving")}
              </Text>
              <Pressable
                onPress={handleDismiss}
                className="px-4 py-2 active:opacity-60"
              >
                <Text className="text-muted-foreground">
                  {t("sharing.dismiss")}
                </Text>
              </Pressable>
            </Animated.View>
          )}
        </View>
      )}

      {/* Success State */}
      {(mode.type === "success" || mode.type === "alreadyExists") && (
        <Animated.View
          entering={FadeIn.duration(200)}
          className="items-center gap-6"
        >
          <SuccessAnimation />

          <Animated.View
            entering={FadeIn.delay(400).duration(300)}
            className="items-center gap-2"
          >
            <Text variant="title1" className="font-semibold text-foreground">
              {mode.type === "alreadyExists"
                ? t("sharing.saved_existing")
                : t("sharing.saved_new")}
            </Text>
            <Text variant="body" className="text-muted-foreground">
              {t("sharing.saved_subtitle")}
            </Text>
          </Animated.View>

          <Animated.View
            entering={FadeIn.delay(600).duration(300)}
            className="items-center gap-3 pt-2"
          >
            <Button onPress={handleManage} variant="primary" size="lg">
              <Text className="font-medium text-primary-foreground">
                {t("sharing.manage")}
              </Text>
            </Button>
            <Pressable
              onPress={handleDismiss}
              className="px-4 py-2 active:opacity-60"
            >
              <Text className="text-muted-foreground">
                {t("sharing.dismiss")}
              </Text>
            </Pressable>
          </Animated.View>
        </Animated.View>
      )}

      {/* Error State */}
      {mode.type === "error" && (
        <Animated.View
          entering={FadeIn.duration(200)}
          className="items-center gap-6"
        >
          <ErrorAnimation />

          <Animated.View
            entering={FadeIn.delay(300).duration(300)}
            className="items-center gap-2"
          >
            <Text variant="title1" className="font-semibold text-foreground">
              {t("sharing.error_title")}
            </Text>
            <Text variant="body" className="text-muted-foreground">
              {mode.message}
            </Text>
          </Animated.View>

          <Animated.View
            entering={FadeIn.delay(500).duration(300)}
            className="items-center gap-3 pt-2"
          >
            <Pressable
              onPress={handleDismiss}
              className="px-4 py-2 active:opacity-60"
            >
              <Text className="text-muted-foreground">
                {t("sharing.dismiss")}
              </Text>
            </Pressable>
          </Animated.View>
        </Animated.View>
      )}
    </View>
  );
}
