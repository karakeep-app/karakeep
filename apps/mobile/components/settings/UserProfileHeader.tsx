import { Pressable, View } from "react-native";
import { Avatar } from "@/components/ui/Avatar";
import ChevronRight from "@/components/ui/ChevronRight";
import { useTranslation } from "@/lib/i18n/hooks";
import { Text } from "@/components/ui/Text";

interface UserProfileHeaderProps {
  image?: string | null;
  name?: string | null;
  email?: string | null;
  onPress: () => void;
}

/** A compact account row, so settings themselves start on the first screen. */
export function UserProfileHeader({
  image,
  name,
  email,
  onPress,
}: UserProfileHeaderProps) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      className="flex-row items-center gap-3 rounded-xl bg-card px-4 py-3 active:opacity-60"
      onPress={onPress}
      style={{ borderCurve: "continuous" }}
    >
      <Avatar image={image} name={name} size={44} />
      <View className="min-w-0 flex-1">
        <Text variant="heading" numberOfLines={1}>
          {name ?? t("profile.your_account")}
        </Text>
        {email ? (
          <Text variant="footnote" color="tertiary" numberOfLines={1}>
            {email}
          </Text>
        ) : null}
      </View>
      <ChevronRight size={16} />
    </Pressable>
  );
}
