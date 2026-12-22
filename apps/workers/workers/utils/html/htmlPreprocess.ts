import { readFile } from "node:fs/promises";

import {
  DATA_URI_INTERN_MIN_BYTES,
  DataUriVault,
  isAsciiWhitespaceByte,
  isBase64Byte,
  isSafeDataParamByte,
  isSafeNonBase64UriByte,
  isValidImageSubtype,
} from "./dataUriVault";

export { DataUriVault } from "./dataUriVault";

// Scripts kept by `stripHtmlElements`: data scripts (JSON-LD, JSON, math), plus
// the inline data that Defuddle's site extractors read. Those are kept on every
// page, not only on the sites' own hosts, because some of the platforms run on
// custom domains (Substack, Mastodon) and React streaming is used everywhere.
const PRESERVED_SCRIPT_TYPE_PATTERN =
  /(?:^|\s)type\s*=\s*(?:"\s*(?:application\/(?:ld\+)?json(?:\s*;[^"]*)?|math\/[^"]*)\s*"|'\s*(?:application\/(?:ld\+)?json(?:\s*;[^']*)?|math\/[^']*)\s*'|(?:application\/(?:ld\+)?json(?:;\S*)?|math\/\S*)(?=\s|$))/i;

// `#initial-state`: Mastodon. `#preloads-json`: Substack.
const PRESERVED_SCRIPT_ID_PATTERN =
  /(?:^|\s)id\s*=\s*(?:"(?:initial-state|preloads-json)"|'(?:initial-state|preloads-json)'|(?:initial-state|preloads-json)(?=\s|$))/i;

const SCRIPT_SRC_ATTR_PATTERN = /(?:^|\s)src\s*=/i;

const PRESERVED_INLINE_SCRIPT_MARKERS = [
  // React streaming SSR boundaries, which Defuddle swaps in itself.
  Buffer.from("$RC(", "ascii"),
  // YouTube (`ytInitialData`, `ytInitialPlayerResponse`).
  Buffer.from("ytInitial", "ascii"),
  // The New York Times.
  Buffer.from("__preloadedData", "ascii"),
  // Substack.
  Buffer.from("_preloads", "ascii"),
];

// Raw-text elements whose contents are NOT parsed as HTML tags by the HTML
// tokenizer (so `<style>` or `<script>` text inside them must never be stripped).
const RAW_TEXT_SKIP_TAGS = new Set([
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
]);

const SINGLE_URL_INTERN_ATTRS = new Set([
  "src",
  "poster",
  "data-old-hires",
  "data-src",
  "data-actualsrc",
  "data-srv",
  "data-original",
  "data-lazy",
  "data-lazy-src",
  "data-lazyload",
  "data-img-src",
  "data-url",
]);

const MULTI_URL_INTERN_ATTRS = new Set([
  "srcset",
  "data-srcset",
  "data-lazy-srcset",
]);

const COMMENT_END = Buffer.from("-->", "ascii");
const CDATA_START = Buffer.from("<![CDATA[", "ascii");
const CDATA_END = Buffer.from("]]>", "ascii");
const CLOSE_TAG_PREFIX = Buffer.from("</", "ascii");
const COMMENT_START = Buffer.from("<!--", "ascii");
const ABOUT_BLANK = Buffer.from("about:blank", "ascii");

const MAX_TAG_NAME_CAPTURE = 32;
const MAX_DATA_URI_HEADER_BYTES = 128;

function isAsciiAlpha(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) // A-Z
  );
}

function isAsciiWhitespace(code: number): boolean {
  return (
    code === 32 || // space
    code === 9 || // \t
    code === 10 || // \n
    code === 12 || // \f
    code === 13 // \r
  );
}

function isTagBoundaryChar(code: number): boolean {
  return code === 62 || code === 47 || isAsciiWhitespace(code);
}

/**
 * Finds the closing `>` of an HTML start tag starting after the tag name,
 * following HTML5 attribute tokenization states:
 * - Only quotes in the before-attribute-value state (after `=`) open a quoted
 *   attribute value (skipped with native `indexOf` for large data URIs).
 * - Quotes inside unquoted attribute values (e.g. `media=x"`) stay in the
 *   unquoted value and still close at the next `>`.
 * Returns -1 if unclosed.
 */
