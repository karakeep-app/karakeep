import { Platform, Pressable } from "react-native";
import * as Haptics from "expo-haptics";
import { TailwindResolver } from "@/components/TailwindResolver";
import { Text } from "@/components/ui/Text";
import { useMenuIconColors } from "@/lib/useMenuIconColors";
import { cn } from "@/lib/utils";
import type { MenuAction } from "@react-native-menu/menu";
import { MenuView } from "@react-native-menu/menu";
import type { LucideIcon } from "lucide-react-native";
import { ChevronDown } from "lucide-react-native";

/**
 * A pill showing the selected option, which opens a menu with all of them. The
 * first option is the default, and the pill is highlighted for the others.
 */
export function SearchOptionMenu<T extends string>({
  title,
  options,
  value,
  onValueChange,
  accessibilityLabel,
  accessibilityHint,
}: {
  title: string;
  options: {
    value: T;
    label: string;
    description?: string;
    image: MenuAction["image"];
    Icon: LucideIcon;
  }[];
  value: T;
  onValueChange: (value: T) => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
}) {
  const { menuIconColor } = useMenuIconColors();

  const active = options.find((option) => option.value === value) ?? options[0];
  const isDefault = active === options[0];
  const colorClass = isDefault ? "text-muted-foreground" : "text-primary";

  const actions = options.map((option) => ({
    id: option.value,
    title: option.label,
    subtitle: option.description,
    state: option.value === value ? ("on" as const) : ("off" as const),
    image: Platform.select({ ios: option.image }),
    imageColor: Platform.select({ ios: menuIconColor }),
  }));

  return (
    <MenuView
      title={title}
      actions={actions}
      shouldOpenOnLongPress={false}
      onPressAction={({ nativeEvent }) => {
        const option = options.find(({ value }) => value === nativeEvent.event);
        if (!option || option.value === value) {
          return;
        }
        if (Platform.OS === "ios") {
          void Haptics.selectionAsync();
        }
        onValueChange(option.value);
      }}
    >
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityRole="button"
        className={cn(
          "min-h-11 flex-row items-center gap-1.5 rounded-full border px-3",
          isDefault
            ? "border-border bg-card"
            : "border-primary/20 bg-primary/10",
        )}
      >
        <TailwindResolver
          className={colorClass}
          comp={(styles) => (
            <active.Icon size={16} color={styles?.color?.toString()} />
          )}
        />
        <Text variant="footnote" className={cn("font-medium", colorClass)}>
          {active.label}
        </Text>
        <TailwindResolver
          className={colorClass}
          comp={(styles) => (
            <ChevronDown size={14} color={styles?.color?.toString()} />
          )}
        />
      </Pressable>
    </MenuView>
  );
}
