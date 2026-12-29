import { getGlobalOptions } from "@/lib/globals";
import { getApiHeaders } from "@/lib/http";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";

import type { AppRouter } from "@karakeep/trpc/routers/_app";
import { TRPC_MAX_URL_LENGTH_INTERNAL } from "@karakeep/shared/trpc";

export function getAPIClient() {
  return getAPIClientFor(getGlobalOptions());
}

export function getAPIClientFor(opts: { serverAddr: string; apiKey: string }) {
  return createTRPCClient<AppRouter>({
    links: [
      httpBatchLink({
        url: `${opts.serverAddr}/api/trpc`,
        maxURLLength: TRPC_MAX_URL_LENGTH_INTERNAL,
        transformer: superjson,
        headers: getApiHeaders(opts.apiKey),
      }),
    ],
  });
}
