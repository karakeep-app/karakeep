import { createOAuthContext } from "@/server/api/client";
import { auth, MCP_RESOURCE } from "@/server/auth";
import { getClientIp } from "@/server/clientIp";
import { requireMcpAuth } from "@better-auth/mcp";
import { createResourceServerChallenge } from "@better-auth/oauth-provider";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { APIError } from "better-auth/api";
import { Hono } from "hono";

import allApp from "@karakeep/api";
import { createMcpServer } from "@karakeep/mcp/src/server";
import { createKarakeepClient } from "@karakeep/sdk";
import serverConfig from "@karakeep/shared/config";
import { Context } from "@karakeep/trpc";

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
    async (_, claims) => {
      const ctx = await createOAuthContext(
        claims,
        getClientIp(request.headers),
      );
      if (!ctx) {
        return rejectToken(request);
      }
      const client = createClient(ctx);
      return createMcpHandler(() => createMcpServer(client)).fetch(request);
    },
    { resource: MCP_RESOURCE },
  )(request);
}

export { handler as DELETE, handler as GET, handler as POST };
