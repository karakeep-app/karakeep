import { Pressable } from "react-native";
import { AppIcon } from "@/components/ui/AppIcon";
import { useTranslation } from "@/lib/i18n/hooks";
import useAppSettings from "@/lib/settings";
import { useColorScheme } from "@/lib/useColorScheme";
import { PanelLeft } from "lucide-react-native";

/**
 * Hides the dashboard's sidebar from its header, and brings it back from the
 * main screens' headers. The choice is saved, and the tab bar stands in for
 * the sidebar while it's hidden.
 */
export function SidebarToggleButton({ color }: { color?: string }) {
  const { settings, setSettings } = useAppSettings();
  const { colors } = useColorScheme();
  const { t } = useTranslation();

  return (
    <Pressable
      onPress={() =>
        setSettings({ ...settings, showSidebar: !settings.showSidebar })
      }
      accessibilityRole="button"
      accessibilityLabel={
        settings.showSidebar ? t("sidebar.hide") : t("sidebar.show")
      }
      hitSlop={4}
      className="h-9 w-9 items-center justify-center"
    >
      <AppIcon icon={PanelLeft} size={20} color={color ?? colors.foreground} />
    </Pressable>
  );
}
