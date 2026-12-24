import serverConfig from "@karakeep/shared/config";

const API_DOCUMENTATION_URL = "https://docs.karakeep.com/api/karakeep-api";

function oauthDetails(url: string, path: string) {
  return `- **Resource:** ${url}${path}
- **Protected resource metadata:** ${url}/.well-known/oauth-protected-resource${path}
- **Authorization server metadata:** ${url}/.well-known/oauth-authorization-server/api/auth

Use the OAuth authorization code flow with PKCE (\`S256\`), and send the resource above as the \`resource\` parameter. Identify the client with a client ID metadata document, or register it at the \`registration_endpoint\`. The user then signs in and approves the client. Request the \`offline_access\` scope to also get a refresh token.`;
}

function mcpSection(url: string) {
  return `
## MCP server

If your client supports remote MCP servers, prefer this over an API key: the user never has to handle a secret.

${oauthDetails(url, "/mcp")}

Send the access token as \`Authorization: Bearer <access token>\`. It only works for the MCP server, not for the REST API. The user can disconnect the client at ${url}/settings/connected-apps.
`;
}

function apiOAuthSection(url: string) {
  return `
### OAuth instead of an API key

${oauthDetails(url, "/api")}

Send the access token as \`Authorization: Bearer <access token>\`. It only works for the REST API, and gives access to bookmarks, lists, tags, highlights and assets. The user can disconnect the client at ${url}/settings/connected-apps.
`;
}

// Tells agents how to get access to an account on this server
// (https://workos.com/auth-md). Agents can't register on their own, so there's
// no `agent_auth` in the authorization server metadata.
export function GET() {
  const url = serverConfig.publicUrl;
  const { disableSignups, disablePasswordAuth } = serverConfig.auth;
  // The sign-up page is only available with password auth.
  const signup =
    disableSignups || disablePasswordAuth
      ? ""
      : ` If the user doesn't have an account yet, send them to ${url}/signup.`;

  const body = `# Karakeep auth.md

How AI agents and other automated clients get access to an account on this Karakeep server, on behalf of the person who owns it.

Agents can't create accounts or get credentials on their own. A person has to approve the access.${signup}
${serverConfig.auth.mcp.enabled ? mcpSection(url) : ""}
## REST API

1. Ask the user to create an API key at ${url}/settings/api-keys, with only the scopes you need. The key is shown once.
2. Send it as \`Authorization: Bearer <API key>\` with every request to ${url}/api/v1.

The user can delete the key on the same page to revoke the access. Treat keys as secrets: don't log them, and don't put them in URLs or bookmarks.
${serverConfig.auth.oauthServer.enabled ? apiOAuthSection(url) : ""}
### More

- API documentation: ${API_DOCUMENTATION_URL}
- API catalog: ${url}/.well-known/api-catalog
`;

  return new Response(body, {
    headers: {
      "Cache-Control": "public, max-age=3600",
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}
