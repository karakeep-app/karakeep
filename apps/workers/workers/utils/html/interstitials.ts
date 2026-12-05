// Detection of bot-protection challenges, block pages and human-only
// interstitials (login, consent and verification walls). Vendor pages are
// listed here; site-specific walls live in each site's adapter (`./sites`).
import { decode as decodeHtmlEntities } from "html-entities";

import {
  findCloseTag,
  findScriptCloseTag,
  findStartTagEnd,
} from "./htmlPreprocess";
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

/**
 * Vendor bootstrap assignments that live inside inline executable `<script>`
 * blocks on challenge pages. Matching the bootstrap assignment rather than a
 * bare identifier avoids false positives when an article or hydration payload
 * merely mentions `cf_chl_opt` or `captcha-delivery.com`, and checking the
 * DataDome host separately keeps matching strictly linear.
 */
const CF_SCRIPT_BOOTSTRAP_PATTERN = /(?:^|[\s;({])window\._cf_chl_opt\s*=/i;
const DATADOME_SCRIPT_BOOTSTRAP_PATTERN = /\bvar\s+dd\s*=\s*\{/i;
const DATADOME_HOST_PATTERN = /captcha-delivery\.com/i;

function hasVendorBootstrapScript(scriptBody: string): boolean {
  return (
    CF_SCRIPT_BOOTSTRAP_PATTERN.test(scriptBody) ||
    (DATADOME_HOST_PATTERN.test(scriptBody) &&
      DATADOME_SCRIPT_BOOTSTRAP_PATTERN.test(scriptBody))
  );
}

const JSON_SCRIPT_TYPE_PATTERN =
  /(?:^|\s)type\s*=\s*(?:"\s*application\/(?:ld\+)?json(?:\s*;[^"]*)?\s*"|'\s*application\/(?:ld\+)?json(?:\s*;[^']*)?\s*'|application\/(?:ld\+)?json(?:;\S*)?(?=\s|$))/i;

const STREAMING_HYDRATION_SCRIPT_PATTERN = /^\s*\(?\s*self\.__next_f\b/;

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
const SKIPPED_NON_CONTENT_TAGS = ["style", "script", "svg"];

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

interface ChallengeDocumentView {
  /** Non-skipped markup (`<= CHALLENGE_PAGE_MAX_HTML_LENGTH`), excluding `<style>`, `<script>`, and `<svg>` bodies. */
  contentMarkup: string;
  /** Whether any small executable (non-JSON) `<script>` block contains a vendor bootstrap marker. */
  hasScriptChallengeMarker: boolean;
}

/**
 * Single-pass scanner that measures content markup excluding `<style>`,
 * `<script>`, and `<svg>` bodies. Exits early with `null` (and zero string
 * allocations) as soon as content markup exceeds
 * `CHALLENGE_PAGE_MAX_HTML_LENGTH`. When the document is challenge-sized,
 * returns the non-skipped markup view (for prose/DOM markers) plus whether any
 * small executable `<script>` block carries a vendor bootstrap marker — so a
 * large JSON hydration script (`__NEXT_DATA__`) quoting a prose phrase can
 * never trigger false positives.
 */
function scanChallengeDocument(html: string): ChallengeDocumentView | null {
  const len = html.length;
  let contentLen = 0;
  let copyFrom = 0;
  let pos = 0;
  // Pairs of [start, end] indices for non-skipped content slices and executable scripts.
  const contentRanges: number[] = [];
  const scriptRanges: number[] = [];

  while (pos < len) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      contentLen += len - pos;
      if (contentLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
        return null;
      }
      break;
    }
    contentLen += lt - pos;
    if (contentLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
      return null;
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

    const nameEnd = nameStart + matchedTag.length;
    const openEnd = findStartTagEnd(html, nameEnd);
    if (openEnd === -1) {
      contentLen += len - lt;
      if (contentLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
        return null;
      }
      break;
    }
    // Self-closing tag (e.g. `<svg .../>`).
    if (html.charCodeAt(openEnd - 1) === 47 /* / */) {
      if (lt > copyFrom) {
        contentRanges.push(copyFrom, lt);
      }
      copyFrom = openEnd + 1;
      pos = openEnd + 1;
      continue;
    }

    const contentStart = openEnd + 1;
    const closeTag =
      matchedTag === "script"
        ? findScriptCloseTag(html, contentStart)
        : findCloseTag(html, matchedTag, contentStart);
    if (!closeTag) {
      // Unclosed tag: stop skipping and count the remainder as content so an
      // unclosed tag cannot shrink a large trailing document.
      contentLen += len - lt;
      if (contentLen > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
        return null;
      }
      break;
    }

    if (lt > copyFrom) {
      contentRanges.push(copyFrom, lt);
    }
    if (matchedTag === "script") {
      scriptRanges.push(nameEnd, openEnd, contentStart, closeTag.start);
    }
    copyFrom = closeTag.end;
    pos = closeTag.end;
  }

  if (copyFrom < len) {
    contentRanges.push(copyFrom, len);
  }

  const parts: string[] = [];
  for (let i = 0; i < contentRanges.length; i += 2) {
    parts.push(html.slice(contentRanges[i], contentRanges[i + 1]));
  }
  const contentMarkup = parts.length === 1 ? parts[0] : parts.join("");

  let hasScriptChallengeMarker = false;
  for (let i = 0; i < scriptRanges.length; i += 4) {
    const attrsStart = scriptRanges[i];
    const attrsEnd = scriptRanges[i + 1];
    const bodyStart = scriptRanges[i + 2];
    const bodyEnd = scriptRanges[i + 3];
    if (bodyEnd - bodyStart > CHALLENGE_PAGE_MAX_HTML_LENGTH) {
      continue;
    }
    if (
      attrsEnd > attrsStart &&
      JSON_SCRIPT_TYPE_PATTERN.test(html.slice(attrsStart, attrsEnd))
    ) {
      continue;
    }
    const scriptBody = html.slice(bodyStart, bodyEnd);
    if (STREAMING_HYDRATION_SCRIPT_PATTERN.test(scriptBody)) {
      continue;
    }
    if (hasVendorBootstrapScript(scriptBody)) {
      hasScriptChallengeMarker = true;
      break;
    }
  }

  return { contentMarkup, hasScriptChallengeMarker };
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
  const view = scanChallengeDocument(htmlContent);
  if (!view) {
    return false;
  }
  return (
    view.hasScriptChallengeMarker ||
    CHALLENGE_PAGE_BODY_PATTERN.test(view.contentMarkup)
  );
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
  const view = scanChallengeDocument(htmlContent);
  if (!view) {
    return false;
  }
  return NON_WAITABLE_BODY_PATTERN.test(view.contentMarkup);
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
  const view = scanChallengeDocument(htmlContent);
  if (view && NON_WAITABLE_BODY_PATTERN?.test(view.contentMarkup)) {
    return false;
  }
  const isChallenge =
    titleMatched ||
    (!!view &&
      (view.hasScriptChallengeMarker ||
        !!CHALLENGE_PAGE_BODY_PATTERN?.test(view.contentMarkup)));
  return isChallenge && !DATADOME_HARD_CAPTCHA.test(htmlContent);
}
