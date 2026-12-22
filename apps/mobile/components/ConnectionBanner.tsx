import { Pressable } from "react-native";
import { useRouter } from "expo-router";
import ChevronRight from "@/components/ui/ChevronRight";
import { Text } from "@/components/ui/Text";
import { useTranslation } from "@/lib/i18n/hooks";
import { getOfflineLibraryScope } from "@/lib/offlineLibrary";
import { usePendingBookmarkCount } from "@/lib/pendingBookmarks";
import useAppSettings from "@/lib/settings";
import { useColorScheme } from "@/lib/useColorScheme";
import { cn } from "@/lib/utils";
import { useConnectionStatus } from "@/lib/useConnectionStatus";
import { CloudOff, CloudUpload, WifiOff } from "lucide-react-native";

/**
 * Says up front that the feed is a saved copy, rather than letting people find
 * out when an action fails, and leads to anything still waiting to be sent.
 *
 * `pendingOnly` leaves out the connection status, for full-page errors that
 * already explain it.
 */
export function ConnectionBanner({
  pendingOnly = false,
}: {
  pendingOnly?: boolean;
}) {
  const connectionStatus = useConnectionStatus();
  const status = pendingOnly ? undefined : connectionStatus;
  const router = useRouter();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { settings } = useAppSettings();
  const pendingCount = usePendingBookmarkCount(
    getOfflineLibraryScope(settings),
  );
  const unreachable =
    status === "device-offline" || status === "server-unreachable";

  // Back online, the queue normally empties in moments; it stays visible if
  // something holds it up, like rate limiting.
  if (!unreachable && pendingCount === 0) {
    return null;
  }

  const Icon =
    status === "device-offline"
      ? WifiOff
      : status === "server-unreachable"
        ? CloudOff
        : CloudUpload;
  const pendingText =
    pendingCount > 0
      ? t("pending_bookmarks.banner", { count: pendingCount })
      : undefined;
  const statusText =
    status === "device-offline"
      ? t("offline_state.banner_offline")
      : status === "server-unreachable"
        ? t("offline_state.banner_unreachable")
        : undefined;

  return (
    <Pressable
      accessibilityRole={pendingCount > 0 ? "button" : "alert"}
      accessibilityHint={
        pendingCount > 0 ? t("pending_bookmarks.banner_hint") : undefined
      }
      disabled={pendingCount === 0}
      onPress={() => router.push("/dashboard/pending")}
      className={cn(
        "flex-row items-center gap-2 rounded-xl bg-card px-3 py-2 active:opacity-70",
        pendingOnly ? "mt-6 w-full" : "mb-2.5",
      )}
      style={{ borderCurve: "continuous" }}
    >
      <Icon size={15} color={colors.grey} />
      <Text variant="footnote" color="tertiary" className="flex-1">
        {[statusText, pendingText].filter(Boolean).join(" ")}
      </Text>
      {pendingCount > 0 && <ChevronRight size={15} />}
    </Pressable>
  );
}
