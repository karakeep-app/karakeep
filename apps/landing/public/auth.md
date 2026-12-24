# Karakeep auth.md

How AI agents and other automated clients get access to a Karakeep account.

## Who this is for

Agents acting on behalf of a person who has a Karakeep account, on Karakeep Cloud (`https://cloud.karakeep.com`) or on a self-hosted server.

Agents can't create accounts or get credentials on their own. A person has to sign in and approve the access, or create an API key. If the user doesn't have an account yet, send them to <https://cloud.karakeep.com/signup>.

## Supported methods

| Method | Use it for | What the user does |
| --- | --- | --- |
| OAuth 2.1 | The remote MCP server and the REST API | Signs in and approves the client |
| API key | The REST API, CLI, SDK, and local MCP server | Creates a key and gives it to the agent |

If your client supports OAuth, prefer it: the user never has to handle a secret.

## OAuth for the MCP server and the REST API

| | MCP server | REST API |
| --- | --- | --- |
| **Resource** | `https://cloud.karakeep.com/mcp` | `https://cloud.karakeep.com/api` |
| **Protected resource metadata** | <https://cloud.karakeep.com/.well-known/oauth-protected-resource/mcp> | <https://cloud.karakeep.com/.well-known/oauth-protected-resource/api> |

The authorization server metadata is the same for both: <https://cloud.karakeep.com/.well-known/oauth-authorization-server/api/auth>

MCP clients do the following on their own once the user adds the URL of the MCP server. Clients of the REST API do the same with its resource:

1. Read the metadata above to find the endpoints.
2. Identify the client, either with a client ID metadata document or by registering at the `registration_endpoint` (RFC 7591). Registering a client doesn't give it access to any account.
3. Send the user to the `authorization_endpoint`, using the authorization code flow with PKCE (`S256`) and the resource above as the `resource` parameter. The user signs in and approves the client.
4. Exchange the code at the `token_endpoint`. Request the `offline_access` scope to also get a refresh token.
5. Send the access token with every request to `https://cloud.karakeep.com/mcp` or `https://cloud.karakeep.com/api/v1`:

```http
Authorization: Bearer <access token>
```

Access tokens only work for the resource they were requested for, so a token for the MCP server doesn't work for the REST API. They give access to bookmarks, lists, tags, highlights, and assets, but not to account settings or API keys. The user can disconnect the client at <https://cloud.karakeep.com/settings/connected-apps>.

## API keys for the REST API

1. Ask the user to create a key at <https://cloud.karakeep.com/settings/api-keys>. Ask for only the scopes you need, for example read access to bookmarks. The key is shown once.
2. Send it with every request to `https://cloud.karakeep.com/api/v1`:

```http
Authorization: Bearer <API key>
```

The user can delete the key on the same page at any time, which revokes the access. Treat keys as secrets: don't log them, and don't put them in URLs or bookmarks.

## Self-hosted servers

Replace `https://cloud.karakeep.com` with the address of the user's server. API keys work on every server. OAuth and the remote MCP server are off by default, and their metadata URLs return a 404 when they're off or not supported. Use an API key in that case.

## More

- [API documentation](https://docs.karakeep.com/api/karakeep-api)
- [OpenAPI spec (JSON)](https://raw.githubusercontent.com/karakeep-app/karakeep/refs/heads/main/packages/open-api/karakeep-openapi-spec.json)
- [MCP documentation](https://docs.karakeep.com/integrations/mcp)
- [API catalog](https://karakeep.com/.well-known/api-catalog)
