import { auth } from "@/server/auth";
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";

import serverConfig from "@karakeep/shared/config";

// MCP clients discover the authorization server here. Its issuer is
// `/api/auth`, so they request `/.well-known/oauth-authorization-server/api/auth`
// (RFC 8414), which doesn't reach the auth route handler.
const getMetadata = oauthProviderAuthServerMetadata(auth, {
  headers: { "Access-Control-Allow-Origin": "*" },
});

export function GET(request: Request) {
  if (!serverConfig.auth.oauthServer.enabled) {
    return new Response(null, { status: 404 });
  }
  return getMetadata(request);
}
