import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { AppIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import type { BookmarkLimitError } from "@/lib/bookmarkLimit";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { Bookmark } from "lucide-react-native";

export default function BookmarkLimitReached({
  limit,
  notSaved,
  onUpgrade,
  onDismiss,
}: {
  limit: BookmarkLimitError;
  /** Says what couldn't be saved. */
  notSaved: string;
  onUpgrade: () => void;
  onDismiss: () => void;
}) {
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();

  useEffect(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  }, []);

  return (
    <View className="w-full max-w-sm items-center gap-8 px-8">
      <Animated.View entering={ZoomIn.duration(250)}>
        <View className="h-24 w-24 items-center justify-center rounded-full bg-primary/10">
          <AppIcon icon={Bookmark} size={42} color={colors.primary} />
        </View>
      </Animated.View>

      <Animated.View entering={FadeIn.delay(150).duration(300)}>
        <Text
          variant="title1"
          className="text-center font-semibold text-foreground"
        >
          {limit.message}
        </Text>
        <Text variant="body" className="mt-3 text-center text-muted-foreground">
          {notSaved}
          {"\n"}
          {limit.canUpgrade
            ? t("sharing.limit_upgrade_hint")
            : t("sharing.limit_delete_hint")}
        </Text>
      </Animated.View>

      <Animated.View
        entering={FadeIn.delay(300).duration(300)}
        style={{ width: "100%" }}
      >
        {limit.canUpgrade && (
          <Button onPress={onUpgrade} size="lg" className="mb-2">
            <Text>{tShared("bookmark_limit.upgrade")}</Text>
          </Button>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={onDismiss}
          className="items-center px-4 py-3 active:opacity-60"
        >
          <Text className="text-muted-foreground">{t("sharing.dismiss")}</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}
