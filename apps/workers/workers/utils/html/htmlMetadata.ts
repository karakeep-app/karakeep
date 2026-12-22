// Generic validation and cleanup of the extracted metadata.
import { isChallengePageTitle } from "./interstitials";

// Leading/trailing whitespace and invisible Unicode bidi / zero-width
// formatting characters (e.g. U+200E LEFT-TO-RIGHT MARK emitted in titles or
// as lone placeholder meta descriptions).
const INVISIBLE_FORMAT_CHARS_PATTERN =
  /^[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+|[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+$/g;

// Purely numeric author values (e.g. Facebook page/profile IDs in
// `article:author`) and hidden UI labels matched by `[class*="author"]` (e.g.
// Google Docs' `docs-revisions-authorwidget-hat` "Changes by") are not human
// author names; rejecting them lets the extractor fall through to DOM rules.
const NUMERIC_ONLY_PATTERN = /^\d+$/;
const NON_AUTHOR_UI_LABEL_PATTERN = /^changes\s+by$/i;

// Obvious non-banner placeholder / tracking-pixel / favicon image URLs that
// the generic `img[src]` fallback can pick up on SPAs.
const PLACEHOLDER_OR_ICON_IMAGE_PATTERN =
  /(?:(?:^|[/._-])1x1\.(?:gif|png|jpe?g|webp)|\/(?:spacer|blank|pixel|transparent)\.(?:gif|png|jpe?g|webp)|\.ico)(?:$|[?#])/i;

const TEXT_METADATA_PROPS = new Set([
  "title",
  "description",
  "author",
  "publisher",
]);

export function stripInvisibleFormatChars(value: string): string {
  return value.replace(INVISIBLE_FORMAT_CHARS_PATTERN, "");
}

/**
 * Whether a rule's result is usable. Rejecting it makes the extractor try the
 * next rule instead of returning junk or empty-after-cleaning values.
 */
export function isValidMetadataValue(
  value: unknown,
  { propName }: { propName?: string },
): boolean {
  if (typeof value !== "string") {
    return true;
  }
  const cleaned = stripInvisibleFormatChars(value);
  if (propName && TEXT_METADATA_PROPS.has(propName) && cleaned.length === 0) {
    return false;
  }
  if (
    propName === "author" &&
    (NUMERIC_ONLY_PATTERN.test(cleaned) ||
      NON_AUTHOR_UI_LABEL_PATTERN.test(cleaned))
  ) {
    return false;
  }
  if (propName === "publisher" && isChallengePageTitle(cleaned)) {
    return false;
  }
  if (propName === "image" && PLACEHOLDER_OR_ICON_IMAGE_PATTERN.test(cleaned)) {
    return false;
  }
  return true;
}

export function parseDateValue(
  raw: string | null | undefined,
): string | undefined {
  // Without a year, `new Date` makes up a date from any text with a number.
  if (!raw || !/\d{4}/.test(raw)) {
    return undefined;
  }
  const parsed = new Date(raw.trim());
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

function cleanTextField(value: unknown): string | null | undefined {
  if (typeof value !== "string") {
    return value as null | undefined;
  }
  const cleaned = stripInvisibleFormatChars(value);
  return cleaned || null;
}

export function normalizeMetadata<T extends Record<string, unknown>>(
  meta: T,
): T {
  const title = cleanTextField(meta.title);
  const description = cleanTextField(meta.description);
  const author = cleanTextField(meta.author);
  let publisher = cleanTextField(meta.publisher);
  // The extractor falls back to `[class*="logo"] img[alt]`, which
  // often yields alt text like "Example logo".
  if (publisher && /\s+logo$/i.test(publisher)) {
    publisher = publisher.replace(/\s+logo$/i, "").trim() || publisher;
  }
  return {
    ...meta,
    title,
    description,
    author,
    publisher,
  };
}
