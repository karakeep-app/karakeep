import { createHash } from "node:crypto";
import type { APIRoute } from "astro";

import { frontmatter } from "../../../../../../skills/SKILL.md";
import skill from "../../../../../../skills/SKILL.md?raw";

// Agent Skills Discovery: https://github.com/cloudflare/agent-skills-discovery-rfc
export const GET = (() => {
  return Response.json({
    $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
    skills: [
      {
        name: frontmatter.name,
        type: "skill-md",
        description: frontmatter.description,
        url: "/.well-known/agent-skills/karakeep/SKILL.md",
        // Clients reject the skill if this doesn't match the file at `url`, so
        // both are built from the same source.
        digest: `sha256:${createHash("sha256").update(skill).digest("hex")}`,
      },
    ],
  });
}) satisfies APIRoute;
