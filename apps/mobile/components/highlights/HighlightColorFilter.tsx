import { Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Text } from "@/components/ui/Text";
import { useSharedTranslation, useTranslation } from "@/lib/i18n/hooks";
import { cn } from "@/lib/utils";

import type { ZHighlightColor } from "@karakeep/shared/types/highlights";
import { SUPPORTED_HIGHLIGHT_COLORS } from "@karakeep/shared/types/highlights";

import { HIGHLIGHT_BAR_COLORS } from "./HighlightCard";

export default function HighlightColorFilter({
  value,
  onChange,
}: {
  value: ZHighlightColor | undefined;
  onChange: (color: ZHighlightColor | undefined) => void;
}) {
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  return (
    <View className="flex-row flex-wrap gap-2">
      {SUPPORTED_HIGHLIGHT_COLORS.map((color) => {
        const selected = color === value;
        return (
          <Pressable
            key={color}
            accessibilityRole="button"
            accessibilityHint={t("highlights.color_filter_hint")}
            accessibilityState={{ selected }}
            className={cn(
              "min-h-11 flex-row items-center gap-1.5 rounded-full border px-3 active:opacity-60",
              selected
                ? "border-primary/20 bg-primary/10"
                : "border-border bg-card",
            )}
            onPress={() => {
              void Haptics.selectionAsync();
              onChange(selected ? undefined : color);
            }}
          >
            <View
              className="h-3 w-3 rounded-full"
              style={{ backgroundColor: HIGHLIGHT_BAR_COLORS[color] }}
            />
            <Text
              variant="footnote"
              className={cn("font-medium", selected && "text-primary")}
            >
              {tShared(`highlights.color_names.${color}`)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
