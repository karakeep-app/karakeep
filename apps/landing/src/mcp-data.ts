import {
  CLAUDE_DIRECTORY_LINK,
  CLOUD_SIGNUP_LINK,
  DOCS_LINK,
} from "./constants";

// Shared by /mcp/ and /mcp.md. Setup steps and tools mirror
// docs/docs/05-integrations/03-mcp.md and apps/mcp, so keep them in sync.

export const MCP_DOCS_LINK = `${DOCS_LINK}/integrations/mcp`;
export const CLOUD_MCP_URL = "https://cloud.karakeep.com/mcp";
export const SELF_HOSTED_MCP_URL = "https://<YOUR_SERVER_ADDR>/mcp";

export const MCP_TITLE = "Bookmark MCP Server for Claude, Cursor & Codex";
export const MCP_META_DESCRIPTION =
  "Connect your bookmarks to Claude, Cursor, Codex, and other AI assistants. Karakeep is a bookmark manager with an official MCP server, hosted or self-hosted.";
export const MCP_HEADLINE = {
  start: "Give your AI assistant access to",
  highlight: "everything you save",
};
export const MCP_INTRO =
  "Karakeep is an open source bookmark manager with an official MCP server. Connect Claude, Cursor, Codex, or any MCP client to search, read, and organize your saved articles, notes, PDFs, and images.";

export interface McpCapability {
  id: "search" | "read" | "save" | "organize";
  title: string;
  description: string;
  prompts: string[];
}

export const MCP_CAPABILITIES: McpCapability[] = [
  {
    id: "search",
    title: "Search your library",
    description:
      "Find links, notes, PDFs, and images by keyword or by meaning, and filter by tag, list, site, or date.",
    prompts: [
      "Find the articles I saved about SQLite performance this year.",
      "What was that post about teams that ship slowly on purpose?",
    ],
  },
  {
    id: "read",
    title: "Read what you saved",
    description:
      "Your assistant reads the saved text of a page as clean Markdown, not just its title and link.",
    prompts: [
      "Summarize the last three articles in my Reading list.",
      "Compare what my saved posts tagged #postgres say about indexing.",
    ],
  },
  {
    id: "save",
    title: "Save links and notes",
    description:
      "Add bookmarks from the conversation, and highlight the passages worth keeping.",
    prompts: [
      "Save this link to Karakeep and tag it #recipes.",
      "Save the plan we just wrote as a note.",
    ],
  },
  {
    id: "organize",
    title: "Tidy up lists and tags",
    description:
      "Create lists and smart lists, file bookmarks, and rename or merge tags.",
    prompts: [
      "Merge my js and javascript tags.",
      "Make a smart list of favourites tagged #work.",
    ],
  },
];

export interface McpClient {
  name: string;
  /** Shown before the code. */
  description: string;
  code?: { language: "bash" | "json"; lines: string[] };
  /** Shown after the code. */
  note?: string;
  link?: { label: string; href: string };
}

export const MCP_CLIENTS: McpClient[] = [
  {
    name: "Claude & Claude Desktop",
    description:
      "On Karakeep Cloud, open Karakeep in Claude's directory, click Connect, then sign in and approve the access.",
    link: { label: "Connect in Claude", href: CLAUDE_DIRECTORY_LINK },
    note: `Self-hosting? In Claude, go to Connectors > Add > Add custom connector and enter ${SELF_HOSTED_MCP_URL}. Your server must be reachable from the internet on port 443.`,
  },
  {
    name: "Cursor",
    description:
      "Add this to ~/.cursor/mcp.json, then sign in when Cursor asks you to.",
    code: {
      language: "json",
      lines: [
        "{",
        '  "mcpServers": {',
        '    "karakeep": {',
        `      "url": "${CLOUD_MCP_URL}"`,
        "    }",
        "  }",
        "}",
      ],
    },
  },
  {
    name: "Claude Code",
    description: "Add the server from your terminal.",
    code: {
      language: "bash",
      lines: [`claude mcp add --transport http karakeep ${CLOUD_MCP_URL}`],
    },
    note: "Then run /mcp in Claude Code and pick karakeep to sign in.",
  },
  {
    name: "Codex",
    description: "Add the server, then sign in.",
    code: {
      language: "bash",
      lines: [
        `codex mcp add karakeep --url ${CLOUD_MCP_URL}`,
        "codex mcp login karakeep",
      ],
    },
  },
  {
    name: "Other MCP clients",
    description: `Add ${CLOUD_MCP_URL} as a remote server and sign in. Your client needs to support remote servers with OAuth.`,
    note: "In the official MCP Registry, Karakeep is com.karakeep/karakeep.",
  },
  {
    name: "Run it locally",
    description:
      "For clients that only support local (stdio) servers, run @karakeep/mcp with npm or Docker and an API key. It works with Karakeep Cloud and self-hosted servers.",
    link: {
      label: "Local setup guide",
      href: `${MCP_DOCS_LINK}#local-mcp-server`,
    },
  },
];

export const MCP_SELF_HOSTED = {
  title: "Using your own server?",
  text: `Set MCP_SERVER_ENABLED=true and make sure NEXTAUTH_URL is your public HTTPS address. Then use ${SELF_HOSTED_MCP_URL} in the steps above. The remote server needs a Karakeep version newer than v0.36.0. Searching by meaning needs an embedding model. The local server works with an API key.`,
  link: {
    label: "Self-hosting guide",
    href: `${MCP_DOCS_LINK}#enable-it-on-a-self-hosted-server`,
  },
};

