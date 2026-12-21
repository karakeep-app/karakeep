import { Stack } from "expo-router/stack";
import { horizontalSafeAreaLayout } from "@/components/navigation/screen-layout";
import { SidebarToggleButton } from "@/components/navigation/SidebarToggleButton";
import { useTranslation } from "@/lib/i18n/hooks";
import { useSidebarHidden } from "@/lib/responsive";
import { tabScreenOptions } from "@/lib/tabScreenOptions";

export default function Layout() {
  const { t } = useTranslation();
  const sidebarHidden = useSidebarHidden();
  return (
    <Stack
      screenOptions={{
        ...tabScreenOptions,
        headerLeft: sidebarHidden ? () => <SidebarToggleButton /> : undefined,
      }}
      screenLayout={horizontalSafeAreaLayout()}
    >
      <Stack.Screen name="index" options={{ title: t("tabs.search") }} />
    </Stack>
  );
}
