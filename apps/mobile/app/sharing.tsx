import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useRouter } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import BookmarkLimitReached from "@/components/sharing/BookmarkLimitReached";
import ErrorAnimation from "@/components/sharing/ErrorAnimation";
import LoadingAnimation from "@/components/sharing/LoadingAnimation";
import SuccessAnimation from "@/components/sharing/SuccessAnimation";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useBookmarkLimitError } from "@/lib/bookmarkLimit";
import type { BookmarkLimitError } from "@/lib/bookmarkLimit";
import { useTranslation } from "@/lib/i18n/hooks";
import {
  isKnownUnreachable,
  isUnreachableError,
  queuePendingBookmark,
} from "@/lib/pendingBookmarks";
import type { PendingBookmarkInput } from "@/lib/pendingBookmarks";
import useAppSettings, { useSettings } from "@/lib/settings";
import { useUploadAsset } from "@/lib/upload";
import type { UploadFile } from "@/lib/upload";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { getExceededBookmarkQuota } from "@karakeep/shared-react/hooks/bookmark-limit";
import { useTRPC } from "@karakeep/shared-react/trpc";
import {
  BookmarkTypes,
  ZBookmark,
  zBookmarkUrlSchema,
} from "@karakeep/shared/types/bookmarks";

type Mode =
  | { type: "idle" }
  // There's no single bookmark to manage after sharing several files.
  | { type: "success"; bookmarkId?: string }
  | { type: "alreadyExists"; bookmarkId: string }
  // Kept on the device until the server can be reached.
  | { type: "queued" }
  | { type: "limitReached"; limit: BookmarkLimitError; notSaved: string }
  | { type: "error"; message: string };

