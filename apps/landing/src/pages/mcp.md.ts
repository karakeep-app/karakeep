import type { APIRoute } from "astro";

import { renderMcpMarkdown } from "../mcp-data";

export const GET = (() => {
  return new Response(renderMcpMarkdown(), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}) satisfies APIRoute;
