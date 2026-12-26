import React, { useState } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SheetHeader, useDiscardGuard } from "@/components/ui/SheetHeader";
import { Text } from "@/components/ui/Text";
import { showOrganizeToast } from "@/components/ui/Toast";

import { useBookmarkLimitError } from "@/lib/bookmarkLimit";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import {
  isKnownUnreachable,
  isUnreachableError,
  queuePendingBookmark,
} from "@/lib/pendingBookmarks";
import type { PendingBookmarkInput } from "@/lib/pendingBookmarks";
import useAppSettings from "@/lib/settings";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { toast as sonnerToast } from "sonner-native";
import { useColorScheme } from "@/lib/useColorScheme";
import { Link as LinkIcon, NotepadText } from "lucide-react-native";

import { useCreateBookmark } from "@karakeep/shared-react/hooks/bookmarks";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

// People type links as "example.com/page" as often as with a scheme.
const BARE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i;

function parseHttpUrl(text: string) {
  try {
    const url = new URL(BARE_DOMAIN.test(text) ? `https://${text}` : text);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const NoteEditorPage = () => {
  const dismiss = () => {
    router.back();
  };

  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [canUpgrade, setCanUpgrade] = useState(false);
  const getBookmarkLimitError = useBookmarkLimitError();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const { settings } = useAppSettings();
  const connectionStatus = useConnectionStatus();

  const queue = (input: PendingBookmarkInput) => {
    queuePendingBookmark(settings, input);
    sonnerToast(t("pending_bookmarks.queued_toast"));
    allowLeave();
    dismiss();
  };

  const { mutate: createBookmark, isPending } = useCreateBookmark({
    onSuccess: (resp) => {
      showOrganizeToast(
        resp.alreadyExists
          ? t("bookmarks.already_saved")
          : t("bookmarks.saved_toast"),
        resp.id,
      );
      allowLeave();
      dismiss();
    },
    onError: async (e, variables) => {
      if (isUnreachableError(e)) {
        if (variables.type === BookmarkTypes.LINK) {
          queue({ type: "link", url: variables.url });
          return;
        }
        if (variables.type === BookmarkTypes.TEXT) {
          queue({ type: "text", text: variables.text });
          return;
        }
      }
      const limit = await getBookmarkLimitError(e);
      setCanUpgrade(!!limit?.canUpgrade);
      setError(
        limit
          ? limit.message
          : e.data?.zodError
            ? t("bookmarks.save_invalid")
            : e.data?.code
              ? t("bookmarks.save_failed", { error: e.message })
              : t("bookmarks.save_unreachable"),
      );
    },
  });

  const trimmed = text.trim();
  const allowLeave = useDiscardGuard(!!trimmed);
  const parsedUrl = parseHttpUrl(trimmed);
  const isLink = parsedUrl !== null;

  const onSubmit = () => {
    if (!trimmed) {
      return;
    }
    if (isKnownUnreachable(connectionStatus)) {
      queue(
        parsedUrl
          ? { type: "link", url: parsedUrl.toString() }
          : { type: "text", text: trimmed },
      );
    } else if (parsedUrl) {
      createBookmark({
        type: BookmarkTypes.LINK,
        url: parsedUrl.toString(),
        source: "mobile",
      });
    } else {
      createBookmark({
        type: BookmarkTypes.TEXT,
        text: trimmed,
        source: "mobile",
      });
    }
  };

  const HintIcon = isLink ? LinkIcon : NotepadText;
  const insets = useSafeAreaInsets();

  return (
    // Shrink above the keyboard so the field and the hint below it stay
    // visible. `automaticOffset` accounts for the header and the sheet.
    <KeyboardAvoidingView
      behavior="padding"
      automaticOffset
      style={{ flex: 1 }}
    >
      <View
        className="flex-1 gap-2 px-4 pt-2"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        <SheetHeader
          onCancel={dismiss}
          onSave={onSubmit}
          saveDisabled={!trimmed}
          isSaving={isPending}
        />
        <Input
          onChangeText={(value) => {
            setText(value);
            setError(undefined);
          }}
          className="flex-1"
          inputClasses="flex-1"
          multiline
          placeholder={t("bookmarks.new_placeholder")}
          autoFocus
          autoCapitalize="sentences"
          textAlignVertical="top"
        />
        {error ? (
          <View className="flex-row items-center justify-between gap-3 px-4">
            <Text variant="footnote" className="flex-1 text-destructive">
              {error}
            </Text>
            {canUpgrade && (
              <Button
                size="sm"
                // On top of this sheet, which keeps what they've typed.
                onPress={() => router.push("/dashboard/settings/subscription")}
              >
                <Text>{tShared("bookmark_limit.upgrade")}</Text>
              </Button>
            )}
          </View>
        ) : trimmed ? (
          <View className="flex-row items-center gap-1.5 px-4">
            <HintIcon size={13} color={colors.grey} />
            <Text variant="footnote" color="tertiary">
              {isLink
                ? t("bookmarks.saves_as_link")
                : t("bookmarks.saves_as_note")}
            </Text>
          </View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
};

export default NoteEditorPage;
