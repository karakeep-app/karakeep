// Detection of bot-protection challenges, block pages and human-only
// interstitials (login, consent and verification walls). Vendor pages are
// listed here; site-specific walls live in each site's adapter (`./sites`).
import { decode as decodeHtmlEntities } from "html-entities";

import { SITE_HUMAN_ONLY_BODY_MARKERS, SITE_HUMAN_ONLY_TITLES } from "./sites";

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
 * Challenge and block pages have very little visible markup; real articles do
 * not. Body markers are only searched when the non-style/script/SVG markup is
 * small, so an article merely *quoting* interstitial copy isn't misclassified,
 * while Ghostery's injected `<style>` (~37KB), inline SVGs, and SPA `<script>`
 * bundles on challenge pages don't defeat detection.
 */
const CHALLENGE_PAGE_MAX_HTML_LENGTH = 100_000;
const SKIPPED_NON_CONTENT_TAGS = ["style", "script", "svg", "noscript"];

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

function isCloseTagBoundary(code: number): boolean {
  return code === 62 /* > */ || isAsciiWhitespace(code);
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
 * Single-pass, zero-allocation check for whether a document's content markup
 * (excluding `<style>`, `<script>`, `<svg>`, and `<noscript>` blocks) fits
 * within `CHALLENGE_PAGE_MAX_HTML_LENGTH`. Exits early as soon as the limit
 * is exceeded and avoids regex backtracking on unclosed tags.
 */
function isChallengeSizedDocument(html: string): boolean {
  const len = html.length;
  if (len <= CHALLENGE_PAGE_MAX_HTML_LENGTH) {
    return true;
  }

  let contentLen = 0;
  let pos = 0;

  while (pos < len) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      contentLen += len - pos;
      return contentLen <= CHALLENGE_PAGE_MAX_HTML_LENGTH;
    }
    contentLen += lt - pos;
    if (contentLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
      return false;
    }

    let matchedTag: string | null = null;
    const nameStart = lt + 1;
    for (const tag of SKIPPED_NON_CONTENT_TAGS) {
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
      contentLen += 1;
      pos = nameStart;
      continue;
    }

    const openEnd = html.indexOf(">", nameStart + matchedTag.length);
    if (openEnd === -1) {
      contentLen += len - lt;
      return contentLen <= CHALLENGE_PAGE_MAX_HTML_LENGTH;
    }
    // Self-closing tag (e.g. `<svg .../>`).
    if (html.charCodeAt(openEnd - 1) === 47 /* / */) {
      pos = openEnd + 1;
      continue;
    }

    let searchFrom = openEnd + 1;
    let closeEnd = -1;
    while (searchFrom < len) {
      const closeStart = html.indexOf("</", searchFrom);
      if (closeStart === -1) {
        break;
      }
      const closeNameStart = closeStart + 2;
      const afterCloseName = closeNameStart + matchedTag.length;
      if (
        afterCloseName < len &&
        isCloseTagBoundary(html.charCodeAt(afterCloseName)) &&
        matchesTagNameAt(html, closeNameStart, matchedTag)
      ) {
        const closeGt = html.indexOf(">", afterCloseName);
        if (closeGt !== -1) {
          closeEnd = closeGt + 1;
          break;
        }
      }
      searchFrom = closeNameStart;
    }

    if (closeEnd === -1) {
      // Unclosed tag: treat the remainder as part of the skipped block.
      return contentLen <= CHALLENGE_PAGE_MAX_HTML_LENGTH;
    }
    pos = closeEnd;
  }

  return contentLen <= CHALLENGE_PAGE_MAX_HTML_LENGTH;
}

/**
 * The text of the document's <title>, for when the page isn't parsed. A regex
 * is enough here: it's only used to match the short, plain titles of
 * challenge pages.
 */
export function extractHtmlTitle(htmlContent: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(htmlContent);
  if (!match) {
    return null;
  }
  return decodeHtmlEntities(match[1]).replace(/\s+/g, " ").trim();
}

/**
 * Conservative detection of bot-challenge/block pages that are served with an
 * HTTP 200 and would otherwise look like a successful crawl. Prefers false
 * negatives over false positives: exact title matches, plus high-confidence
 * body markers gated on the document being challenge-page sized.
 */
export function isLikelyChallengePage({
  title,
  htmlContent,
}: {
  title?: string | null;
  htmlContent?: string | null;
}): boolean {
  if (title && CHALLENGE_PAGE_TITLES.has(title.trim().toLowerCase())) {
    return true;
  }
  if (!htmlContent || !CHALLENGE_PAGE_BODY_PATTERN) {
    return false;
  }
  if (!isChallengeSizedDocument(htmlContent)) {
    return false;
  }
  return CHALLENGE_PAGE_BODY_PATTERN.test(htmlContent);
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
  if (!isChallengeSizedDocument(htmlContent)) {
    return false;
  }
  return NON_WAITABLE_BODY_PATTERN.test(htmlContent);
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
  const isSmall = isChallengeSizedDocument(htmlContent);
  if (isSmall && NON_WAITABLE_BODY_PATTERN?.test(htmlContent)) {
    return false;
  }
  const isChallenge =
    titleMatched ||
    (isSmall && !!CHALLENGE_PAGE_BODY_PATTERN?.test(htmlContent));
  return isChallenge && !DATADOME_HARD_CAPTCHA.test(htmlContent);
}
