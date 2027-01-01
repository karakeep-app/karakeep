import serverConfig from "@karakeep/shared/config";

// Lets clients that only know the server's address find its MCP server.
// https://github.com/Agent-Card/ai-catalog
export function GET() {
  if (!serverConfig.auth.mcp.enabled) {
    return new Response(null, { status: 404 });
  }

  const { publicUrl } = serverConfig;
  const catalog = {
    specVersion: "0.9",
    entries: [
      {
        identifier: `urn:air:${new URL(publicUrl).hostname}:karakeep:mcp`,
        type: "application/mcp-server-card+json",
        url: `${publicUrl}/mcp/server-card`,
      },
    ],
  };

  return new Response(JSON.stringify(catalog), {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
      "Content-Type": "application/ai-catalog+json",
    },
  });
}
