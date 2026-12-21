import { Stack } from "expo-router/stack";
import { horizontalSafeAreaLayout } from "@/components/navigation/screen-layout";
import { tabScreenOptions } from "@/lib/tabScreenOptions";
import { Platform, View } from "react-native";
import BookmarkListHeader from "@/components/bookmarks/BookmarkListHeader";
import { SidebarToggleButton } from "@/components/navigation/SidebarToggleButton";
import { useTranslation } from "@/lib/i18n/hooks";
import { useSidebarHidden } from "@/lib/responsive";

export default function Layout() {
  const { t } = useTranslation();
  const sidebarHidden = useSidebarHidden();
  return (
    <Stack
      screenLayout={horizontalSafeAreaLayout()}
      screenOptions={{
        ...tabScreenOptions,
        ...Platform.select({
          ios: {
            headerLeft: () =>
              sidebarHidden ? (
                <View className="flex-row items-center gap-1">
                  <SidebarToggleButton />
                  <BookmarkListHeader />
                </View>
              ) : (
                <BookmarkListHeader />
              ),
          },
          android: {
            headerShown: false,
          },
        }),
      }}
    >
      <Stack.Screen name="index" options={{ title: t("tabs.home") }} />
    </Stack>
  );
}