function SaveBookmark({ setMode }: { setMode: (mode: Mode) => void }) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  // They've found the share sheet, so the home tip has nothing left to say.
  // A slow save can finish after people have moved on and changed settings or
  // signed out, so write against the store as it is now.
  const markShareSheetTipSeen = () => {
    const current = useSettings.getState();
    if (!current.settings.settings.shareSheetTipSeen) {
      void current.setSettings({
        ...current.settings.settings,
        shareSheetTipSeen: true,
      });
    }
  };

  const onSaved = (d: ZBookmark & { alreadyExists: boolean }) => {
    queryClient.invalidateQueries(api.bookmarks.getBookmarks.pathFilter());
    markShareSheetTipSeen();
    setMode({
      type: d.alreadyExists ? "alreadyExists" : "success",
      bookmarkId: d.id,
    });
  };

  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  const { settings, isLoading } = useAppSettings();
  const connectionStatus = useConnectionStatus();
  const queue = (input: PendingBookmarkInput) => {
    queuePendingBookmark(settings, input);
    markShareSheetTipSeen();
    setMode({ type: "queued" });
  };
  // The server only takes web links, so anything else would be dropped when
  // the queue is sent, and signed out there's no account to send it to. Let
  // those fail as before instead.
  const canQueue = (input: PendingBookmarkInput) =>
    !!settings.apiKey &&
    (input.type === "text" || /^https?:\/\//i.test(input.url));
  const save = (input: PendingBookmarkInput) => {
    if (isKnownUnreachable(connectionStatus) && canQueue(input)) {
      queue(input);
    } else if (input.type === "link") {
      mutate({ type: BookmarkTypes.LINK, url: input.url, source: "mobile" });
    } else {
      mutate({ type: BookmarkTypes.TEXT, text: input.text, source: "mobile" });
    }
  };
  const getBookmarkLimitError = useBookmarkLimitError();
  const { uploadAssetAsync } = useUploadAsset(settings);
  // Saves every file it can, then reports on all of them at once.
  const saveFiles = async (files: UploadFile[]) => {
    const saved: (ZBookmark & { alreadyExists: boolean })[] = [];
    const errors: unknown[] = [];
    for (const file of files) {
      try {
        saved.push(await uploadAssetAsync(file));
      } catch (e) {
        errors.push(e);
      }
    }
    if (saved.length > 0) {
      markShareSheetTipSeen();
    }
    const limit = await getBookmarkLimitError(
      errors.find((e) => getExceededBookmarkQuota(e) !== null),
    );
    const someFilesFailed = t("sharing.some_files_failed", {
      failed: errors.length,
      total: files.length,
    });
    if (limit) {
      setMode({
        type: "limitReached",
        limit,
        notSaved:
          files.length > 1 ? someFilesFailed : t("sharing.limit_not_saved"),
      });
    } else if (saved.length === 0) {
      const [error] = errors;
      setMode({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    } else if (errors.length > 0) {
      setMode({ type: "error", message: someFilesFailed });
    } else if (saved.length === 1) {
      onSaved(saved[0]);
    } else {
      setMode({ type: "success" });
    }
  };

  useEffect(() => {
    if (isLoading) {
      return;
    }
    // iOS apps can attach a preview image to a link they share.
    const isLinkWithPreview =
      Platform.OS === "ios" &&
      shareIntent?.type === "media" &&
      !!shareIntent.webUrl;
    // Files can come with text, like a caption or "Scanned with <app link>".
    if (!isPending && shareIntent?.files?.length && !isLinkWithPreview) {
      void saveFiles(
        shareIntent.files.map((file) => ({
          type: file.mimeType,
          name: file.fileName ?? "",
          uri: file.path,
        })),
      );
    } else if (!isPending && shareIntent.webUrl) {
      save({ type: "link", url: shareIntent.webUrl });
    } else if (!isPending && shareIntent?.text) {
      // Only web links are saved as links. Text like "TODO: buy milk" also
      // parses as a URL.
      save(
        zBookmarkUrlSchema.safeParse(shareIntent.text).success
          ? { type: "link", url: shareIntent.text }
          : { type: "text", text: shareIntent.text },
      );
    }
    if (hasShareIntent) {
      resetShareIntent();
    }
  }, [isLoading]);

  const { mutate, isPending } = useMutation(
    api.bookmarks.createBookmark.mutationOptions({
      onSuccess: onSaved,
      onError: async (error, variables) => {
        const input: PendingBookmarkInput | undefined =
          variables.type === BookmarkTypes.LINK
            ? { type: "link", url: variables.url }
            : variables.type === BookmarkTypes.TEXT
              ? { type: "text", text: variables.text }
              : undefined;
        if (input && isUnreachableError(error) && canQueue(input)) {
          queue(input);
          return;
        }
        const limit = await getBookmarkLimitError(error);
        setMode(
          limit
            ? {
                type: "limitReached",
                limit,
                notSaved: t("sharing.limit_not_saved"),
              }
            : { type: "error", message: error.message },
        );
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

  // Auto dismiss the modal after saving. The bookmark limit stays up, so that
  // there's time to read it and act on it.
  useEffect(() => {
    if (mode.type === "idle" || mode.type === "limitReached") {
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
    if (
      (mode.type === "success" || mode.type === "alreadyExists") &&
      mode.bookmarkId
    ) {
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

  const handleUpgrade = () => {
    // Leaves the home screen behind the subscription sheet to go back to.
    router.replace("/dashboard/(home)");
    router.push("/dashboard/settings/subscription");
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
      {(mode.type === "success" ||
        mode.type === "alreadyExists" ||
        mode.type === "queued") && (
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
              {mode.type === "queued"
                ? t("sharing.queued_title")
                : mode.type === "alreadyExists"
                  ? t("sharing.saved_existing")
                  : t("sharing.saved_new")}
            </Text>
            <Text
              variant="body"
              className="px-8 text-center text-muted-foreground"
            >
              {mode.type === "queued"
                ? t("sharing.queued_subtitle")
                : t("sharing.saved_subtitle")}
            </Text>
          </Animated.View>

          <Animated.View
            entering={FadeIn.delay(600).duration(300)}
            className="items-center gap-3 pt-2"
          >
            {mode.type !== "queued" && mode.bookmarkId && (
              <Button onPress={handleManage} variant="primary" size="lg">
                <Text className="font-medium text-primary-foreground">
                  {t("sharing.manage")}
                </Text>
              </Button>
            )}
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

      {/* Bookmark limit */}
      {mode.type === "limitReached" && (
        <BookmarkLimitReached
          limit={mode.limit}
          notSaved={mode.notSaved}
          onUpgrade={handleUpgrade}
          onDismiss={handleDismiss}
        />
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
