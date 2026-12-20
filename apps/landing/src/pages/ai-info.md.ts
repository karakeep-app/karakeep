import type { APIRoute } from "astro";

import { renderAiInfoMarkdown } from "../ai-info";

export const GET = (() => {
  return new Response(renderAiInfoMarkdown(), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}) satisfies APIRoute;
