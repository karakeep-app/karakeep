import { auth, MCP_RESOURCE } from "@/server/auth";
import { getClientIp } from "@/server/clientIp";
import { requireMcpAuth } from "@better-auth/mcp";
import { createResourceServerChallenge } from "@better-auth/oauth-provider";
import {
  createMcpHandler,
  isInputRequiredResult,
} from "@modelcontextprotocol/server";
import { APIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";

import type { CallToolResult } from "@modelcontextprotocol/server";
import type { ZApiKeyScope } from "@karakeep/shared/types/apiKeys";
import allApp from "@karakeep/api";
import { db } from "@karakeep/db";
import { oauthConsents, users } from "@karakeep/db/schema";
import { createMcpServer } from "@karakeep/mcp/src/server";
import { createKarakeepClient } from "@karakeep/sdk";
import {
  recordEventLogFailure,
  withEventLog,
  withEventLogSource,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { Context } from "@karakeep/trpc";

// What the tools need. They call the API as if they were using an API key with
// these scopes, so everything API keys can't do (e.g. managing API keys or the
// account) is off limits to them as well.
const MCP_SCOPES: ZApiKeyScope[] = [
  "bookmarks:readwrite",
  "lists:readwrite",
  "tags:readwrite",
  "highlights:readwrite",
  "assets:read",
];

// The API, called in-process with an already authenticated context.
const api = new Hono<{
  Bindings: { ctx: Context };
  Variables: { ctx: Context };
}>()
  .basePath("/api")
  .use(async (c, next) => {
    c.set("ctx", c.env.ctx);
    await next();
  })
  .route("/", allApp);

function createClient(ctx: Context) {
  return createKarakeepClient({
    baseUrl: `${serverConfig.publicUrl}/api/v1`,
    headers: { "Content-Type": "application/json" },
    fetch: async (request) => api.fetch(request, { ctx }),
  });
}

// Answers a valid token that no longer grants access the way requireMcpAuth
// answers invalid ones, so that the client asks the user to sign in again.
function rejectToken(request: Request) {
  const challenge = createResourceServerChallenge(
    new APIError("UNAUTHORIZED", { error: "invalid_token" }),
    MCP_RESOURCE,
    { request },
  );
  return new Response(null, { status: 401, headers: challenge?.headers });
}

function getErrorText({ content }: CallToolResult) {
  return content.map((c) => (c.type === "text" ? c.text : c.type)).join("\n");
}

async function handler(request: Request) {
  if (!serverConfig.auth.mcp.enabled) {
    return new Response(null, { status: 404 });
  }
  // Required by the MCP spec against DNS rebinding. Only browsers send an
  // Origin, other clients aren't affected.
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(MCP_RESOURCE).origin) {
    return new Response(null, { status: 403 });
  }

  return requireMcpAuth(
    // The options of the verification table only set its model name, which
    // TypeScript considers unrelated to the (optional) options this reads.
    auth as Parameters<typeof requireMcpAuth>[0],
    async (_, { sub, azp }) => {
      if (!sub || typeof azp !== "string") {
        return rejectToken(request);
      }
      // Access tokens stay valid until they expire, so requiring the user's
      // consent here is what cuts off an app as soon as it's disconnected.
      const [grant] = await db
        .select({ user: users })
        .from(oauthConsents)
        .innerJoin(users, eq(users.id, oauthConsents.userId))
        .where(
          and(eq(oauthConsents.userId, sub), eq(oauthConsents.clientId, azp)),
        )
        .limit(1);
      if (!grant || grant.user.blocked) {
        return rejectToken(request);
      }
      const client = createClient({
        user: grant.user,
        // The key id doesn't match any API key.
        auth: { type: "apiKey", keyId: "mcp", scopes: MCP_SCOPES },
        db,
        req: { ip: getClientIp(request.headers) },
      });
      const server = () =>
        createMcpServer(client, (tool, callTool) =>
          withEventLog(
            "mcp.tool_call",
            async () => {
              const result = await callTool();
              // Tools return their errors instead of throwing them.
              if (!isInputRequiredResult(result) && result.isError) {
                recordEventLogFailure(getErrorText(result));
              }
              return result;
            },
            {
              "user.id": grant.user.id,
              "mcp.tool": tool,
              // The OAuth client that the access token was issued to.
              "mcp.client_id": azp,
            },
          ),
        );
      return withEventLogSource("mcp", () =>
        createMcpHandler(server).fetch(request),
      );
    },
    { resource: MCP_RESOURCE },
  )(request);
}

export { handler as DELETE, handler as GET, handler as POST };
