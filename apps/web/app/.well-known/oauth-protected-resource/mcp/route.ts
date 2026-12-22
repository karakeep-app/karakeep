import { auth } from "@/server/auth";

// Tells MCP clients which authorization server to get access tokens for /mcp
// from (RFC 9728). Served by better-auth's mcp plugin, so it's a 404 unless
// the MCP server is enabled.
export function GET(request: Request) {
  return auth.handler(request);
}
