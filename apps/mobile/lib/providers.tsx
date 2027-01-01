import { useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OfflineDownloadSync } from "@/components/OfflineDownloadSync";
import { PendingBookmarksSync } from "@/components/PendingBookmarksSync";
import FullPageSpinner from "@/components/ui/FullPageSpinner";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { SIDEBAR_WIDTH, useShowSidebar } from "@/lib/responsive";
import { Toaster } from "sonner-native";

import { TRPCSettingsProvider } from "@karakeep/shared-react/providers/trpc-provider";

import {
  CACHE_MAX_AGE,
  dehydrateOptions,
  makeMobileQueryClient,
  queryPersister,
  setupCachePersistence,
  setupOnlineManager,
} from "./offlineCache";
import { ClientConfigProvider } from "./client-config";
import { ConnectionStatusProvider } from "./useConnectionStatus";
import { I18nProvider } from "./i18n/provider";
import { ReaderSettingsProvider } from "./readerSettings";
import type { Settings } from "./settings";
import useAppSettings from "./settings";
import { useColorScheme } from "./useColorScheme";

/**
 * Mounted once per account, so that each one starts with an empty query client
 * and can't see or save what the previous one loaded.
 */
function AccountQueryProvider({
  buster,
  settings,
  children,
}: {
  buster: string;
  settings: Settings;
  children: React.ReactNode;
}) {
  const [queryClient] = useState(() => makeMobileQueryClient());
  const persistOptions = useMemo(
    () => ({
      persister: queryPersister,
      maxAge: CACHE_MAX_AGE,
      buster,
      dehydrateOptions,
    }),
    [buster],
  );

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <TRPCSettingsProvider
        client="mobile"
        settings={settings}
        queryClient={queryClient}
      >
        {children}
      </TRPCSettingsProvider>
    </PersistQueryClientProvider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const { isDarkColorScheme } = useColorScheme();
  const { settings, isLoading, load } = useAppSettings();
  const insets = useSafeAreaInsets();
  // The dashboard's sidebar only shows once signed in.
  const showSidebar = useShowSidebar() && !!settings.apiKey;

  useEffect(() => {
    load();
    setupOnlineManager();
    return setupCachePersistence();
  }, []);

  // API key sign-ins have no key id, and must not count as signed out.
  const account = settings.apiKey
    ? (settings.apiKeyId ?? "anon")
    : "signed-out";
  const buster = `${settings.address}|${account}`;

  if (isLoading) {
    // Don't render anything if the settings still hasn't been loaded
    return <FullPageSpinner />;
  }

  return (
    <AccountQueryProvider key={buster} buster={buster} settings={settings}>
      <ClientConfigProvider>
        <I18nProvider>
          <OfflineDownloadSync />
          <ConnectionStatusProvider enabled={!!settings.apiKey}>
            <PendingBookmarksSync />
            <ReaderSettingsProvider>
              {children}
              <Toaster
                position="bottom-center"
                offset={Platform.OS === "android" ? 170 : 100}
                toastOptions={{
                  // Center toasts over the content, clear of the sidebar
                  // and iPhone Duo's rail.
                  toastContainerStyle: {
                    // The sidebar already keeps clear of the rail when
                    // it's on that side.
                    paddingLeft: showSidebar ? SIDEBAR_WIDTH : insets.left,
                    paddingRight: insets.right,
                  },
                  // Raised above the near-black cards and page in dark mode.
                  style: {
                    backgroundColor: isDarkColorScheme ? "#3a3a3c" : "#ffffff",
                    borderRadius: 16,
                  },
                  titleStyle: {
                    color: isDarkColorScheme ? "#ffffff" : "#000000",
                  },
                }}
              />
            </ReaderSettingsProvider>
          </ConnectionStatusProvider>
        </I18nProvider>
      </ClientConfigProvider>
    </AccountQueryProvider>
  );
}
