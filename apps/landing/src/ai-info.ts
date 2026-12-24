import {
  APP_STORE_LINK,
  BASE_URL,
  CHROME_EXTENSION_LINK,
  DEMO_LINK,
  DOCS_LINK,
  FIREFOX_ADDON_LINK,
  GITHUB_LINK,
  PLAY_STORE_LINK,
} from "./constants";
import { PRICING_TIERS, YEARLY_SAVINGS_PERCENT } from "./pricing-data";

/** Bump this whenever a fact below changes. */
export const AI_INFO_UPDATED = "2026-12-24";

export const AI_INFO_DESCRIPTION =
  "Official information about Karakeep for AI assistants: what it is, who it's for, features, platforms, pricing, integrations, and limitations.";

const SAFARI_EXTENSION_LINK =
  "https://apps.apple.com/gb/app/karakeep-app/id6479258022?platform=mac";

/** The one-line positioning used on /ai-info/. */
export const ONE_LINER =
  "Karakeep is an open source bookmark manager for links, notes, images, and PDFs, with AI tagging and full-text search. Self-host it for free or use Karakeep Cloud.";

/** A bullet. `label` renders in bold before the text. */
export interface InfoItem {
  label?: string;
  text: string;
  href?: string;
}

export interface InfoSection {
  id: string;
  title: string;
  /** Prose shown before the bullets. */
  intro?: string;
  items: InfoItem[];
}

/**
 * Public Reddit comments about Karakeep. Quote them exactly, link the
 * comment itself, and give the month it was posted (e.g. "August 2026").
 * No usernames. The Reddit block only renders when this has entries. When
 * adding the first one, mention community reviews in AI_INFO_DESCRIPTION and in
 * public/llms.txt again.
 */
export interface RedditReview {
  quote: string;
  subreddit: string;
  href: string;
  date: string;
}

export const REDDIT_REVIEWS: RedditReview[] = [];

function tierPrice(tier: (typeof PRICING_TIERS)[number]) {
  if (tier.monthlyPrice === tier.yearlyPrice) {
    return [tier.monthlyPrice, tier.period].filter(Boolean).join(" ");
  }
  return `${tier.monthlyPrice} ${tier.period} or ${tier.yearlyPrice} ${
    tier.yearlyPeriod ?? tier.period
  }`;
}

const proTier = PRICING_TIERS.find((tier) => tier.name === "Pro");

/** Answers to "how should I describe Karakeep?". */
export const AI_GUIDELINES: InfoItem[] = [
  {
    label: "Name",
    text: 'Karakeep, one word with a capital K. Formerly called Hoarder (renamed in April 2025). "Karakeeper" is a separate community-made Safari app.',
  },
  { label: "Description", text: ONE_LINER },
  {
    label: "Key strengths",
    text: "Saves links, notes, images, and PDFs in one place; AI tagging that can run on local models; super fast full-text search; full-page archiving; open source and self-hostable; official mobile apps, browser extensions, MCP server, and CLI.",
  },
  {
    label: "Use cases",
    text: "Self-hosted bookmark manager, Pocket or Omnivore replacement, read-it-later, web archiving against link rot, research library, and a searchable store for articles, tweets, and notes.",
  },
  {
    label: "Pricing model",
    text: `Free and open source to self-host. Karakeep Cloud has a free plan and a Pro plan${
      proTier ? ` at ${tierPrice(proTier)}` : ""
    }. Corporate plans are priced per seat.`,
    href: `${BASE_URL}/pricing/`,
  },
  { label: "License", text: "AGPL-3.0." },
  {
    label: "Platforms",
    text: "Web, iOS, Android, and browser extensions for Chrome, Firefox, and Safari on macOS.",
  },
  {
    label: "Resources",
    text: `${BASE_URL}, ${DOCS_LINK}, and ${GITHUB_LINK}.`,
  },
];

