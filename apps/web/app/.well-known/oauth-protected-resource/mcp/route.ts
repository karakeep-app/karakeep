import { auth } from "@/server/auth";

import serverConfig from "@karakeep/shared/config";

// Tells MCP clients which authorization server to get access tokens for /mcp
// from (RFC 9728). Served by better-auth's mcp plugin.
export function GET(request: Request) {
  if (!serverConfig.auth.mcp.enabled) {
    return new Response(null, { status: 404 });
  }
  return auth.handler(request);
}
