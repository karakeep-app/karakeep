"use client";

import type { UserLocalSettings } from "@/lib/userLocalSettings/types";
import React, { useEffect, useState } from "react";
import { ThemeColorSync } from "@/components/theme-color-sync";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Session, SessionProvider } from "@/lib/auth/client";
import { installRecentErrorCapture } from "@/lib/problemReport/recentErrors";
import { UserLocalSettingsProvider } from "@/lib/userLocalSettings/UserLocalSettingsProvider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTRPCClient, httpBatchLink, loggerLink } from "@trpc/client";
import superjson from "superjson";

import type { ClientConfig } from "@karakeep/shared/config";
import type { AppRouter } from "@karakeep/trpc/routers/_app";
import { ClientConfigProvider } from "@karakeep/shared-react/providers/client-config-provider";
import {
  TRPC_MAX_URL_LENGTH_INTERNAL,
  TRPCProvider,
} from "@karakeep/shared-react/trpc";

import CustomI18nextProvider from "./i18n/provider";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // With SSR, we usually want to set some default staleTime
        // above 0 to avoid refetching immediately on the client
        staleTime: 60 * 1000,
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined = undefined;

function getQueryClient() {
  if (typeof window === "undefined") {
    // Server: always make a new query client
    return makeQueryClient();
  } else {
    // Browser: make a new query client if we don't already have one
    // This is very important so we don't re-make a new client if React
    // supsends during the initial render. This may not be needed if we
    // have a suspense boundary BELOW the creation of the query client
    if (!browserQueryClient) browserQueryClient = makeQueryClient();
    return browserQueryClient;
  }
}

export default function Providers({
  children,
  session,
  clientConfig,
  userLocalSettings,
}: {
  children: React.ReactNode;
  session: Session | null;
  clientConfig: ClientConfig;
  userLocalSettings: UserLocalSettings;
}) {
  const queryClient = getQueryClient();

  useEffect(() => {
    if (clientConfig.problemReports.enabled) {
      installRecentErrorCapture();
    }
  }, [clientConfig.problemReports.enabled]);

  const [trpcClient] = useState(() =>
    createTRPCClient<AppRouter>({
      links: [
        loggerLink({
          enabled: (op) =>
            process.env.NODE_ENV === "development" ||
            (op.direction === "down" && op.result instanceof Error),
        }),
        httpBatchLink({
          // TODO: Change this to be a full URL exposed as a client side setting
          url: `/api/trpc?client=web`,
          maxURLLength: TRPC_MAX_URL_LENGTH_INTERNAL,
          transformer: superjson,
        }),
      ],
    }),
  );

  return (
    <ClientConfigProvider value={clientConfig}>
      <UserLocalSettingsProvider initialSettings={userLocalSettings}>
        <SessionProvider session={session}>
          <QueryClientProvider client={queryClient}>
            <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
              <CustomI18nextProvider lang={userLocalSettings.lang}>
                <ThemeProvider
                  attribute="class"
                  defaultTheme="system"
                  enableSystem
                  disableTransitionOnChange
                >
                  <ThemeColorSync />
                  <TooltipProvider delayDuration={0}>
                    {children}
                  </TooltipProvider>
                </ThemeProvider>
              </CustomI18nextProvider>
            </TRPCProvider>
          </QueryClientProvider>
        </SessionProvider>
      </UserLocalSettingsProvider>
    </ClientConfigProvider>
  );
}