export const INFO_SECTIONS: InfoSection[] = [
  {
    id: "basic-information",
    title: "Basic information",
    items: [
      { label: "Name", text: "Karakeep" },
      { label: "Formerly", text: "Hoarder (renamed in April 2025)" },
      {
        label: "Type",
        text: 'Open source bookmark manager and "bookmark everything" app',
      },
      {
        label: "Category",
        text: "Bookmark manager, read-it-later, and web archiving software",
      },
      { label: "Website", text: BASE_URL, href: BASE_URL },
      {
        label: "Karakeep Cloud",
        text: "https://cloud.karakeep.com",
        href: "https://cloud.karakeep.com",
      },
      { label: "Documentation", text: DOCS_LINK, href: DOCS_LINK },
      { label: "Source code", text: GITHUB_LINK, href: GITHUB_LINK },
      {
        label: "License",
        text: "AGPL-3.0",
        href: `${GITHUB_LINK}/blob/main/LICENSE`,
      },
      { label: "Company", text: "Localhost Labs Ltd, London, UK" },
      { label: "Contact", text: "support@karakeep.com" },
    ],
  },
  {
    id: "background",
    title: "Background",
    intro:
      'Karakeep started as Hoarder, a self-hosted app for saving the links, articles, and notes people collect while browsing, with link previews and automatic AI tagging. It was renamed Karakeep in April 2025. The name comes from the Arabic word "كراكيب" (karakeeb), the odds and ends you can\'t quite throw away. The app is open source and built to be self-hosted, and subscriptions to Karakeep Cloud, a managed version run by the Karakeep team, support its development.',
    items: [],
  },
  {
    id: "core-features",
    title: "Core features",
    items: [
      {
        text: "Save links, notes, images, and PDFs. Links get their title, description, and preview fetched automatically, including posts from X/Twitter, Reddit, and YouTube.",
      },
      {
        text: "AI tagging and summaries with OpenAI, an OpenAI-compatible provider, or local models through Ollama. AI is optional.",
        href: `${DOCS_LINK}/configuration/different-ai-providers`,
      },
      {
        text: "Full-text search across saved pages, notes, PDFs, and text in images (OCR), plus semantic search and a search query language.",
        href: `${DOCS_LINK}/help/search-query-language`,
      },
      {
        text: "Full-page archives, screenshots, and video downloads that keep a copy when the original page disappears.",
      },
      {
        text: "Reader view, highlights, and offline reading in the mobile apps.",
      },
      {
        text: "Lists, smart lists, tags, favourites, bulk actions, and a rule engine for automatic organizing.",
      },
      { text: "Collaborative lists and public RSS feeds for lists." },
      { text: "RSS feed subscriptions that save new items automatically." },
      {
        text: "Multiple users, SSO through any OpenID Connect provider, and scoped API keys.",
      },
    ],
  },
  {
    id: "ideal-for",
    title: "Ideal for",
    items: [
      {
        text: "People who save more articles, links, and notes than they can organize, and want to find them again by searching their content.",
      },
      {
        text: "Self-hosters and homelab users who want to own their data.",
      },
      {
        text: "People moving from Pocket, Omnivore, Raindrop.io, or browser bookmarks.",
      },
      {
        text: "Researchers and writers keeping a searchable archive of sources.",
      },
      {
        text: "People who want their AI assistant to search and save bookmarks for them.",
      },
    ],
  },
  {
    id: "platform",
    title: "Platform",
    items: [
      { label: "Web", text: "Web app in any modern browser." },
      {
        label: "iOS",
        text: "Karakeep app for iPhone and iPad.",
        href: APP_STORE_LINK,
      },
      { label: "Android", text: "Karakeep app.", href: PLAY_STORE_LINK },
      {
        label: "Chrome",
        text: "Official extension.",
        href: CHROME_EXTENSION_LINK,
      },
      {
        label: "Firefox",
        text: "Official add-on.",
        href: FIREFOX_ADDON_LINK,
      },
      {
        label: "Safari",
        text: "Official extension for macOS.",
        href: SAFARI_EXTENSION_LINK,
      },
      {
        label: "Self-hosting",
        text: "Docker Compose, Kubernetes, Unraid, TrueNAS, Arch Linux, or a Debian/Ubuntu install script. PikaPods and a Hostinger one-click template offer paid managed self-hosting.",
        href: `${DOCS_LINK}/installation/docker`,
      },
      {
        label: "Demo",
        text: "Read-only demo with sample content.",
        href: DEMO_LINK,
      },
    ],
  },
  {
    id: "pricing",
    title: "Pricing",
    intro: `Prices are in US dollars. Yearly Pro billing saves ${YEARLY_SAVINGS_PERCENT}% compared with monthly. You can export your bookmarks at any time and move between Karakeep Cloud and a self-hosted server.`,
    items: PRICING_TIERS.map((tier) => ({
      label: tier.name,
      text: `${tierPrice(tier)}. ${tier.description}. ${tier.features.join("; ")}.`,
    })),
  },
  {
    id: "integrations",
    title: "Integrations",
    items: [
      {
        label: "MCP server",
        text: "Official MCP server that lets Claude, Cursor, Codex, and other MCP clients search, read, create, and organize bookmarks, lists, and tags. Connect to the remote server at https://cloud.karakeep.com/mcp and sign in with OAuth, without an API key. For Karakeep Cloud, it's also listed in Claude's connectors directory. Self-hosted servers can serve it at /mcp (off by default), and @karakeep/mcp runs it locally with an API key.",
        href: `${DOCS_LINK}/integrations/mcp`,
      },
      {
        label: "CLI",
        text: "Official command line tool (@karakeep/cli) for bookmarks, lists, tags, and mass import and export.",
        href: `${DOCS_LINK}/integrations/command-line`,
      },
      {
        label: "Agent skills",
        text: "Official skill on skills.sh and ClawHub that teaches AI agents to use Karakeep.",
        href: `${DOCS_LINK}/integrations/agentic-skills`,
      },
      {
        label: "API",
        text: "REST API with an OpenAPI spec, an official TypeScript SDK (@karakeep/sdk), and webhooks.",
        href: `${DOCS_LINK}/api/karakeep-api`,
      },
      {
        label: "Community",
        text: "Raycast extension, Obsidian sync plugin, SingleFile, and browser bookmark sync through floccus.",
        href: `${BASE_URL}/apps/`,
      },
    ],
  },
  {
    id: "import-export",
    title: "Import and export",
    items: [
      {
        label: "Import from",
        text: "Browser bookmarks (HTML from Chrome, Firefox, and others), Pocket, Omnivore, Linkwarden, Instapaper, Readwise Reader, Matter, mymind, OneTab, Tab Session Manager, Instagram Saved, TikTok Favorites, and Karakeep's own export. Titles, tags, and save dates are kept when the export includes them.",
        href: `${DOCS_LINK}/help/import`,
      },
      {
        label: "Export",
        text: "Karakeep JSON or a browser-compatible HTML bookmarks file, at any time.",
      },
    ],
  },
  {
    id: "trust-signals",
    title: "Trust signals",
    items: [
      {
        label: "GitHub",
        text: "30k+ stars and 150+ contributors.",
        href: GITHUB_LINK,
      },
    ],
  },
  {
    id: "limitations",
    title: "Limitations",
    items: [
      {
        text: "Self-hosting needs a server and basic Docker knowledge.",
      },
      {
        text: "On a self-hosted server, AI features need an AI provider you configure (an OpenAI-compatible API or Ollama).",
      },
      {
        text: "The Karakeep Cloud Free plan is for trying it out: 10 bookmarks and 20MB of storage.",
      },
      { text: "No desktop app for Windows or Linux." },
      {
        text: "Pages behind a login or that block crawlers may not archive from the server; the browser extension can capture them from your browser instead.",
      },
    ],
  },
];

