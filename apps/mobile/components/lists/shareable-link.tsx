import { Platform, Pressable, Share, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { useTranslation } from "@/lib/i18n/hooks";
import { useColorScheme } from "@/lib/useColorScheme";
import { Copy, Share2 } from "lucide-react-native";

export function ShareableLink({
  url,
  copiedMessage,
}: {
  url: string;
  copiedMessage: string;
}) {
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { toast } = useToast();

  const shareLink = async (copy: boolean) => {
    try {
      if (copy) {
        await Clipboard.setStringAsync(url);
        toast({ message: copiedMessage, showProgress: false });
      } else {
        await Share.share(Platform.OS === "ios" ? { url } : { message: url });
      }
    } catch {
      toast({
        message: t("list_sharing.share_link_failed"),
        variant: "destructive",
        showProgress: false,
      });
    }
  };

  return (
    <View className="gap-2 px-4 py-3">
      <Text variant="footnote" color="tertiary" selectable>
        {url}
      </Text>
      <View className="flex-row gap-3">
        <Pressable
          accessibilityRole="button"
          onPress={() => void shareLink(true)}
          className="min-h-11 flex-row items-center gap-2 pr-3 active:opacity-70"
        >
          <Copy size={18} color={colors.primary} />
          <Text className="text-primary">{t("list_sharing.copy_link")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => void shareLink(false)}
          className="min-h-11 flex-row items-center gap-2 px-3 active:opacity-70"
        >
          <Share2 size={18} color={colors.primary} />
          <Text className="text-primary">{t("list_sharing.share_link")}</Text>
        </Pressable>
      </View>
    </View>
  );
}
