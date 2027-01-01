import { MCP_RESOURCE } from "@/server/auth";

import mcpPackage from "@karakeep/mcp/package.json";
import serverConfig from "@karakeep/shared/config";

// Describes the MCP server to clients before they connect to it (SEP-2127).
// They find it through /.well-known/ai-catalog.json. It leaves out the tools on
// purpose, clients list those once they're connected. The CORS headers that the
// SEP requires are in next.config.mjs, so that they cover preflight requests.
export function GET() {
  if (!serverConfig.auth.mcp.enabled) {
    return new Response(null, { status: 404 });
  }

  const card = {
    $schema:
      "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: "com.karakeep/karakeep",
    // The version that the MCP server reports to connected clients.
    version: mcpPackage.version,
    title: "Karakeep",
    description: "Search, read, save and organize bookmarks in Karakeep.",
    websiteUrl: "https://karakeep.com",
    repository: {
      url: "https://github.com/karakeep-app/karakeep",
      source: "github",
      subfolder: "apps/mcp",
    },
    icons: [
      {
        src: `${serverConfig.publicUrl}/icons/logo-512.png`,
        mimeType: "image/png",
        sizes: ["512x512"],
      },
    ],
    remotes: [{ type: "streamable-http", url: MCP_RESOURCE }],
  };

  return new Response(JSON.stringify(card), {
    headers: {
      "Cache-Control": "public, max-age=3600",
      "Content-Type": "application/mcp-server-card+json",
    },
  });
}