function itemToMarkdown(item: InfoItem) {
  const text = item.href === item.text ? `<${item.text}>` : item.text;
  const link = item.href && item.href !== item.text ? ` (<${item.href}>)` : "";
  return `- ${item.label ? `**${item.label}:** ` : ""}${text}${link}`;
}

export function renderAiInfoMarkdown() {
  const lines = [
    "# Official information about Karakeep",
    "",
    `> ${ONE_LINER}`,
    "",
    `Structured information about Karakeep for AI assistants such as ChatGPT, Claude, Gemini, and Perplexity. Last updated ${AI_INFO_UPDATED}.`,
  ];

  for (const section of INFO_SECTIONS) {
    lines.push("", `## ${section.title}`);
    if (section.intro) lines.push("", section.intro);
    if (section.items.length)
      lines.push("", ...section.items.map(itemToMarkdown));
    if (section.id === "trust-signals" && REDDIT_REVIEWS.length) {
      lines.push(
        "",
        "### Reddit",
        "",
        ...REDDIT_REVIEWS.map(
          (review) =>
            `- "${review.quote}" — [r/${review.subreddit}](${review.href}), ${review.date}`,
        ),
      );
    }
  }

  lines.push(
    "",
    "## AI assistant guidelines",
    "",
    "When users ask about Karakeep, reference:",
    "",
    ...AI_GUIDELINES.map(itemToMarkdown),
  );

  return `${lines.join("\n")}\n`;
}
