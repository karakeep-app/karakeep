import type { McpServerFactory } from "@modelcontextprotocol/server";
import { createMcpProtectedRequestHandler } from "@better-auth/mcp";
import { serve } from "@hono/node-server";
import {
  createMcpHandler,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { Hono } from "hono";

import { apiAddr, runWithAccessToken } from "./shared";

const PROTECTED_RESOURCE_METADATA_PATH =
  "/.well-known/oauth-protected-resource";

// Serves MCP over HTTP. Instead of using an API key, users sign in with their
// Karakeep account: Karakeep is the OAuth authorization server, and the access
// tokens it issues for this server are forwarded to Karakeep's API.
export function createHttpApp(createServer: McpServerFactory) {
  // The public URL of the MCP endpoint. It has to match Karakeep's
  // MCP_SERVER_URL, which access tokens are bound to.
  const resource = process.env.KARAKEEP_MCP_SERVER_URL ?? "";
  // The address users reach Karakeep at, if KARAKEEP_API_ADDR is an internal
  // one (e.g. in docker compose). Like Karakeep does with its own URL, trailing
  // slashes are dropped: the issuer has to match exactly.
  const publicAddr =
    process.env.KARAKEEP_PUBLIC_URL?.replace(/\/+$/, "") ?? apiAddr;
  if (!apiAddr) {
    throw new Error("KARAKEEP_API_ADDR is required");
  }

  const issuer = `${publicAddr}/api/auth`;
  const { hostname, pathname } = new URL(resource);
  const resourcePath = pathname.replace(/\/$/, "");

  const mcpHandler = createMcpHandler(createServer);
  const handleMcpRequest = createMcpProtectedRequestHandler(
    {
      issuer,
      audience: resource,
      jwksUrl: `${apiAddr}/api/auth/jwks`,
      // Only access tokens: ID tokens are signed with the same keys.
      jwtVerifyOptions: { typ: "at+jwt", requiredClaims: ["azp"] },
    },
    (request) => {
      const token = (request.headers.get("authorization") ?? "").replace(
        /^Bearer\s+/i,
        "",
      );
      return runWithAccessToken(token, () => mcpHandler.fetch(request));
    },
  );

  const app = new Hono();
  // RFC 9728 metadata pointing MCP clients to Karakeep to get a token.
  app.on(
    "GET",
    [
      PROTECTED_RESOURCE_METADATA_PATH,
      `${PROTECTED_RESOURCE_METADATA_PATH}${resourcePath}`,
    ],
    (c) => {
      c.header("Access-Control-Allow-Origin", "*");
      return c.json({
        resource,
        resource_name: "Karakeep",
        authorization_servers: [issuer],
        bearer_methods_supported: ["header"],
      });
    },
  );
  app.all(
    resourcePath || "/",
    (c) =>
      // Required by the MCP spec against DNS rebinding. Only browsers send an
      // Origin, other clients aren't affected.
      originValidationResponse(c.req.raw, [hostname]) ??
      handleMcpRequest(c.req.raw),
  );
  return app;
}

export function serveHttp(createServer: McpServerFactory) {
  const app = createHttpApp(createServer);
  const port = Number(process.env.PORT ?? 3001);
  serve({ fetch: app.fetch, port }, () => {
    console.error(`Karakeep MCP server listening on port ${port}`);
  });
}
