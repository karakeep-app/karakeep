import "@/globals.css";
import "expo-dev-client";

import { useEffect } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider as NavThemeProvider, useRouter } from "expo-router";
import { Stack } from "expo-router/stack";
import { ShareIntentProvider, useShareIntentContext } from "expo-share-intent";
import { StatusBar } from "expo-status-bar";
import { horizontalSafeAreaLayout } from "@/components/navigation/screen-layout";
import { StyledStack } from "@/components/navigation/stack";
import SplashScreenController from "@/components/SplashScreenController";
import { getFormSheetSurfaceOptions } from "@/lib/form-sheet-options";
import { useAppTranslation } from "@/lib/i18n/hooks";
import { isIOS26 } from "@/lib/ios";
import { Providers } from "@/lib/providers";
import { useColorScheme, useInitialAndroidBarSync } from "@/lib/useColorScheme";
import { cn } from "@/lib/utils";
import { NAV_THEME } from "@/theme";
import * as Sentry from "@sentry/react-native";

Sentry.init({
  dsn: "https://a61d93ed65066ed54c8566ba6b6a01d2@o4511008866172928.ingest.de.sentry.io/4511008868270160",

  // Adds more context data to events (IP address, cookies, user, etc.)
  // For more information, visit: https://docs.sentry.io/platforms/react-native/data-management/data-collected/
  sendDefaultPii: false,

  // Enable Logs
  enableLogs: false,

  // Expo's DOM component wrapper re-sends props to the reader's webview on
  // every render without catching the result, so once the native view is gone
  // each render reports an unhandled rejection. Harmless, but it used up the
  // whole Sentry quota. Android wraps the error in the function call; iOS
  // reports only the missing view.
  ignoreErrors: [
    /DomWebView\.injectJavaScript/,
    /Unable to find the 'DomWebView' view with tag/,
  ],
});

// Uses the same state as the sharing screen, which clears it once the share is
// handled. Otherwise, a share that follows quickly isn't seen as a new one.
function ShareIntentHandler() {
  const router = useRouter();
  const { hasShareIntent } = useShareIntentContext();

  useEffect(() => {
    if (hasShareIntent) {
      router.replace({
        pathname: "sharing",
      });
    }
  }, [hasShareIntent]);

  return null;
}

export default Sentry.wrap(function RootLayout() {
  useInitialAndroidBarSync();
  const { colorScheme, colors } = useColorScheme();
  const formSheetSurfaceOptions = getFormSheetSurfaceOptions(colors.sheet);
  // RootLayout sits above <Providers>/<I18nProvider>, so the translation
  // hook is bound to the shared singleton explicitly. Language changes still
  // re-render this component via the hook subscription.
  const { t } = useAppTranslation();

  return (
    <SafeAreaProvider>
      <KeyboardProvider
        statusBarTranslucent={Platform.OS !== "android" ? true : undefined}
        navigationBarTranslucent={Platform.OS !== "android" ? true : undefined}
      >
        <NavThemeProvider value={NAV_THEME[colorScheme]}>
          <SplashScreenController />
          <StyledStack
            layout={(props) => {
              return (
                <GestureHandlerRootView style={{ flex: 1 }}>
                  <ShareIntentProvider>
                    <ShareIntentHandler />
                    <Providers>{props.children}</Providers>
                  </ShareIntentProvider>
                </GestureHandlerRootView>
              );
            }}
            screenLayout={horizontalSafeAreaLayout(["dashboard"])}
            contentClassName={cn(
              "w-full flex-1 bg-gray-100 text-foreground dark:bg-background",
              colorScheme == "dark" ? "dark" : "light",
            )}
            screenOptions={{
              ...Platform.select({
                ios: {
                  headerTransparent: true,
                  headerBlurEffect: isIOS26 ? undefined : "systemMaterial",
                  headerLargeTitle: true,
                  headerLargeTitleShadowVisible: false,
                  headerLargeStyle: { backgroundColor: "transparent" },
                },
              }),
              headerShadowVisible: false,
            }}
          >
            <Stack.Screen
              name="dashboard"
              options={{
                headerShown: false,
              }}
            />
            <Stack.Screen
              name="index"
              options={{
                headerShown: false,
              }}
            />
            <Stack.Screen
              name="signin"
              options={{
                headerShown: true,
                headerBackVisible: true,
                headerBackTitle: t("app.back"),
                title: "",
              }}
            />
            <Stack.Screen
              name="sharing"
              options={{
                headerShown: false,
              }}
            />
            <Stack.Screen
              name="+not-found"
              options={{
                headerShown: false,
              }}
            />
            <Stack.Screen
              name="server-address"
              options={{
                ...formSheetSurfaceOptions,
                title: t("headers.server_address"),
                headerShown: true,
                headerTransparent: false,
                headerLargeTitle: false,
                presentation: Platform.select({
                  ios: "formSheet" as const,
                  default: "modal" as const,
                }),
                sheetGrabberVisible: true,
              }}
            />
            <Stack.Screen
              name="test-connection"
              options={{
                ...formSheetSurfaceOptions,
                title: t("headers.server_connection"),
                headerShown: true,
                headerTransparent: false,
                headerLargeTitle: false,
                presentation: Platform.select({
                  ios: "formSheet" as const,
                  default: "modal" as const,
                }),
                sheetGrabberVisible: true,
              }}
            />
          </StyledStack>
        </NavThemeProvider>
      </KeyboardProvider>
      <StatusBar style="auto" />
    </SafeAreaProvider>
  );
});
