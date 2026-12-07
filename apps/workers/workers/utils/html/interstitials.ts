// Detection of bot-protection challenges, block pages and human-only
// interstitials (login, consent and verification walls). Vendor pages are
// listed here; site-specific walls live in each site's adapter (`./sites`).
import { decode as decodeHtmlEntities } from "html-entities";

import { findCloseTag, findStartTagEnd } from "./htmlPreprocess";
import {
  isSiteWallUrl,
  SITE_HUMAN_ONLY_BODY_MARKERS,
  SITE_HUMAN_ONLY_TITLES,
} from "./sites";

/**
 * Challenge, error or consent interstitial titles that require human
 * interaction (or are static block pages) and never clear on their own by
 * waiting in the browser.
 */
const NON_WAITABLE_CHALLENGE_TITLES = new Set([
  // Bloomberg / PerimeterX interactive captcha
  "bloomberg - are you a robot?",
  // eBay / Akamai static block page
  "error page | ebay",
  ...SITE_HUMAN_ONLY_TITLES,
]);

/**
 * Body markers for human-solved verification interstitials that will not
 * clear by waiting in the browser.
 */
const NON_WAITABLE_BODY_MARKERS = [
  // PerimeterX interactive "Press & Hold" captcha block page
  "px-captcha",
  ...SITE_HUMAN_ONLY_BODY_MARKERS,
];

/**
 * Exact (lowercased, trimmed) page titles used by common bot-protection
 * interstitials and block pages. Matched exactly, not as substrings, so a
 * legitimate article about bot walls doesn't trip the heuristic.
 */
const CHALLENGE_PAGE_TITLES = new Set([
  // Cloudflare
  "just a moment...",
  "attention required! | cloudflare",
  "one moment, please...",
  // Akamai / generic block pages
  "access denied",
  // PerimeterX
  "access to this page has been denied",
  "access to this page has been denied.",
  "robot or human?",
  // Amazon / Bloomberg
  "robot check",
  "are you a robot?",
  // Distil Networks / Imperva
  "pardon our interruption",
  // Generic captcha interstitials
  "human verification",
  "prove your humanity",
  "verify you are human",
  "verifying you are human",
  "bot verification",
  // Vercel
  "vercel security checkpoint",
  ...NON_WAITABLE_CHALLENGE_TITLES,
]);

/**
 * Whether `title` exactly matches (case-insensitively, ignoring outer
 * whitespace) a known bot-protection or human-verification interstitial title.
 */
export function isChallengePageTitle(title?: string | null): boolean {
  return !!title && CHALLENGE_PAGE_TITLES.has(title.trim().toLowerCase());
}

/**
 * High-confidence markers that only appear in the markup of an actual
 * challenge/block page (captcha iframes, challenge bootstrap globals,
 * interstitial copy) — not in the vendor's loader snippets that protected
 * sites embed on every page.
 */
const CHALLENGE_PAGE_BODY_MARKERS = [
  // Cloudflare interstitial
  "cf_chl_opt",
  "cf-browser-verification",
  "cf-challenge-running",
  "checking your browser before accessing",
  "enable javascript and cookies to continue",
  "verifying you are human",
  // DataDome captcha host (only referenced from its block page)
  "captcha-delivery.com",
  // Akamai / Apache-style forbidden pages
  "you don't have permission to access",
  // Reddit auto-submitting JS challenge form (served on plain-HTTP probes)
  'name="js_challenge"',
  'name="jsc_token"',
  ...NON_WAITABLE_BODY_MARKERS,
];