export function findStartTagEnd(html: string, start: number): number {
  const len = html.length;
  // 0 = before attr name, 1 = attr name, 2 = after attr name,
  // 3 = before attr value, 4 = unquoted attr value
  let state = 0;
  for (let i = start; i < len; i++) {
    const code = html.charCodeAt(i);
    if (code === 62) {
      // >
      return i;
    }
    if (state === 0) {
      if (!isAsciiWhitespace(code) && code !== 47) {
        state = 1;
      }
    } else if (state === 1) {
      if (code === 61) {
        // =
        state = 3;
      } else if (isAsciiWhitespace(code)) {
        state = 2;
      } else if (code === 47) {
        state = 0;
      }
    } else if (state === 2) {
      if (code === 61) {
        // =
        state = 3;
      } else if (code === 47) {
        state = 0;
      } else if (!isAsciiWhitespace(code)) {
        state = 1;
      }
    } else if (state === 3) {
      if (isAsciiWhitespace(code)) {
        continue;
      }
      if (code === 34 || code === 39) {
        // " or ' — skip quoted attribute values with native indexOf so large
        // data-URI attributes don't scan character by character.
        const closeQuote = html.indexOf(code === 34 ? '"' : "'", i + 1);
        if (closeQuote === -1) {
          return -1;
        }
        i = closeQuote;
        state = 0;
      } else {
        state = 4;
      }
    } else if (isAsciiWhitespace(code)) {
      // state === 4 (unquoted attr value)
      state = 0;
    }
  }
  return -1;
}

function matchesAsciiLowerTagAt(
  html: string,
  offset: number,
  tagName: string,
): boolean {
  const nameLen = tagName.length;
  const afterName = offset + nameLen;
  if (
    afterName >= html.length ||
    !isTagBoundaryChar(html.charCodeAt(afterName))
  ) {
    return false;
  }
  for (let j = 0; j < nameLen; j++) {
    if ((html.charCodeAt(offset + j) | 32) !== tagName.charCodeAt(j)) {
      return false;
    }
  }
  return true;
}

/**
 * Finds the start and end (exclusive) indices of a matching closing tag
 * `</tagName...>` directly in `html` without allocating a lowercased copy.
 * `tagName` must consist strictly of lowercase ASCII letters (`a-z`).
 * Strictly linear across the document.
 */
