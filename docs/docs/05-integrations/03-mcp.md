# Model Context Protocol Server (MCP)

Karakeep comes with a Model Context Protocol server that can allow LLMs (like claude and codex) to interact with your karakeep data.

## Supported Tools

**Bookmarks**
- Searching bookmarks (`search-bookmarks`)
- Reading a bookmark (`get-bookmark`, `get-bookmark-content`)
- Creating text and URL bookmarks (`create-bookmark`)
- Updating a bookmark (`update-bookmark`)
- Deleting a bookmark (`delete-bookmark`)

**Lists**
- Listing all lists (`get-lists`)
- Retrieving a single list (`get-list`)
- Creating a list (`create-list`)
- Updating a list (`update-list`) — name, icon, description, parentId, query, public; field constraints (length caps, smart-query validation) are inherited from the shared schema
- Deleting a list (`delete-list`) — child lists are NOT deleted with the parent; they keep their parentId pointing at the deleted list
- Adding and removing bookmarks from lists (`add-bookmark-to-list`, `remove-bookmark-from-list`)

**Tags**
- Listing tags with filters / pagination (`get-tags`)
- Retrieving a single tag with usage counts (`get-tag`)
- Renaming a tag (`update-tag`)
- Deleting a tag (`delete-tag`) — bookmarks that had the tag are not deleted
- Listing the bookmarks attached to a tag (`get-tag-bookmarks`)
- Attaching and detaching tags on bookmarks (`attach-tag-to-bookmark`, `detach-tag-from-bookmark`)

**Feedback**
- Reporting a problem or sending feedback to the server administrator (`submit-feedback`) — requires problem reports to be enabled on the server


## Usage with Claude Desktop

From NPM:

```json
{
  "mcpServers": {
    "karakeep": {
      "command": "npx",
      "args": [
        "@karakeep/mcp"
      ],
      "env": {
        "KARAKEEP_API_ADDR": "https://cloud.karakeep.com",
        "KARAKEEP_API_KEY": "<YOUR_TOKEN>"
      }
    }
  }
}
```

From Docker:

```json
{
  "mcpServers": {
    "karakeep": {
      "command": "docker",
      "args": [
        "run",
        "-e",
        "KARAKEEP_API_ADDR=https://cloud.karakeep.com",
        "-e",
        "KARAKEEP_API_KEY=<YOUR_TOKEN>",
        "ghcr.io/karakeep-app/karakeep-mcp:latest"
      ]
    }
  }
}
```

## Remote MCP Server

Karakeep can also serve MCP itself, at `/mcp`. Instead of running the MCP server and configuring an API key, users add its URL to their MCP client (e.g. Claude, Cursor, Codex) and sign in with their Karakeep account.

1. Set `MCP_SERVER_ENABLED=true` on the Karakeep server. `NEXTAUTH_URL` must be the address users reach Karakeep at, and must use HTTPS (except on localhost).
2. Add `https://<YOUR_SERVER_ADDR>/mcp` as a remote MCP server in your MCP client. It will send you to Karakeep to sign in and approve its access.

MCP clients only get access to bookmarks, lists, tags, highlights and assets, and can't manage your account or API keys. You can disconnect them at any time under Settings > Connected apps. The access tokens they get only work with `/mcp`, not with the API.

### Using OAuth with the API

Other OAuth clients can get access tokens for the API the same way, by requesting `resource=https://<YOUR_SERVER_ADDR>/api` instead of `/mcp`. They get the same access as MCP clients, and send the token as `Authorization: Bearer <token>` like an API key. These tokens don't work with `/mcp`.

This is available when the remote MCP server is enabled. To allow it without serving `/mcp`, set `OAUTH_SERVER_ENABLED=true` instead of `MCP_SERVER_ENABLED`.

Clients that support OAuth discovery (RFC 9728) find everything they need from the resource, `https://<YOUR_SERVER_ADDR>/api`. The API's `401` responses point to the same metadata, but strict clients may not accept it from there, as its resource isn't the exact URL they requested. For clients without discovery, the OAuth endpoints, including the one to register a client, are listed at `https://<YOUR_SERVER_ADDR>/.well-known/oauth-authorization-server/api/auth`.

# Usage with Codex Desktop

1. Get an API Key from your Karakeep settings page.
2. Go to Codex Settings > Integrations > Plugins > Add > Add MCP Server.
3. Use the following configuration, replacing the placeholder with your API key.

![codex](/img/mcp/codex.png)

### Demo

#### Search
![mcp-1](/img/mcp-1.gif)

#### Adding Text Bookmarks
![mcp-2](/img/mcp-2.gif)

#### Adding URL Bookmarks
![mcp-2](/img/mcp-3.gif)
