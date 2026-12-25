// Extracts a page's metadata from its meta tags, JSON-LD and, failing those,
// its markup. Rules never make requests for URLs found in the page.
import type { CheerioAPI } from "cheerio";
import { load } from "cheerio";
import { decode as decodeHtmlEntities } from "html-entities";

import { isValidMetadataValue, parseDateValue } from "./htmlMetadata";

export type MetadataField =
  | "title"
  | "description"
  | "image"
  | "logo"
  | "author"
  | "publisher"
  | "datePublished"
  | "dateModified";

export interface MetadataPage {
  url: string;
  $: CheerioAPI;
  /** Content of the first non-empty `<meta>` per lowercased name/property. */
  metaTags: Map<string, string>;
  /** The page's top-level JSON-LD objects. */
  jsonLd: Record<string, unknown>[];
}

/** A page's metadata, with null for what wasn't found. */
export type ExtractedMetadata = Record<MetadataField, string | null> & {
  /** The fields that a rule says the page has no value for. */
  absent: MetadataField[];
};

type RuleResult = string | null | undefined;

/**
 * Reads one field's raw value from the page. Finding nothing (undefined or an
 * empty string) leaves the field to the next rule, while null says that the page
 * has no value for it: the rules after it aren't tried, and nothing else should
 * fill the field.
 */
export type MetadataRule = (
  page: MetadataPage,
) => RuleResult | Promise<RuleResult>;

/** Per field, the rules to try in order. The first valid value wins. */
export type MetadataRules = Partial<Record<MetadataField, MetadataRule[]>>;

// ── Rule builders ───────────────────────────────────────────────────────────

export const meta =
  (name: string): MetadataRule =>
  ({ metaTags }) =>
    metaTags.get(name);

/** The first non-empty value of an attribute among the matching elements. */
export const attr =
  (selector: string, name: string): MetadataRule =>
  ({ $ }) => {
    for (const el of $(selector)) {
      const value = $(el).attr(name)?.trim();
      if (value) {
        return value;
      }
    }
  };

/** The first non-empty, accepted text among the matching elements. */
export const text =
  (selector: string, accept?: (value: string) => boolean): MetadataRule =>
  ({ $ }) => {
    for (const el of $(selector)) {
      const value = collapseWhitespace($(el).text());
      if (value && (!accept || accept(value))) {
        return value;
      }
    }
  };

/** A microdata property, from its machine-readable attribute or its text. */
const itemprop =
  (name: string): MetadataRule =>
  ({ $ }) => {
    for (const el of $(`[itemprop="${name}" i]`)) {
      const $el = $(el);
      const value =
        $el.attr("content") ||
        $el.attr("datetime") ||
        $el.attr("title") ||
        collapseWhitespace($el.text());
      if (value) {
        return value;
      }
    }
  };

const jsonLd =
  (
    property: string,
    read: (value: unknown) => string = readNames,
  ): MetadataRule =>
  (page) => {
    for (const item of page.jsonLd) {
      const value = read(item[property]);
      if (value) {
        return decodeHtmlEntities(value);
      }
    }
  };

const MAX_NAME_LENGTH = 128;
const MAX_NAMES = 10;

/** Reads a JSON-LD string, a named thing, or a list of either. */
function readNames(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") {
    return String(value).trim();
  }
  if (Array.isArray(value)) {
    const names = value.map(readNames).filter(Boolean);
    return [...new Set(names)].slice(0, MAX_NAMES).join(", ");
  }
  return isRecord(value) ? readNames(value.name) : "";
}

/** Reads a JSON-LD URL, an object with a `url`, or the first of a list. */
function readUrl(value: unknown): string {
  if (Array.isArray(value)) {
    return readUrl(value[0]);
  }
  if (isRecord(value)) {
    return readUrl(value.url);
  }
  return typeof value === "string" ? value : "";
}

// ── Generic rules ───────────────────────────────────────────────────────────