function buildMarkerPattern(markers: readonly string[]): RegExp | null {
  if (markers.length === 0) {
    return null;
  }
  const escaped = markers.map((marker) =>
    marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  return new RegExp(escaped.join("|"), "i");
}

const CHALLENGE_PAGE_BODY_PATTERN = buildMarkerPattern(
  CHALLENGE_PAGE_BODY_MARKERS,
);
const NON_WAITABLE_BODY_PATTERN = buildMarkerPattern(NON_WAITABLE_BODY_MARKERS);

/**
 * Challenge and block pages have very little markup; real articles and large
 * JS-hydrated SPAs do not. Body markers are only searched when the HTML
 * excluding visual bloat (`<style>` — including Ghostery's ~37KB injected
 * stylesheet — and inline `<svg>` illustrations) fits within this cap.
 * `<script>` blocks remain counted so large hydration payloads (`__NEXT_DATA__`,
 * `self.__next_f`, etc.) naturally exceed the gate without special-casing.
 */
const CHALLENGE_PAGE_MAX_HTML_LENGTH = 115_000;
const SKIPPED_VISUAL_TAGS = ["style", "svg"];

function isAsciiWhitespace(code: number): boolean {
  return (
    code === 32 /* space */ ||
    code === 9 /* \t */ ||
    code === 10 /* \n */ ||
    code === 13 /* \r */ ||
    code === 12 /* \f */
  );
}

function isOpenTagBoundary(code: number): boolean {
  return code === 62 /* > */ || code === 47 /* / */ || isAsciiWhitespace(code);
}

function matchesTagNameAt(html: string, start: number, tag: string): boolean {
  for (let i = 0; i < tag.length; i++) {
    let code = html.charCodeAt(start + i);
    if (code >= 65 && code <= 90) {
      code += 32;
    }
    if (code !== tag.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/**
 * Single-pass scanner that strips `<style>` and `<svg>` blocks and checks
 * whether the remaining HTML fits within `CHALLENGE_PAGE_MAX_HTML_LENGTH`.
 * Exits early with `null` (and zero string allocations) as soon as the limit
 * is exceeded.
 */
function stripVisualBloatIfSmall(html: string): string | null {
  const len = html.length;
  let keptLen = 0;
  let copyFrom = 0;
  let pos = 0;
  const keptRanges: number[] = [];

  while (pos < len) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      keptLen += len - pos;
      if (keptLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
        return null;
      }
      break;
    }
    keptLen += lt - pos;
    if (keptLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
      return null;
    }

    let matchedTag: string | null = null;
    const nameStart = lt + 1;
    for (const tag of SKIPPED_VISUAL_TAGS) {
      const afterName = nameStart + tag.length;
      if (
        afterName < len &&
        isOpenTagBoundary(html.charCodeAt(afterName)) &&
        matchesTagNameAt(html, nameStart, tag)
      ) {
        matchedTag = tag;
        break;
      }
    }

    if (!matchedTag) {
      keptLen += 1;
      pos = nameStart;
      continue;
    }

    const nameEnd = nameStart + matchedTag.length;
    const openEnd = findStartTagEnd(html, nameEnd);
    if (openEnd === -1) {
      keptLen += len - lt;
      if (keptLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
        return null;
      }
      break;
    }
    // Self-closing tag (e.g. `<svg .../>`).
    if (html.charCodeAt(openEnd - 1) === 47 /* / */) {
      if (lt > copyFrom) {
        keptRanges.push(copyFrom, lt);
      }
      copyFrom = openEnd + 1;
      pos = openEnd + 1;
      continue;
    }

    const closeTag = findCloseTag(html, matchedTag, openEnd + 1);
    if (!closeTag) {
      // Unclosed tag: stop skipping and count the remainder so an unclosed tag
      // cannot shrink a large trailing document.
      keptLen += len - lt;
      if (keptLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
        return null;
      }
      break;
    }

    if (lt > copyFrom) {
      keptRanges.push(copyFrom, lt);
    }
    copyFrom = closeTag.end;
    pos = closeTag.end;
  }

  if (copyFrom === 0) {
    return html;
  }
  if (copyFrom < len) {
    keptRanges.push(copyFrom, len);
  }
  if (keptRanges.length === 0) {
    return "";
  }
  if (keptRanges.length === 2) {
    return html.slice(keptRanges[0], keptRanges[1]);
  }
  const parts: string[] = [];
  for (let i = 0; i < keptRanges.length; i += 2) {
    parts.push(html.slice(keptRanges[i], keptRanges[i + 1]));
  }
  return parts.join("");
}

/**
 * The text of the document's first `<title>` element, for when the page isn't
 * parsed (or to inspect the raw title separately from the extracted metadata).
 * Uses a single linear pass so pages with unclosed `<title>` tokens cannot
 * backtrack quadratically.
 */
export function extractHtmlTitle(htmlContent: string): string | null {
  const openMatch = /<title(?=[\s/>])/i.exec(htmlContent);
  if (!openMatch) {
    return null;
  }
  const startTagEnd = findStartTagEnd(htmlContent, openMatch.index + 6);
  if (startTagEnd === -1) {
    return null;
  }
  const closeTag = findCloseTag(htmlContent, "title", startTagEnd + 1);
  if (!closeTag) {
    return null;
  }
  return decodeHtmlEntities(htmlContent.slice(startTagEnd + 1, closeTag.start))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Conservative detection of bot-challenge/block pages that are served with an
 * HTTP 200 and would otherwise look like a successful crawl. Prefers false
 * negatives over false positives: exact title matches, plus high-confidence
 * body markers gated on the document being challenge-page sized. A `url` that
 * is a known site's login wall counts too, whatever the page says.
 */
export function isLikelyChallengePage({
  title,
  htmlContent,
  url,
}: {
  title?: string | null;
  htmlContent?: string | null;
  url?: string | null;
}): boolean {
  if (url && isSiteWallUrl(url)) {
    return true;
  }
  if (title && CHALLENGE_PAGE_TITLES.has(title.trim().toLowerCase())) {
    return true;
  }
  if (!htmlContent || !CHALLENGE_PAGE_BODY_PATTERN) {
    return false;
  }
  const searchable = stripVisualBloatIfSmall(htmlContent);
  if (!searchable) {
    return false;
  }
  return CHALLENGE_PAGE_BODY_PATTERN.test(searchable);
}

// DataDome's captcha page (as opposed to its self-clearing device check) needs
// a human to solve it, so there's no point waiting for it to clear.
const DATADOME_HARD_CAPTCHA = /['"]rt['"]\s*:\s*['"]c['"]/;

/**
 * Whether the page matches a deterministic human-only interstitial (consent
 * wall, login wall, or interactive verification) that will not clear on its
 * own by waiting or retrying.
 */
export function isHumanOnlyInterstitial(
  title?: string | null,
  htmlContent?: string | null,
): boolean {
  if (title && NON_WAITABLE_CHALLENGE_TITLES.has(title.trim().toLowerCase())) {
    return true;
  }
  if (!htmlContent || !NON_WAITABLE_BODY_PATTERN) {
    return false;
  }
  const searchable = stripVisualBloatIfSmall(htmlContent);
  if (!searchable) {
    return false;
  }
  return NON_WAITABLE_BODY_PATTERN.test(searchable);
}

/**
 * Whether the page is a bot challenge that may clear by itself (and reload
 * into the real page) if the browser keeps waiting.
 */
export function isWaitableChallenge(
  title: string,
  htmlContent: string,
): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  if (normalizedTitle && NON_WAITABLE_CHALLENGE_TITLES.has(normalizedTitle)) {
    return false;
  }
  const titleMatched =
    !!normalizedTitle && CHALLENGE_PAGE_TITLES.has(normalizedTitle);
  if (!htmlContent) {
    return titleMatched;
  }
  const searchable = stripVisualBloatIfSmall(htmlContent);
  if (searchable && NON_WAITABLE_BODY_PATTERN?.test(searchable)) {
    return false;
  }
  const isChallenge =
    titleMatched ||
    (!!searchable && !!CHALLENGE_PAGE_BODY_PATTERN?.test(searchable));
  return isChallenge && !DATADOME_HARD_CAPTCHA.test(htmlContent);
}
