import type { APIRoute } from "astro";

import skill from "../../../../../../../skills/SKILL.md?raw";

export const GET = (() => {
  return new Response(skill, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
}) satisfies APIRoute;