export function findCloseTag(
  html: string,
  tagName: string,
  contentStart: number,
): { start: number; end: number } | null {
  const nameLen = tagName.length;
  const len = html.length;
  let searchFrom = contentStart;
  while (searchFrom < len) {
    const idx = html.indexOf("</", searchFrom);
    if (idx === -1) {
      return null;
    }
    if (matchesAsciiLowerTagAt(html, idx + 2, tagName)) {
      const gt = html.indexOf(">", idx + 2 + nameLen);
      return gt === -1 ? null : { start: idx, end: gt + 1 };
    }
    searchFrom = idx + 2;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Single-pass UTF-8 Buffer HTML preprocessor
// ---------------------------------------------------------------------------

function isPureAsciiAlphaRange(
  buf: Buffer,
  start: number,
  end: number,
): boolean {
  for (let i = start; i < end; i++) {
    if (!isAsciiAlpha(buf[i])) {
      return false;
    }
  }
  return true;
}

function asciiLowerSlice(buf: Buffer, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) {
    const b = buf[i];
    out += String.fromCharCode(b >= 65 && b <= 90 ? b + 32 : b);
  }
  return out;
}

function matchesBufTagBoundary(
  buf: Buffer,
  offset: number,
  lowerTag: string,
): boolean {
  const n = lowerTag.length;
  const after = offset + n;
  if (after >= buf.length || !isTagBoundaryChar(buf[after])) {
    return false;
  }
  for (let i = 0; i < n; i++) {
    const b = buf[offset + i];
    const lower = b >= 65 && b <= 90 ? b + 32 : b;
    if (lower !== lowerTag.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function findBufStartTagEnd(buf: Buffer, start: number): number {
  const len = buf.length;
  let state = 0;
  for (let i = start; i < len; i++) {
    const code = buf[i];
    if (code === 62 /* > */) {
      return i;
    }
    if (state === 0) {
      if (!isAsciiWhitespace(code) && code !== 47) {
        state = 1;
      }
    } else if (state === 1) {
      if (code === 61 /* = */) {
        state = 3;
      } else if (isAsciiWhitespace(code)) {
        state = 2;
      } else if (code === 47 /* / */) {
        state = 0;
      }
    } else if (state === 2) {
      if (code === 61 /* = */) {
        state = 3;
      } else if (code === 47 /* / */) {
        state = 0;
      } else if (!isAsciiWhitespace(code)) {
        state = 1;
      }
    } else if (state === 3) {
      if (isAsciiWhitespace(code)) {
        continue;
      }
      if (code === 34 || code === 39) {
        const closeQuote = buf.indexOf(code, i + 1);
        if (closeQuote === -1) {
          return -1;
        }
        i = closeQuote;
        state = 0;
      } else {
        state = 4;
      }
    } else if (isAsciiWhitespace(code)) {
      state = 0;
    }
  }
  return -1;
}

function findBufCloseTag(
  buf: Buffer,
  tagName: string,
  contentStart: number,
): { start: number; end: number } | null {
  const nameLen = tagName.length;
  const len = buf.length;
  let searchFrom = contentStart;
  while (searchFrom < len) {
    const idx = buf.indexOf(CLOSE_TAG_PREFIX, searchFrom);
    if (idx === -1) {
      return null;
    }
    if (matchesBufTagBoundary(buf, idx + 2, tagName)) {
      const gt = buf.indexOf(62 /* > */, idx + 2 + nameLen);
      return gt === -1 ? null : { start: idx, end: gt + 1 };
    }
    searchFrom = idx + 2;
  }
  return null;
}

/**
 * Finds the closing `</script>` tag while respecting the HTML5 script-data
 * escaped and double-escaped states (so `<!--<script>...</script>` inside a
 * preserved script doesn't prematurely end the element).
 */
function findBufScriptCloseTag(
  buf: Buffer,
  contentStart: number,
): { start: number; end: number } | null {
  const firstClose = findBufCloseTag(buf, "script", contentStart);
  if (!firstClose) {
    return null;
  }
  const relComment = buf
    .subarray(contentStart, firstClose.start)
    .indexOf(COMMENT_START);
  if (relComment === -1) {
    return firstClose;
  }
  const firstComment = contentStart + relComment;

  const len = buf.length;
  let escaped = false;
  let doubleEscaped = false;
  let pos = firstComment;
  // Cache the next `-->` position so a script with many `<` and no `-->`
  // stays strictly O(n) instead of rescanning to EOF on every `<`.
  let nextCommentEnd = buf.indexOf(COMMENT_END, firstComment + 4);

  while (pos < len) {
    const nextLt = buf.indexOf(60 /* < */, pos);
    if (escaped && nextCommentEnd !== -1 && nextCommentEnd < pos) {
      nextCommentEnd = buf.indexOf(COMMENT_END, pos);
    }
    if (
      escaped &&
      nextCommentEnd !== -1 &&
      (nextLt === -1 || nextCommentEnd < nextLt)
    ) {
      escaped = false;
      doubleEscaped = false;
      pos = nextCommentEnd + 3;
      continue;
    }
    if (nextLt === -1) {
      return null;
    }

    if (
      !escaped &&
      nextLt + 3 < len &&
      buf[nextLt + 1] === 33 &&
      buf[nextLt + 2] === 45 &&
      buf[nextLt + 3] === 45
    ) {
      escaped = true;
      pos = nextLt + 4;
      continue;
    }

    if (
      escaped &&
      !doubleEscaped &&
      matchesBufTagBoundary(buf, nextLt + 1, "script")
    ) {
      doubleEscaped = true;
      pos = nextLt + 7;
      continue;
    }

    if (
      nextLt + 1 < len &&
      buf[nextLt + 1] === 47 &&
      matchesBufTagBoundary(buf, nextLt + 2, "script")
    ) {
      if (doubleEscaped) {
        doubleEscaped = false;
        pos = nextLt + 8;
        continue;
      }
      const gt = buf.indexOf(62 /* > */, nextLt + 8);
      return gt === -1 ? null : { start: nextLt, end: gt + 1 };
    }

    pos = nextLt + 1;
  }
  return null;
}

function shouldKeepBufScript(
  buf: Buffer,
  attrStart: number,
  attrEnd: number,
  bodyStart: number,
  bodyEnd: number,
): boolean {
  const attrs =
    attrEnd > attrStart ? buf.toString("latin1", attrStart, attrEnd) : "";
  if (
    PRESERVED_SCRIPT_TYPE_PATTERN.test(attrs) ||
    PRESERVED_SCRIPT_ID_PATTERN.test(attrs)
  ) {
    return true;
  }
  if (SCRIPT_SRC_ATTR_PATTERN.test(attrs)) {
    return false;
  }
  if (bodyEnd <= bodyStart) {
    return false;
  }
  const body = buf.subarray(bodyStart, bodyEnd);
  return PRESERVED_INLINE_SCRIPT_MARKERS.some(
    (marker) => body.indexOf(marker) !== -1,
  );
}

function isDataPrefixAt(buf: Buffer, offset: number, limit: number): boolean {
  return (
    offset + 5 <= limit &&
    (buf[offset] | 32) === 100 && // d
    (buf[offset + 1] | 32) === 97 && // a
    (buf[offset + 2] | 32) === 116 && // t
    (buf[offset + 3] | 32) === 97 && // a
    buf[offset + 4] === 58 // :
  );
}

function isDataBoundaryByte(b: number, isMultiUrl: boolean): boolean {
  if (isAsciiWhitespace(b)) {
    return true;
  }
  if (isMultiUrl) {
    return b === 44; /* , */
  }
  return b === 40 /* ( */ || b === 34 /* " */ || b === 39; /* ' */
}

interface RewriteStats {
  vault: DataUriVault;
  replacedBytes: number;
  replacementCount: number;
  internDataImages: boolean;
}

function findDataUriEnd(
  buf: Buffer,
  start: number,
  valEnd: number,
  context: "single" | "multi" | "strip",
  commaIdx: number,
  isMedia: boolean,
): number {
  if (context === "single" && !isMedia) {
    return valEnd;
  }
  const scanFrom = commaIdx === -1 ? start : commaIdx + 1;
  for (let i = scanFrom; i < valEnd; i++) {
    const b = buf[i];
    if (isAsciiWhitespace(b) || b === 60 || b === 62) {
      return i;
    }
    if (context === "multi") {
      if (commaIdx !== -1 && b === 44 /* , */) {
        return i;
      }
    } else if (b === 34 || b === 39 || b === 41 /* ) */) {
      return i;
    }
  }
  return valEnd;
}

/**
 * Evaluates a `data:` URI starting at `uriStart` inside `[valStart, valEnd)`.
 * Returns the exclusive end of the URI and an optional replacement buffer
 * (`null` means keep `[uriStart, uriEnd)` verbatim).
 */
function rewriteDataUri(
  buf: Buffer,
  uriStart: number,
  valEnd: number,
  context: "single" | "multi" | "strip",
  isLinkHref: boolean,
  stats: RewriteStats,
): { uriEnd: number; replacement: Buffer | null } {
  // Scan header up to `,` (capped at MAX_DATA_URI_HEADER_BYTES).
  const headerLimit = Math.min(valEnd, uriStart + MAX_DATA_URI_HEADER_BYTES);
  let commaIdx = -1;
  let earlyTerm = -1;
  for (let i = uriStart; i < headerLimit; i++) {
    const b = buf[i];
    if (b === 44 /* , */) {
      commaIdx = i;
      break;
    }
    if (
      isAsciiWhitespace(b) ||
      b === 60 ||
      b === 62 ||
      (context === "strip" && (b === 34 || b === 39 || b === 41))
    ) {
      earlyTerm = i;
      break;
    }
  }

  if (commaIdx === -1) {
    // No comma within header limit (either terminated early or abnormally long).
    const headerSlice = buf.toString(
      "latin1",
      uriStart,
      earlyTerm === -1 ? headerLimit : earlyTerm,
    );
    const lower = headerSlice.toLowerCase();
    const isMedia =
      lower.startsWith("data:audio/") || lower.startsWith("data:video/");
    const uriEnd =
      earlyTerm !== -1
        ? earlyTerm
        : findDataUriEnd(buf, uriStart, valEnd, context, -1, isMedia);
    if (isMedia) {
      stats.replacementCount += 1;
      stats.replacedBytes += uriEnd - uriStart;
      return { uriEnd, replacement: ABOUT_BLANK };
    }
    return { uriEnd, replacement: null };
  }

  const header = buf.toString("latin1", uriStart, commaIdx);
  const lower = header.toLowerCase();
  const isMedia =
    lower.startsWith("data:audio/") || lower.startsWith("data:video/");
  const uriEnd = findDataUriEnd(
    buf,
    uriStart,
    valEnd,
    context,
    commaIdx,
    isMedia,
  );
  const uriLen = uriEnd - uriStart;

  if (isMedia) {
    stats.replacementCount += 1;
    stats.replacedBytes += uriLen;
    return { uriEnd, replacement: ABOUT_BLANK };
  }

  if (
    lower.startsWith("data:image/") &&
    context !== "strip" &&
    stats.internDataImages
  ) {
    if (uriLen <= DATA_URI_INTERN_MIN_BYTES) {
      return { uriEnd, replacement: null };
    }
    const afterImage = header.slice("data:image/".length);
    const semi = afterImage.indexOf(";");
    const subtype = semi === -1 ? afterImage : afterImage.slice(0, semi);
    if (!isValidImageSubtype(subtype)) {
      return { uriEnd, replacement: null };
    }
    let isBase64 = false;
    if (semi !== -1) {
      const params = afterImage.slice(semi + 1);
      for (let i = 0; i < params.length; i++) {
        if (!isSafeDataParamByte(params.charCodeAt(i))) {
          return { uriEnd, replacement: null };
        }
      }
      const lowerParams = params.toLowerCase();
      isBase64 = lowerParams === "base64" || lowerParams.endsWith(";base64");
    }

    const allowWs = isBase64 && context === "single";
    let hasWhitespace = false;
    for (let i = commaIdx + 1; i < uriEnd; i++) {
      const b = buf[i];
      if (isBase64) {
        if (!isBase64Byte(b)) {
          if (allowWs && isAsciiWhitespaceByte(b)) {
            hasWhitespace = true;
          } else {
            return { uriEnd, replacement: null };
          }
        }
      } else if (!isSafeNonBase64UriByte(b)) {
        return { uriEnd, replacement: null };
      }
    }

    const placeholder = stats.vault.add(subtype, {
      byteStart: uriStart,
      byteEnd: uriEnd,
      stripWhitespace: isBase64 && hasWhitespace,
    });
    return { uriEnd, replacement: Buffer.from(placeholder, "ascii") };
  }

  // Non-image `data:` URIs, `<link href="data:...">`, and `data:` in `style` /
  // non-image attributes: strip when large (or on `<link href>`).
  if (uriLen > DATA_URI_INTERN_MIN_BYTES || isLinkHref) {
    return { uriEnd, replacement: ABOUT_BLANK };
  }
  return { uriEnd, replacement: null };
}

/**
 * Rewrites attributes inside a non-stripped start tag `[nameEnd, startTagEnd)`
 * in a single pass, appending any modifications directly into `out` and
 * updating `copyFrom`.
 */
function rewriteStartTagAttributes(
  buf: Buffer,
  tagName: string,
  nameEnd: number,
  startTagEnd: number,
  out: Buffer[],
  copyFrom: number,
  stats: RewriteStats,
): number {
  let state = 0; // 0=beforeName, 1=inName, 2=afterName, 3=beforeValue
  let attrNameStart = 0;
  let attrNameEnd = 0;

  for (let i = nameEnd; i < startTagEnd; i++) {
    const code = buf[i];
    if (state === 0) {
      if (!isAsciiWhitespace(code) && code !== 47) {
        attrNameStart = i;
        attrNameEnd = i + 1;
        state = 1;
      }
    } else if (state === 1) {
      if (code === 61 /* = */) {
        state = 3;
      } else if (isAsciiWhitespace(code)) {
        state = 2;
      } else if (code === 47 /* / */) {
        state = 0;
      } else {
        attrNameEnd = i + 1;
      }
    } else if (state === 2) {
      if (code === 61 /* = */) {
        state = 3;
      } else if (code === 47 /* / */) {
        state = 0;
      } else if (!isAsciiWhitespace(code)) {
        attrNameStart = i;
        attrNameEnd = i + 1;
        state = 1;
      }
    } else {
      // state === 3: before attribute value
      if (isAsciiWhitespace(code)) {
        continue;
      }
      let valStart: number;
      let valEnd: number;
      let nextI: number;
      if (code === 34 || code === 39) {
        valStart = i + 1;
        const closeQuote = buf.indexOf(code, valStart);
        valEnd = closeQuote;
        nextI = closeQuote;
      } else {
        valStart = i;
        let p = i + 1;
        while (p < startTagEnd && !isAsciiWhitespace(buf[p])) {
          p++;
        }
        valEnd = p;
        nextI = p - 1;
      }

      const attrNameLen = attrNameEnd - attrNameStart;
      const attrName =
        attrNameLen <= MAX_TAG_NAME_CAPTURE
          ? asciiLowerSlice(buf, attrNameStart, attrNameEnd)
          : "";

      if (tagName === "iframe" && attrName === "srcdoc") {
        if (valEnd > valStart) {
          if (valStart > copyFrom) {
            out.push(buf.subarray(copyFrom, valStart));
          }
          copyFrom = valEnd;
        }
      } else if (valEnd - valStart >= 5) {
        const isMultiUrl = MULTI_URL_INTERN_ATTRS.has(attrName);
        const isSingleUrl =
          !isMultiUrl &&
          (SINGLE_URL_INTERN_ATTRS.has(attrName) ||
            (attrName === "content" && tagName === "meta") ||
            ((attrName === "href" || attrName === "xlink:href") &&
              tagName !== "link"));

        if (isSingleUrl) {
          let p = valStart;
          while (p < valEnd && isAsciiWhitespace(buf[p])) {
            p++;
          }
          if (isDataPrefixAt(buf, p, valEnd)) {
            const { uriEnd, replacement } = rewriteDataUri(
              buf,
              p,
              valEnd,
              "single",
              false,
              stats,
            );
            if (replacement !== null) {
              if (p > copyFrom) {
                out.push(buf.subarray(copyFrom, p));
              }
              out.push(replacement);
              copyFrom = uriEnd;
            }
          }
        } else {
          // MultiUrl (`srcset`, `data-srcset`, `data-lazy-srcset`) or
          // StripDataUri (`style`, `<link href>`, other attributes): scan
          // strictly within `[valStart, valEnd)` on valid token boundaries.
          const isLinkHref = tagName === "link" && attrName === "href";
          const valueSlice = buf.subarray(valStart, valEnd);
          let relSearch = 4;
          let lastUriEnd = -1;
          while (relSearch < valueSlice.length) {
            const relColon = valueSlice.indexOf(58 /* : */, relSearch);
            if (relColon === -1) {
              break;
            }
            const relStart = relColon - 4;
            const dStart = valStart + relStart;
            const hasBoundary =
              relStart === 0
                ? true
                : dStart !== lastUriEnd &&
                  isDataBoundaryByte(valueSlice[relStart - 1], isMultiUrl);
            if (hasBoundary && isDataPrefixAt(buf, dStart, valEnd)) {
              const { uriEnd, replacement } = rewriteDataUri(
                buf,
                dStart,
                valEnd,
                isMultiUrl ? "multi" : "strip",
                isLinkHref,
                stats,
              );
              if (replacement !== null) {
                if (dStart > copyFrom) {
                  out.push(buf.subarray(copyFrom, dStart));
                }
                out.push(replacement);
                copyFrom = uriEnd;
              }
              lastUriEnd = uriEnd;
              relSearch = uriEnd - valStart + 4;
              continue;
            }
            relSearch = relColon + 1;
          }
        }
      }

      i = nextI;
      state = 0;
    }
  }

  return copyFrom;
}

export interface PreprocessOptions {
  stripStyles: boolean;
  stripNonDataScripts: boolean;
  replaceDataUris: boolean;
  internDataImages: boolean;
}

export interface PreprocessHtmlResult {
  htmlContent: string;
  vault: DataUriVault;
  replacedBytes: number;
  replacementCount: number;
  internedCount: number;
  internedBytes: number;
}

/**
 * Single-pass, linear-time, HTML5-tokenizer-aware preprocessor operating directly
 * on a UTF-8 `Buffer` (avoiding V8 UTF-16 `TwoByteString` amplification on raw
 * archives).
 */
export function preprocessHtmlBuffer(
  buf: Buffer,
  opts?: Partial<PreprocessOptions>,
): PreprocessHtmlResult {
  const stripStyles = opts?.stripStyles ?? true;
  const stripNonDataScripts = opts?.stripNonDataScripts ?? true;
  const replaceDataUris = opts?.replaceDataUris ?? true;
  const internDataImages = opts?.internDataImages ?? false;

  const stats: RewriteStats = {
    vault: new DataUriVault(),
    replacedBytes: 0,
    replacementCount: 0,
    internDataImages,
  };

  const len = buf.length;
  if (len === 0 || (!stripStyles && !stripNonDataScripts && !replaceDataUris)) {
    return {
      htmlContent: buf.toString("utf8"),
      vault: stats.vault,
      replacedBytes: 0,
      replacementCount: 0,
      internedCount: 0,
      internedBytes: 0,
    };
  }

  const out: Buffer[] = [];
  let copyFrom = 0;
  let pos = 0;
  let foreignDepth = 0;
  let inSelect = false;

  while (pos < len) {
    const lt = buf.indexOf(60 /* < */, pos);
    if (lt === -1) {
      break;
    }

    // HTML comment: skip verbatim to `-->`
    if (
      lt + 3 < len &&
      buf[lt + 1] === 33 &&
      buf[lt + 2] === 45 &&
      buf[lt + 3] === 45
    ) {
      const commentEnd = buf.indexOf(COMMENT_END, lt + 4);
      if (commentEnd === -1) {
        break;
      }
      pos = commentEnd + 3;
      continue;
    }

    // CDATA section: skip verbatim to `]]>`
    if (
      lt + CDATA_START.length <= len &&
      buf.subarray(lt, lt + CDATA_START.length).equals(CDATA_START)
    ) {
      const cdataEnd = buf.indexOf(CDATA_END, lt + CDATA_START.length);
      if (cdataEnd === -1) {
        break;
      }
      pos = cdataEnd + 3;
      continue;
    }

    // Closing tag: track exiting `<svg>` / `<math>` foreign content and `<select>`.
    if (lt + 2 < len && buf[lt + 1] === 47 && isAsciiAlpha(buf[lt + 2])) {
      let closeNameEnd = lt + 3;
      while (closeNameEnd < len && !isTagBoundaryChar(buf[closeNameEnd])) {
        closeNameEnd++;
      }
      const closeEnd = buf.indexOf(62 /* > */, closeNameEnd);
      if (closeEnd === -1) {
        break;
      }
      if (foreignDepth > 0 || inSelect) {
        const closeNameLen = closeNameEnd - (lt + 2);
        if (
          (closeNameLen === 3 || closeNameLen === 4 || closeNameLen === 6) &&
          isPureAsciiAlphaRange(buf, lt + 2, closeNameEnd)
        ) {
          const closeName = asciiLowerSlice(buf, lt + 2, closeNameEnd);
          if (
            foreignDepth > 0 &&
            (closeName === "svg" || closeName === "math")
          ) {
            foreignDepth--;
          } else if (foreignDepth === 0 && closeName === "select") {
            inSelect = false;
          }
        }
      }
      pos = closeEnd + 1;
      continue;
    }

    // HTML tag names must begin with an ASCII letter (e.g. `<3` is plain text).
    if (lt + 1 >= len || !isAsciiAlpha(buf[lt + 1])) {
      pos = lt + 1;
      continue;
    }

    let nameEnd = lt + 2;
    while (nameEnd < len && !isTagBoundaryChar(buf[nameEnd])) {
      nameEnd++;
    }

    const startTagEnd = findBufStartTagEnd(buf, nameEnd);
    if (startTagEnd === -1) {
      break;
    }

    const nameLen = nameEnd - (lt + 1);
    const tagName =
      nameLen <= MAX_TAG_NAME_CAPTURE &&
      isPureAsciiAlphaRange(buf, lt + 1, nameEnd)
        ? asciiLowerSlice(buf, lt + 1, nameEnd)
        : "";
    const isSelfClosing = buf[startTagEnd - 1] === 47; /* / */

    if (tagName === "svg" || tagName === "math") {
      if (!isSelfClosing) {
        foreignDepth++;
      }
      if (replaceDataUris) {
        copyFrom = rewriteStartTagAttributes(
          buf,
          tagName,
          nameEnd,
          startTagEnd,
          out,
          copyFrom,
          stats,
        );
      }
      pos = startTagEnd + 1;
      continue;
    }

    if (tagName === "plaintext") {
      break;
    }

    if (foreignDepth === 0 && tagName === "select") {
      inSelect = !inSelect;
      if (replaceDataUris) {
        copyFrom = rewriteStartTagAttributes(
          buf,
          tagName,
          nameEnd,
          startTagEnd,
          out,
          copyFrom,
          stats,
        );
      }
      pos = startTagEnd + 1;
      continue;
    }
    if (
      inSelect &&
      foreignDepth === 0 &&
      (tagName === "input" || tagName === "keygen" || tagName === "textarea")
    ) {
      inSelect = false;
    }

    const isStyle = tagName === "style";
    const isScript = tagName === "script";
    if (isStyle && inSelect && foreignDepth === 0) {
      // HTML5 "in select" insertion mode ignores `<style>` start tags instead
      // of switching to raw-text mode.
      pos = startTagEnd + 1;
      continue;
    }

    if (!isStyle && !isScript && !RAW_TEXT_SKIP_TAGS.has(tagName)) {
      if (replaceDataUris) {
        copyFrom = rewriteStartTagAttributes(
          buf,
          tagName,
          nameEnd,
          startTagEnd,
          out,
          copyFrom,
          stats,
        );
      }
      pos = startTagEnd + 1;
      continue;
    }

    // In foreign content (`<svg>` / `<math>`), self-closing `<style/>` or
    // `<script/>` closes immediately with no matching end tag.
    if (foreignDepth > 0 && isSelfClosing) {
      let shouldStrip = false;
      if (isStyle && stripStyles) {
        shouldStrip = true;
      } else if (isScript && stripNonDataScripts) {
        shouldStrip = !shouldKeepBufScript(buf, nameEnd, startTagEnd - 1, 0, 0);
      }
      if (shouldStrip) {
        if (lt > copyFrom) {
          out.push(buf.subarray(copyFrom, lt));
        }
        copyFrom = startTagEnd + 1;
      }
      pos = startTagEnd + 1;
      continue;
    }

    const contentStart = startTagEnd + 1;
    const closeTag = isScript
      ? findBufScriptCloseTag(buf, contentStart)
      : findBufCloseTag(buf, tagName, contentStart);
    if (!closeTag) {
      // Unclosed raw-text element: stop stripping so we stay O(n) and never
      // delete trailing content.
      break;
    }

    let shouldStrip = false;
    if (isStyle && stripStyles) {
      shouldStrip = true;
    } else if (isScript && stripNonDataScripts) {
      shouldStrip = !shouldKeepBufScript(
        buf,
        nameEnd,
        startTagEnd,
        contentStart,
        closeTag.start,
      );
    }

    if (shouldStrip) {
      if (lt > copyFrom) {
        out.push(buf.subarray(copyFrom, lt));
      }
      copyFrom = closeTag.end;
    } else if (replaceDataUris && !isStyle && !isScript) {
      // Rewrite attributes (e.g. `<iframe srcdoc>` / `<iframe src="data:...">`)
      // on kept raw-text elements while skipping their raw-text body verbatim.
      copyFrom = rewriteStartTagAttributes(
        buf,
        tagName,
        nameEnd,
        startTagEnd,
        out,
        copyFrom,
        stats,
      );
    }
    pos = closeTag.end;
  }

  let htmlContent: string;
  if (copyFrom === 0 && out.length === 0) {
    htmlContent = buf.toString("utf8");
  } else {
    if (copyFrom < len) {
      out.push(buf.subarray(copyFrom));
    }
    htmlContent = Buffer.concat(out).toString("utf8");
  }

  return {
    htmlContent,
    vault: stats.vault,
    replacedBytes: stats.replacedBytes,
    replacementCount: stats.replacementCount,
    internedCount: stats.vault.size,
    internedBytes: stats.vault.totalInternedBytes,
  };
}

/**
 * Reads an HTML file as an off-heap UTF-8 `Buffer`, strips `<style>`, non-data
 * `<script>`, `<iframe srcdoc>`, and non-image `data:` URIs, and interns large
 * `data:image/...` URIs into a disk-backed `DataUriVault`.
 *
 * The raw `Buffer` is released as soon as preprocessing finishes, before
 * `extractMetadata`, `linkedom`, Defuddle, or JSDOM/DOMPurify run.
 */
export async function preprocessHtmlFile(
  filePath: string,
  opts?: { internDataImages?: boolean },
): Promise<PreprocessHtmlResult> {
  const rawBuf = await readFile(filePath);
  return preprocessHtmlBuffer(rawBuf, {
    stripStyles: true,
    stripNonDataScripts: true,
    replaceDataUris: true,
    internDataImages: opts?.internDataImages ?? true,
  });
}

/**
 * Linear-time, HTML-tokenizer-aware stripper for `<style>` and non-data
 * `<script>` elements.
 */
export function stripHtmlElements(
  html: string,
  opts: { stripStyles: boolean; stripNonDataScripts: boolean },
): string {
  if ((!opts.stripStyles && !opts.stripNonDataScripts) || html.length === 0) {
    return html;
  }
  return preprocessHtmlBuffer(Buffer.from(html, "utf8"), {
    stripStyles: opts.stripStyles,
    stripNonDataScripts: opts.stripNonDataScripts,
    replaceDataUris: false,
    internDataImages: false,
  }).htmlContent;
}

/**
 * Prepares an in-memory copy of HTML for metadata and content extraction:
 * - Replaces embedded `data:audio/`, `data:video/`, and non-content `data:`
 *   URIs (from full-page archives) to avoid DOM memory amplification.
 * - Strips `<style>` blocks (including the adblocker's cosmetic filter sheet),
 *   `<iframe srcdoc>`, and non-data `<script>` blocks, while preserving
 *   JSON-LD, JSON data, math, and site-extractor scripts needed by the metadata
 *   rules and Defuddle.
 *
 * The original HTML file on disk remains untouched for full-page archival.
 */
export function preprocessHtmlForMetadata(htmlContent: string): {
  htmlContent: string;
  replacedBytes: number;
  replacementCount: number;
} {
  if (htmlContent.length === 0) {
    return { htmlContent, replacedBytes: 0, replacementCount: 0 };
  }
  const result = preprocessHtmlBuffer(Buffer.from(htmlContent, "utf8"), {
    stripStyles: true,
    stripNonDataScripts: true,
    replaceDataUris: true,
    internDataImages: false,
  });
  return {
    htmlContent: result.htmlContent,
    replacedBytes: result.replacedBytes,
    replacementCount: result.replacementCount,
  };
}

/**
 * Strips `<style>` blocks and non-data `<script>` blocks before constructing a
 * DOM tree.
 */
export function stripNonContentMarkupForDom(htmlContent: string): string {
  return stripHtmlElements(htmlContent, {
    stripStyles: true,
    stripNonDataScripts: true,
  });
}
