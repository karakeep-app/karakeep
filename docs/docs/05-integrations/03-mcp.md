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

The MCP server can also run as a standalone HTTP server. Instead of configuring an API key, users add its URL to their MCP client (e.g. Claude, Cursor, Codex) and sign in with their Karakeep account to authorize it.

1. Run the MCP server with:
   - `KARAKEEP_MCP_SERVER_URL`: the public URL of the MCP endpoint, e.g. `https://mcp.example.com/mcp`. Setting it serves MCP over HTTP instead of stdio.
   - `KARAKEEP_API_ADDR`: the address the MCP server reaches Karakeep at.
   - `KARAKEEP_PUBLIC_URL` (optional): the address users reach Karakeep at, if it's different from `KARAKEEP_API_ADDR` (e.g. when the MCP server talks to Karakeep over an internal network). It must match Karakeep's `NEXTAUTH_URL`.
   - `PORT` (optional, defaults to `3001`): the port to listen on.

   ```bash
   docker run -p 3001:3001 \
     -e KARAKEEP_MCP_SERVER_URL=https://mcp.example.com/mcp \
     -e KARAKEEP_API_ADDR=https://karakeep.example.com \
     ghcr.io/karakeep-app/karakeep-mcp:latest
   ```

2. Set `MCP_SERVER_URL` on the Karakeep server to the same URL as `KARAKEEP_MCP_SERVER_URL`. This turns Karakeep into the OAuth authorization server of the MCP server.

3. Add `https://mcp.example.com/mcp` as a remote MCP server in your MCP client. It will send you to Karakeep to sign in and approve its access.

MCP clients only get access to bookmarks, lists, tags, highlights and assets, and can't manage your account or API keys.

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