// Class names containing "author" also match bios, avatars and widgets.
const isShortName = (value: string) => value.length <= 60;
const isFullName = (value: string) =>
  value.length <= MAX_NAME_LENGTH && value.includes(" ");

const GENERIC_RULES: Record<MetadataField, MetadataRule[]> = {
  title: [
    meta("og:title"),
    meta("twitter:title"),
    text("title"),
    jsonLd("headline"),
    text("h1"),
  ],
  description: [
    meta("og:description"),
    meta("twitter:description"),
    meta("description"),
    attr('meta[itemprop="description" i]', "content"),
    jsonLd("description"),
  ],
  image: [
    meta("og:image:secure_url"),
    meta("og:image:url"),
    meta("og:image"),
    meta("twitter:image:src"),
    meta("twitter:image"),
    attr('meta[itemprop="image" i]', "content"),
    jsonLd("image", readUrl),
    attr("article img[src]", "src"),
    attr("#content img[src]", "src"),
    attr('img[src]:not([aria-hidden="true"])', "src"),
  ],
  logo: [largestIcon, () => "/favicon.ico"],
  author: [
    jsonLd("author"),
    jsonLd("brand"),
    meta("author"),
    meta("article:author"),
    attr('[itemprop="author" i] [itemprop="name" i]', "content"),
    text('[itemprop="author" i] [itemprop="name" i]', isShortName),
    text('[itemprop="author" i]', isShortName),
    text('[rel~="author" i]', isShortName),
    text('a[class*="author" i]', isShortName),
    text('[class*="author" i] a', isShortName),
    text('a[href*="/author/" i]', isFullName),
    text('[class*="author" i]', isFullName),
    text(
      '[class*="byline" i]',
      (value) => isFullName(value) && !parseDateValue(value),
    ),
    meta("twitter:creator"),
  ],
  publisher: [
    jsonLd("publisher"),
    meta("og:site_name"),
    meta("application-name"),
    meta("apple-mobile-web-app-title"),
    meta("al:ios:app_name"),
    meta("publisher"),
    text("#logo"),
    text(".logo"),
    attr('[class*="logo" i] img[alt]', "alt"),
    // "Article title | Site name"
    ({ $ }) =>
      /^.*[-|]\s+(.+)$/.exec(
        collapseWhitespace($("title").first().text()),
      )?.[1],
  ],
  datePublished: [
    jsonLd("datePublished"),
    jsonLd("uploadDate"),
    jsonLd("dateCreated"),
    meta("article:published_time"),
    meta("og:published_time"),
    itemprop("datePublished"),
  ],
  dateModified: [
    jsonLd("dateModified"),
    meta("article:modified_time"),
    meta("og:updated_time"),
    itemprop("dateModified"),
  ],
};

/** Prefers larger icons and, for the same size, formats that scale well. */
function largestIcon({ $ }: MetadataPage): RuleResult {
  let best: string | undefined;
  let bestScore = 0;
  // Mask icons are monochrome shapes for Safari's pinned tabs.
  for (const el of $('link[rel*="icon" i][href]:not([rel="mask-icon" i])')) {
    const href = $(el).attr("href")!.trim();
    // Archived pages inline their icons (which preprocessing may replace with
    // `about:blank`), but the favicon must be a URL.
    if (!href || href.startsWith("data:") || href === "about:blank") {
      continue;
    }
    const size =
      parseInt($(el).attr("sizes") ?? "") ||
      parseInt(/\d+x\d+/.exec(href)?.[0] ?? "") ||
      1;
    const score = size * iconFormatWeight(href);
    if (score > bestScore) {
      best = href;
      bestScore = score;
    }
  }
  return best;
}

function iconFormatWeight(href: string): number {
  if (/apple|android|\.png(?:$|\?)/i.test(href)) {
    return 5;
  }
  if (/\.jpe?g(?:$|\?)/i.test(href)) {
    return 4;
  }
  if (/\.svg(?:$|\?)/i.test(href)) {
    return 3;
  }
  return /\.ico(?:$|\?)/i.test(href) ? 2 : 1;
}

