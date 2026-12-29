import { cache } from "react";
import { headers } from "next/headers";
import { getServerAuthSession } from "@/server/auth";
import { getClientIp } from "@/server/clientIp";

import { db } from "@karakeep/db";
import { withEventLogSource } from "@karakeep/shared-server/eventLogger";
import serverConfig from "@karakeep/shared/config";
import { Context, createCallerFactory } from "@karakeep/trpc";
import { authenticateApiKey } from "@karakeep/trpc/auth";
import { appRouter } from "@karakeep/trpc/routers/_app";

export async function withRequestContext<T>(
  req: Request,
  handle: (ctx: Context) => Promise<T>,
) {
  const ctx = await createContextFromRequest(req);
  if (!serverConfig.eventLogs.enabled) {
    return handle(ctx);
  }

  // The extension uses a query parameter so older servers' CORS policies
  // don't need to allow a new header.
  const client =
    req.headers.get("X-Karakeep-Client") ??
    new URL(req.url).searchParams.get("client") ??
    (ctx.auth?.type === "session" ? "web" : "api");
  return withEventLogSource(client, () => handle(ctx));
}

async function createContextFromRequest(req: Request) {
  // TODO: This is a hack until we offer a proper REST API instead of the trpc based one.
  // Check if the request has an Authorization token, if it does, assume that API key authentication is requested.
  const ip = getClientIp(req.headers);
  const authorizationHeader = req.headers.get("Authorization");
  if (authorizationHeader && authorizationHeader.startsWith("Bearer ")) {
    const token = authorizationHeader.split(" ")[1];
    try {
      const authResult = await authenticateApiKey(token, db);
      return {
        user: authResult.user,
        auth: {
          type: "apiKey" as const,
          keyId: authResult.apiKey.keyId,
          scopes: authResult.apiKey.scopes,
        },
        db,
        req: {
          ip,
        },
      };
    } catch {
      // Fallthrough to cookie-based auth
    }
  }

  return createContext(db, ip);
}

export const createContext = async (
  database?: typeof db,
  ip?: string | null,
): Promise<Context> => {
  const session = await getServerAuthSession();
  if (ip === undefined) {
    const hdrs = await headers();
    ip = getClientIp(hdrs);
  }
  return {
    user: session?.user ?? null,
    auth: session?.user
      ? {
          type: "session" as const,
        }
      : null,
    db: database ?? db,
    req: {
      ip,
    },
  };
};

const createCaller = createCallerFactory(appRouter);

export const api = createCaller(createContext);

export const createTrcpClientFromCtx = createCaller;

// Request-scoped cached SSR reads deduplicated across layouts, pages, and
// generateMetadata within a single render pass.
export const getCachedUserSettings = cache(() => api.users.settings());
export const getCachedLists = cache(() => api.lists.list());
export const getCachedList = cache((listId: string) =>
  api.lists.get({ listId }),
);
export const getCachedTag = cache((tagId: string) => api.tags.get({ tagId }));
