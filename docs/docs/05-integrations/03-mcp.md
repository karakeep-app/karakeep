---
description: Connect Claude, Cursor, Codex, and other AI assistants to Karakeep with the official MCP server. Sign in to the remote server or run it locally.
---

# Model Context Protocol Server (MCP)

Karakeep comes with a Model Context Protocol server that can allow LLMs (like claude and codex) to interact with your karakeep data.

There are two ways to connect:

- **[Remote MCP server](#remote-mcp-server) (recommended)**: add a URL to your MCP client and sign in with your Karakeep account. There's nothing to install and no API key to copy.
- **[Local MCP server](#local-mcp-server)**: run `@karakeep/mcp` on your machine with npm or Docker, using an API key.

## Remote MCP Server

Add the URL of your server to your MCP client. It will send you to Karakeep to sign in and approve its access.

| Server         | URL                              |
| -------------- | -------------------------------- |
| Karakeep Cloud | `https://cloud.karakeep.com/mcp` |
| Self-hosted    | `https://<YOUR_SERVER_ADDR>/mcp` |

On Karakeep Cloud, it works out of the box. On a self-hosted server, it has to be [enabled first](#enable-it-on-a-self-hosted-server).

MCP clients only get access to bookmarks, lists, tags, highlights and assets, and can't manage your account or API keys. You can disconnect them at any time under Settings > Connected apps.

The examples below use Karakeep Cloud. If you're self-hosting, replace the URL with your own.

### Claude

On Karakeep Cloud, use the Karakeep connector from Claude's directory:

1. Open [Karakeep in Claude's directory](https://claude.ai/plugins/id/plugin_017rxRut82e2eEGvANx6Cqbk?via=directory).
2. Click Connect, then sign in to Karakeep and approve the access.

The directory connector only works with Karakeep Cloud. If you're self-hosting, add a custom connector instead:

1. Open [Connectors](https://claude.ai/customize/connectors) in Claude, then click Add > Add custom connector.
2. Enter `https://<YOUR_SERVER_ADDR>/mcp` as the URL and follow the steps, keeping OAuth as the sign-in method.
3. Click Connect, then sign in to Karakeep and approve the access.

Claude connects from Anthropic's servers, so a self-hosted server must be reachable from the internet on port 443.

Both kinds of connector also work in Claude Desktop.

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

### Enable it on a self-hosted server

1. Set `MCP_SERVER_ENABLED=true` on the Karakeep server.
2. Make sure that `NEXTAUTH_URL` is the address users reach Karakeep at, and that it uses HTTPS (except on localhost).

## Local MCP Server

Get an API key from your Karakeep settings page first. If you're self-hosting, set `KARAKEEP_API_ADDR` to the address of your server.

### Usage with Claude Desktop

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
        "--rm",
        "-i",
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

### Usage with Codex Desktop

1. Get an API Key from your Karakeep settings page.
2. Go to Codex Settings > Integrations > Plugins > Add > Add MCP Server.
3. Use the following configuration, replacing the placeholder with your API key.

![codex](/img/mcp/codex.png)

## Supported Tools

**Bookmarks**
- Searching bookmarks (`search-bookmarks`)
- Reading a bookmark (`get-bookmark`, `get-bookmark-content`)
- Listing the lists that contain a bookmark (`get-bookmark-lists`)
- Creating text and URL bookmarks (`create-bookmark`)
- Updating a bookmark (`update-bookmark`)
- Deleting a bookmark (`delete-bookmark`)

**Lists**
- Listing all lists (`get-lists`)
- Retrieving a single list (`get-list`)
- Creating a manual or smart list (`create-list`)
- Updating a list (`update-list`) — name, icon, description, parentId, query, public; field constraints (length caps, smart-query validation) are inherited from the shared schema
- Deleting a list (`delete-list`) — child lists are NOT deleted with the parent; they become root-level lists
- Listing the bookmarks in manual and smart lists (`get-list-bookmarks`)
- Adding and removing bookmarks from lists (`add-bookmark-to-list`, `remove-bookmark-from-list`)

**Tags**
- Listing tags with filters / pagination (`get-tags`)
- Retrieving a single tag with usage counts (`get-tag`)
- Renaming a tag (`update-tag`)
- Merging tags into another tag (`merge-tags`)
- Deleting a tag (`delete-tag`) — bookmarks that had the tag are not deleted
- Listing the bookmarks attached to a tag (`get-tag-bookmarks`)
- Attaching and detaching tags on bookmarks (`attach-tag-to-bookmark`, `detach-tag-from-bookmark`)

**Highlights**
- Listing highlights across all bookmarks, or for a single one (`list-highlights`, `get-bookmark-highlights`)
- Retrieving a single highlight (`get-highlight`)
- Creating, updating and deleting highlights (`create-highlight`, `update-highlight`, `delete-highlight`)

**Assets**
- Getting a temporary download URL for an asset (`get-asset`)

**Feedback**
- Reporting a problem or sending feedback to the server administrator (`submit-feedback`) — requires problem reports to be enabled on the server

## Demo

### Search
![mcp-1](/img/mcp-1.gif)

### Adding Text Bookmarks
![mcp-2](/img/mcp-2.gif)

### Adding URL Bookmarks
![mcp-2](/img/mcp-3.gif)