// ── Value normalization ─────────────────────────────────────────────────────

function toHttpUrl(value: string, baseUrl: string): string | null {
  const url = URL.parse(value, baseUrl);
  return url && /^https?:$/.test(url.protocol) ? url.href : null;
}

// Lazy-load placeholders are tiny; inlined images in archived pages aren't.
const MAX_PLACEHOLDER_DATA_URI_LENGTH = 200;

function toImageUrl(value: string, baseUrl: string): string | null {
  if (!/^data:/i.test(value)) {
    return toHttpUrl(value, baseUrl);
  }
  return value.length > MAX_PLACEHOLDER_DATA_URI_LENGTH &&
    !/^data:image\/svg/i.test(value)
    ? value
    : null;
}

function toAuthor(value: string): string | null {
  // `article:author` is often a link to the author's profile.
  return /^(?:https?:\/\/|www\.)/i.test(value)
    ? null
    : collapseWhitespace(value.replace(/^\s*(?:by\s+|@)/i, ""));
}

const NORMALIZERS: Record<
  MetadataField,
  (value: string, baseUrl: string) => string | null | undefined
> = {
  title: collapseWhitespace,
  description: collapseWhitespace,
  image: toImageUrl,
  logo: toHttpUrl,
  author: toAuthor,
  publisher: collapseWhitespace,
  datePublished: parseDateValue,
  dateModified: parseDateValue,
};

// ── Extraction ──────────────────────────────────────────────────────────────

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readMetaTags($: CheerioAPI): Map<string, string> {
  const tags = new Map<string, string>();
  for (const el of $("meta[content]")) {
    const content = el.attribs.content.trim();
    for (const name of [el.attribs.property, el.attribs.name]) {
      const key = name?.trim().toLowerCase();
      if (key && content && !tags.has(key)) {
        tags.set(key, content);
      }
    }
  }
  return tags;
}

function readJsonLd($: CheerioAPI): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (isRecord(value)) {
      items.push(value);
      // The other nested objects (comments, reviews, related items) describe
      // something other than the page.
      visit(value["@graph"]);
      visit(value.mainEntity);
      visit(value.mainEntityOfPage);
    }
  };
  for (const el of $('script[type="application/ld+json" i]')) {
    try {
      // Sites often leave raw newlines inside strings, which JSON forbids.
      visit(JSON.parse(collapseWhitespace($(el).text())));
    } catch {
      // Ignore malformed blocks.
    }
  }
  return items;
}

/** Extracts the page's metadata. `siteRules` go ahead of the generic ones. */
export async function extractMetadata(
  html: string,
  url: string,
  siteRules: MetadataRules[] = [],
): Promise<ExtractedMetadata> {
  const $ = load(html);
  const page: MetadataPage = {
    url,
    $,
    metaTags: readMetaTags($),
    jsonLd: readJsonLd($),
  };

  const absent: MetadataField[] = [];
  const extractField = async (field: MetadataField) => {
    const rules = [
      ...siteRules.flatMap((site) => site[field] ?? []),
      ...GENERIC_RULES[field],
    ];
    for (const rule of rules) {
      const raw = await rule(page);
      if (raw === null) {
        absent.push(field);
        return null;
      }
      const value = raw ? NORMALIZERS[field](raw, url) : null;
      if (value && isValidMetadataValue(value, { propName: field })) {
        return value;
      }
    }
    return null;
  };

  return {
    title: await extractField("title"),
    description: await extractField("description"),
    image: await extractField("image"),
    logo: await extractField("logo"),
    author: await extractField("author"),
    publisher: await extractField("publisher"),
    datePublished: await extractField("datePublished"),
    dateModified: await extractField("dateModified"),
    absent,
  };
}
