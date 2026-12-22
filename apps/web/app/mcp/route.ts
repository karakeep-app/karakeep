import { auth, MCP_RESOURCE } from "@/server/auth";
import { getClientIp } from "@/server/clientIp";
import { requireMcpAuth } from "@better-auth/mcp";
import {
  createMcpHandler,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { Hono } from "hono";

import type { ZApiKeyScope } from "@karakeep/shared/types/apiKeys";
import allApp from "@karakeep/api";
import { db } from "@karakeep/db";
import { createMcpServer } from "@karakeep/mcp/src/server";
import { createKarakeepClient } from "@karakeep/sdk";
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

async function handler(request: Request) {
  if (!serverConfig.auth.mcp.enabled) {
    return new Response(null, { status: 404 });
  }
  // Required by the MCP spec against DNS rebinding. Only browsers send an
  // Origin, other clients aren't affected.
  const invalidOrigin = originValidationResponse(request, [
    new URL(MCP_RESOURCE).hostname,
  ]);
  if (invalidOrigin) {
    return invalidOrigin;
  }

  return requireMcpAuth(
    // The options of the verification table only set its model name, which
    // TypeScript considers unrelated to the (optional) options this reads.
    auth as Parameters<typeof requireMcpAuth>[0],
    async (_, { sub }) => {
      const user = sub
        ? await db.query.users.findFirst({
            where: (u, { eq }) => eq(u.id, sub),
          })
        : undefined;
      if (!user) {
        return new Response(null, { status: 401 });
      }
      const client = createClient({
        user,
        // The key id doesn't match any API key.
        auth: { type: "apiKey", keyId: "mcp", scopes: MCP_SCOPES },
        db,
        req: { ip: getClientIp(request.headers) },
      });
      return createMcpHandler(() => createMcpServer(client)).fetch(request);
    },
    { resource: MCP_RESOURCE },
  )(request);
}

export { handler as DELETE, handler as GET, handler as POST };
