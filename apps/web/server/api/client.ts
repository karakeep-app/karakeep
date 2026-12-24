import { cache } from "react";
import { headers } from "next/headers";
import { getServerAuthSession, verifyApiAccessToken } from "@/server/auth";
import { getClientIp } from "@/server/clientIp";
import { and, eq } from "drizzle-orm";

import type { ZApiKeyScope } from "@karakeep/shared/types/apiKeys";
import { db } from "@karakeep/db";
import { oauthConsents, users } from "@karakeep/db/schema";
import { Context, createCallerFactory } from "@karakeep/trpc";
import { authenticateApiKey } from "@karakeep/trpc/auth";
import { appRouter } from "@karakeep/trpc/routers/_app";

// OAuth clients are treated as API keys with these scopes, so everything API
// keys can't do (e.g. managing API keys or the account) is off limits to them
// as well. The consent page describes these to the user.
const OAUTH_SCOPES: ZApiKeyScope[] = [
  "bookmarks:readwrite",
  "lists:readwrite",
  "tags:readwrite",
  "highlights:readwrite",
  "assets:read",
];

// The context of a request made with an OAuth access token that has the given
// (already verified) claims, or null if it no longer grants access.
export async function createOAuthContext(
  { sub, azp }: { sub?: string; azp?: unknown },
  ip: string | null,
): Promise<Context | null> {
  if (!sub || typeof azp !== "string") {
    return null;
  }
  // Access tokens stay valid until they expire, so requiring the user's
  // consent here is what cuts off an app as soon as it's disconnected.
  const [grant] = await db
    .select({ user: users })
    .from(oauthConsents)
    .innerJoin(users, eq(users.id, oauthConsents.userId))
    .where(and(eq(oauthConsents.userId, sub), eq(oauthConsents.clientId, azp)))
    .limit(1);
  if (!grant) {
    return null;
  }
  return {
    user: grant.user,
    // The key id doesn't match any API key.
    auth: { type: "apiKey", keyId: "oauth", scopes: OAUTH_SCOPES },
    db,
    req: { ip },
  };
}

export async function createContextFromRequest(req: Request) {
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
      // Fallthrough to OAuth access tokens
    }

    const claims = await verifyApiAccessToken(token);
    const oauthContext = claims ? await createOAuthContext(claims, ip) : null;
    if (oauthContext) {
      return oauthContext;
    }
    // Fallthrough to cookie-based auth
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