export interface McpControl {
  id: "signIn" | "scopes" | "revoke" | "selfHost";
  title: string;
  description: string;
}

export const MCP_CONTROLS: McpControl[] = [
  {
    id: "signIn",
    title: "Sign in, no keys to copy",
    description:
      "The remote server uses OAuth 2.1. You sign in to Karakeep and approve each app.",
  },
  {
    id: "scopes",
    title: "Limited access",
    description:
      "Apps can use your bookmarks, lists, tags, highlights, and assets. Never your account settings or API keys.",
  },
  {
    id: "revoke",
    title: "Disconnect any time",
    description:
      "See every connected app and remove its access in Settings > Connected apps.",
  },
  {
    id: "selfHost",
    title: "Your server, if you prefer",
    description:
      "Karakeep is open source. Self-host it and serve MCP from your own address.",
  },
];

export const MCP_ALTERNATIVES = [
  {
    title: "Command line",
    description:
      "Use @karakeep/cli to manage bookmarks from scripts and the terminal.",
    href: `${DOCS_LINK}/integrations/command-line`,
  },
  {
    title: "Agentic skills",
    description:
      "Run npx skills add karakeep-app/karakeep, or get the skill from ClawHub.",
    href: `${DOCS_LINK}/integrations/agentic-skills`,
  },
  {
    title: "REST API & SDK",
    description:
      "Build your own integration with the API or the TypeScript SDK.",
    href: `${DOCS_LINK}/api/karakeep-api`,
  },
];

export const MCP_FAQS = [
  {
    question: "What is the Karakeep MCP server?",
    answer:
      "It connects AI assistants to your Karakeep library through the Model Context Protocol (MCP), an open standard. Your assistant can then search, read, save, and organize your bookmarks when you ask it to.",
  },
  {
    question: "Which AI assistants does it work with?",
    answer:
      "Claude, Claude Desktop, Claude Code, Cursor, and Codex all have setup steps on this page. Other MCP clients work too, if they support remote servers with OAuth or local (stdio) servers.",
  },
  {
    question: "Does it work with a self-hosted Karakeep?",
    answer:
      "Yes. Turn on the remote server with MCP_SERVER_ENABLED=true on versions newer than v0.36.0, or run @karakeep/mcp locally with an API key. The one-click connector in Claude's directory only works with Karakeep Cloud, so add your server as a custom connector instead.",
  },
  {
    question: "What's the difference between the remote and local servers?",
    answer:
      "The remote server is a URL you add to your client and sign in to, with nothing to install. The local server, @karakeep/mcp, runs on your machine with npm or Docker and uses an API key. Both offer the same kinds of tools.",
  },
  {
    question: "What can an AI assistant see and change?",
    answer:
      "A connected app can read, add, edit, and delete your bookmarks, lists, tags, and highlights, and open your saved files. It can't change your account settings or API keys. What it reads is sent to your AI assistant, so that provider's privacy policy applies.",
  },
  {
    question: "How much does it cost?",
    answer:
      "The MCP server is included in every plan. Karakeep Cloud has a free plan with 10 bookmarks, and Pro is $4 a month for 50,000 bookmarks. Self-hosting is free. Your AI assistant may need its own subscription.",
  },
];

export function renderMcpMarkdown() {
  const lines = [
    "# Karakeep MCP server",
    "",
    `> ${MCP_INTRO}`,
    "",
    `- Remote server (Karakeep Cloud): \`${CLOUD_MCP_URL}\``,
    `- Remote server (self-hosted): \`${SELF_HOSTED_MCP_URL}\``,
    "- Local server: `@karakeep/mcp` (npm or Docker)",
    `- [Create a Karakeep Cloud account](${CLOUD_SIGNUP_LINK})`,
    `- [Documentation and full tool list](${MCP_DOCS_LINK})`,
    "",
    "## What your AI assistant can do",
  ];

  for (const { title, description, prompts } of MCP_CAPABILITIES) {
    lines.push(
      "",
      `### ${title}`,
      "",
      description,
      "",
      "Example prompts:",
      "",
      ...prompts.map((prompt) => `- "${prompt}"`),
    );
  }

  lines.push("", "## Setup");
  for (const { name, description, code, note, link } of MCP_CLIENTS) {
    lines.push("", `### ${name}`, "", description);
    if (code) lines.push("", `\`\`\`${code.language}`, ...code.lines, "```");
    if (link) lines.push("", `[${link.label}](${link.href})`);
    if (note) lines.push("", note);
  }
  lines.push(
    "",
    `### ${MCP_SELF_HOSTED.title}`,
    "",
    MCP_SELF_HOSTED.text,
    "",
    `[${MCP_SELF_HOSTED.link.label}](${MCP_SELF_HOSTED.link.href})`,
    "",
    "## Security and control",
    "",
    ...MCP_CONTROLS.map((item) => `- **${item.title}:** ${item.description}`),
    "",
    "## Beyond MCP",
    "",
    ...MCP_ALTERNATIVES.map(
      (item) => `- [${item.title}](${item.href}): ${item.description}`,
    ),
    "",
    "## Frequently asked questions",
  );
  for (const faq of MCP_FAQS) {
    lines.push("", `### ${faq.question}`, "", faq.answer);
  }

  // Keep placeholders such as <YOUR_SERVER_ADDR> from being read as HTML.
  return `${lines
    .join("\n")
    .replace(/(?<!`)https:\/\/<YOUR_SERVER_ADDR>\/mcp/g, "`$&`")}\n`;
}
