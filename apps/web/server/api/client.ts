import { cache } from "react";
import { headers } from "next/headers";
import { getServerAuthSession, verifyMcpAccessToken } from "@/server/auth";
import { getClientIp } from "@/server/clientIp";

import type { ZApiKeyScope } from "@karakeep/shared/types/apiKeys";
import { db } from "@karakeep/db";
import { Context, createCallerFactory } from "@karakeep/trpc";
import { authenticateApiKey } from "@karakeep/trpc/auth";
import { appRouter } from "@karakeep/trpc/routers/_app";

// What the MCP server's tools need. MCP access tokens are treated as API keys
// with these scopes, so that everything API keys can't do (e.g. managing API
// keys or the account) is off limits to them as well.
const MCP_ACCESS_TOKEN_SCOPES: ZApiKeyScope[] = [
  "bookmarks:readwrite",
  "lists:readwrite",
  "tags:readwrite",
  "highlights:readwrite",
  "assets:read",
];
// Doesn't match any API key, so MCP access tokens can't revoke API keys either.
const MCP_ACCESS_TOKEN_KEY_ID = "mcp";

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
      // Fallthrough to MCP access tokens
    }

    const mcpUserId = await verifyMcpAccessToken(token);
    const mcpUser = mcpUserId
      ? await db.query.users.findFirst({
          where: (u, { eq }) => eq(u.id, mcpUserId),
        })
      : undefined;
    if (mcpUser) {
      return {
        user: mcpUser,
        auth: {
          type: "apiKey" as const,
          keyId: MCP_ACCESS_TOKEN_KEY_ID,
          scopes: MCP_ACCESS_TOKEN_SCOPES,
        },
        db,
        req: {
          ip,
        },
      };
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
