import { API_RESOURCE, auth } from "@/server/auth";

import serverConfig from "@karakeep/shared/config";

// Tells OAuth clients which authorization server to get access tokens for the
// API from (RFC 9728). better-auth's mcp plugin only serves the one of /mcp.
export async function GET() {
  if (!serverConfig.auth.oauthServer.enabled) {
    return new Response(null, { status: 404 });
  }
  const { baseURL } = await auth.$context;
  return Response.json(
    {
      resource: API_RESOURCE,
      authorization_servers: [baseURL],
      bearer_methods_supported: ["header"],
    },
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
}
