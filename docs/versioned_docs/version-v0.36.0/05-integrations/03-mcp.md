# Model Context Protocol Server (MCP)

Karakeep comes with a Model Context Protocol server that can allow LLMs (like claude and codex) to interact with your karakeep data.

- **Karakeep Cloud**: [connect to the remote server](#connect-to-karakeep-cloud) and sign in with your Karakeep account. There's nothing to install and no API key to copy.
- **Self-hosted**: run `@karakeep/mcp` on your machine with an API key, as shown for [Claude Desktop](#usage-with-claude-desktop) and [Codex Desktop](#usage-with-codex-desktop). The remote server isn't available on self-hosted servers in this version.

## Connect to Karakeep Cloud

The remote server's URL is `https://cloud.karakeep.com/mcp`. You can disconnect a client at any time under Settings > Connected apps.

### Claude

1. Open [Karakeep in Claude's directory](https://claude.ai/plugins/id/plugin_017rxRut82e2eEGvANx6Cqbk?via=directory).
2. Click Connect, then sign in to Karakeep and approve the access.

The connector also works in Claude Desktop.

### Claude Code

```bash
claude mcp add --transport http karakeep https://cloud.karakeep.com/mcp
```

Then run `/mcp` in Claude Code and pick `karakeep` to sign in.

### Cursor

Add this to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in a project, then sign in when Cursor asks you to:

```json
{
  "mcpServers": {
    "karakeep": {
      "url": "https://cloud.karakeep.com/mcp"
    }
  }
}
```

### Codex

```bash
codex mcp add karakeep --url https://cloud.karakeep.com/mcp
codex mcp login karakeep
```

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

## Usage with Codex Desktop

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
