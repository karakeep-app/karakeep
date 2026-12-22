import { open } from "node:fs/promises";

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
const PRESERVED_SCRIPT_TYPE_VALUE_PATTERN =
  /^\s*(?:application\/(?:ld\+)?json(?:\s*;.*)?|math\/.*)\s*$/i;

// `#initial-state`: Mastodon. `#preloads-json`: Substack.
const PRESERVED_SCRIPT_ID_VALUE_PATTERN = /^(?:initial-state|preloads-json)$/i;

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
const MAX_INLINE_MARKER_LEN = Math.max(
  ...PRESERVED_INLINE_SCRIPT_MARKERS.map((m) => m.length),
);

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
const ABOUT_BLANK = Buffer.from("about:blank", "ascii");
const EMPTY_BUF = Buffer.alloc(0);

const FILE_STREAM_CHUNK_BYTES = 512 * 1024;
const STAGE_BUF_BYTES = 64 * 1024;
const MAX_TAG_NAME_CAPTURE = 32;
const MAX_ATTR_NAME_CAPTURE = 32;
const MAX_SCRIPT_ATTR_VAL_CAPTURE = 128;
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
// Streaming UTF-8 HTML preprocessor
// ---------------------------------------------------------------------------

function matchesAsciiLowerBuf(
  buf: Buffer,
  offset: number,
  lowerAscii: string,
): boolean {
  const n = lowerAscii.length;
  if (offset + n > buf.length) {
    return false;
  }
  for (let i = 0; i < n; i++) {
    const b = buf[offset + i];
    const lower = b >= 65 && b <= 90 ? b + 32 : b;
    if (lower !== lowerAscii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function matchesBufTagBoundary(
  buf: Buffer,
  offset: number,
  lowerTag: string,
): boolean {
  const after = offset + lowerTag.length;
  if (after >= buf.length || !isTagBoundaryChar(buf[after])) {
    return false;
  }
  return matchesAsciiLowerBuf(buf, offset, lowerTag);
}

function asciiLowerSlice(buf: Buffer, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) {
    const b = buf[i];
    out += String.fromCharCode(b >= 65 && b <= 90 ? b + 32 : b);
  }
  return out;
}

function isDataPrefixAt(buf: Buffer, offset: number): boolean {
  return (
    offset + 5 <= buf.length &&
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

type OutputSegment = Buffer | { copyStart: number; copyEnd: number };

const enum Mode {
  Normal = 0,
  Comment = 1,
  Cdata = 2,
  Plaintext = 3,
  RawKeep = 4,
  RawStrip = 5,
  ScriptScan = 6,
  StartTagAttrs = 7,
  AttrValue = 8,
  DataUri = 9,
}

const enum AttrKind {
  PassThrough = 0,
  DropValue = 1,
  SingleUrl = 2,
  MultiUrl = 3,
  StripDataUri = 4,
  ScriptMeta = 5,
}

const enum DataUriContext {
  SingleUrl = 0,
  MultiUrl = 1,
  Strip = 2,
}

const enum DataUriAction {
  Pending = 0,
  ReplaceMedia = 1,
  StripIfLarge = 2,
  InternImage = 3,
  KeepVerbatim = 4,
}

export interface StreamPreprocessOptions {
  stripStyles: boolean;
  stripNonDataScripts: boolean;
  replaceDataUris: boolean;
  internDataImages: boolean;
}

/**
 * Single-pass, linear-time, HTML5-tokenizer-aware UTF-8 byte scanner.
 *
 * Operates on arbitrary chunk sizes with O(1) memory for stripped `<style>`
 * blocks, dropped `<script>` blocks, `<iframe srcdoc>`, non-image `data:` URIs,
 * and interned `data:image/...` URIs.
 *
 * Kept ranges that crossed a chunk boundary are recorded as `{ copyStart, copyEnd }`
 * descriptors resolved after scanning, keeping the hot state machine 100%
 * synchronous and shared between file-streaming and in-memory callers.
 */
class HtmlStreamScanner {
  private readonly opts: StreamPreprocessOptions;
  readonly vault: DataUriVault;
  replacedBytes = 0;
  replacementCount = 0;

  // Output staging
  private readonly segments: OutputSegment[] = [];
  private stageBuf: Buffer = Buffer.allocUnsafe(STAGE_BUF_BYTES);
  private stageLen = 0;

  // Chunk carry-over
  private carry: Buffer = EMPTY_BUF;
  private totalBytesProcessed = 0;

  // HTML tokenizer state
  private mode: Mode = Mode.Normal;
  private foreignDepth = 0;
  private inSelect = false;

  // Raw-text / script state
  private rawTagName = "";
  private rawTagFileStart = 0;
  private rawClosingTagPending = false;
  private scriptEscaped = false;
  private scriptDoubleEscaped = false;
  private scriptMarkerMatched = false;
  private markerTail: Buffer = EMPTY_BUF;

  // Start-tag attribute state
  private currentTagName = "";
  private isDeferredTag = false;
  private tagFileStart = 0;
  // 0=beforeAttrName, 1=inAttrName, 2=afterAttrName, 3=beforeAttrValue
  private tagAttrState = 0;
  private lastByteWasSlash = false;
  private currentAttrName = "";
  private attrNameTruncated = false;
  private scriptHasPreservedType = false;
  private scriptHasPreservedId = false;
  private scriptHasSrc = false;

  // Attribute-value state
  private attrQuote = 0; // 0=unquoted, 34=", 39='
  private attrKind: AttrKind = AttrKind.PassThrough;
  private attrValueStarted = false;
  private attrPrevWasDataBoundary = true;
  private scriptAttrValBuf = "";
  private scriptAttrValTruncated = false;

  // Data-URI state
  private dataUriFileStart = 0;
  private dataUriContext: DataUriContext = DataUriContext.Strip;
  private dataUriAction: DataUriAction = DataUriAction.Pending;
  private dataUriHeader = "";
  private dataUriInHeader = true;
  private dataUriSubtype = "";
  private dataUriIsBase64 = false;
  private dataUriPayloadValid = true;
  private dataUriHasWhitespace = false;

  constructor(opts: StreamPreprocessOptions, vault?: DataUriVault) {
    this.opts = opts;
    this.vault = vault ?? new DataUriVault();
  }

  private flushStage(): void {
    if (this.stageLen > 0) {
      this.segments.push(Buffer.from(this.stageBuf.subarray(0, this.stageLen)));
      this.stageLen = 0;
    }
  }

  private emitBytes(buf: Buffer, start = 0, end = buf.length): void {
    const len = end - start;
    if (len <= 0) {
      return;
    }
    if (len >= STAGE_BUF_BYTES) {
      this.flushStage();
      this.segments.push(Buffer.from(buf.subarray(start, end)));
      return;
    }
    if (this.stageLen + len > STAGE_BUF_BYTES) {
      this.flushStage();
    }
    buf.copy(this.stageBuf, this.stageLen, start, end);
    this.stageLen += len;
  }

  private emitByte(b: number): void {
    if (this.stageLen >= STAGE_BUF_BYTES) {
      this.flushStage();
    }
    this.stageBuf[this.stageLen++] = b;
  }

  private emitAscii(str: string): void {
    const len = str.length;
    if (len === 0) {
      return;
    }
    if (len >= STAGE_BUF_BYTES) {
      this.flushStage();
      this.segments.push(Buffer.from(str, "ascii"));
      return;
    }
    if (this.stageLen + len > STAGE_BUF_BYTES) {
      this.flushStage();
    }
    this.stageBuf.write(str, this.stageLen, len, "ascii");
    this.stageLen += len;
  }

  private emitFileRange(
    fileStart: number,
    fileEnd: number,
    currentBuf: Buffer,
    currentBufFileStart: number,
  ): void {
    if (fileEnd <= fileStart) {
      return;
    }
    if (
      fileStart >= currentBufFileStart &&
      fileEnd <= currentBufFileStart + currentBuf.length
    ) {
      this.emitBytes(
        currentBuf,
        fileStart - currentBufFileStart,
        fileEnd - currentBufFileStart,
      );
      return;
    }
    this.flushStage();
    this.segments.push({ copyStart: fileStart, copyEnd: fileEnd });
  }

  private scanInlineScriptMarkers(
    buf: Buffer,
    start: number,
    end: number,
  ): void {
    if (this.scriptMarkerMatched || end <= start) {
      return;
    }
    const slice = buf.subarray(start, end);
    const checkBuf =
      this.markerTail.length > 0
        ? Buffer.concat([this.markerTail, slice])
        : slice;
    for (const marker of PRESERVED_INLINE_SCRIPT_MARKERS) {
      if (checkBuf.indexOf(marker) !== -1) {
        this.scriptMarkerMatched = true;
        this.markerTail = EMPTY_BUF;
        return;
      }
    }
    const keepLen = Math.min(MAX_INLINE_MARKER_LEN - 1, checkBuf.length);
    this.markerTail = Buffer.from(checkBuf.subarray(checkBuf.length - keepLen));
  }

  push(chunk: Buffer): void {
    if (chunk.length === 0) {
      return;
    }
    this.processBuffer(chunk, false);
  }

  finish(): OutputSegment[] {
    this.processBuffer(EMPTY_BUF, true);
    this.flushStage();
    return this.segments;
  }

  private processBuffer(incoming: Buffer, eof: boolean): void {
    const bufFileStart = this.totalBytesProcessed - this.carry.length;
    const buf =
      this.carry.length > 0
        ? incoming.length > 0
          ? Buffer.concat([this.carry, incoming])
          : this.carry
        : incoming;
    this.totalBytesProcessed += incoming.length;
    this.carry = EMPTY_BUF;

    const len = buf.length;
    let pos = 0;

    const setCarry = (from: number) => {
      if (from < len) {
        this.carry = Buffer.from(buf.subarray(from));
      }
      pos = len;
    };

    while (pos < len) {
      switch (this.mode) {
        case Mode.Plaintext: {
          this.emitBytes(buf, pos, len);
          pos = len;
          break;
        }

        case Mode.Normal: {
          const lt = buf.indexOf(60 /* < */, pos);
          if (lt === -1) {
            this.emitBytes(buf, pos, len);
            pos = len;
            break;
          }
          if (lt > pos) {
            this.emitBytes(buf, pos, lt);
          }
          pos = lt;

          if (lt + 1 >= len) {
            if (!eof) {
              setCarry(lt);
              break;
            }
            this.emitByte(60);
            pos = len;
            break;
          }

          const b1 = buf[lt + 1];

          // Comment `<!--` or CDATA `<![CDATA[` or doctype/declaration
          if (b1 === 33 /* ! */) {
            if (lt + 3 < len && buf[lt + 2] === 45 && buf[lt + 3] === 45) {
              this.emitBytes(buf, lt, lt + 4);
              pos = lt + 4;
              this.mode = Mode.Comment;
              break;
            }
            if (
              lt + CDATA_START.length <= len &&
              buf.subarray(lt, lt + CDATA_START.length).equals(CDATA_START)
            ) {
              this.emitBytes(buf, lt, lt + CDATA_START.length);
              pos = lt + CDATA_START.length;
              this.mode = Mode.Cdata;
              break;
            }
            if (!eof && len - lt < CDATA_START.length) {
              // Check whether the remaining bytes could still be a prefix of
              // `<!--` or `<![CDATA[`.
              const avail = len - lt;
              const couldBeComment =
                avail < 4 && (avail < 3 || buf[lt + 2] === 45);
              let couldBeCdata = true;
              for (let k = 0; k < avail; k++) {
                if (buf[lt + k] !== CDATA_START[k]) {
                  couldBeCdata = false;
                  break;
                }
              }
              if (couldBeComment || couldBeCdata) {
                setCarry(lt);
                break;
              }
            }
            this.emitByte(60);
            pos = lt + 1;
            break;
          }

          // Closing tag `</...>`
          if (b1 === 47 /* / */) {
            if (lt + 2 >= len) {
              if (!eof) {
                setCarry(lt);
                break;
              }
              this.emitBytes(buf, lt, len);
              pos = len;
              break;
            }
            if (!isAsciiAlpha(buf[lt + 2])) {
              this.emitBytes(buf, lt, lt + 2);
              pos = lt + 2;
              break;
            }
            let closeNameEnd = lt + 3;
            while (
              closeNameEnd < len &&
              !isTagBoundaryChar(buf[closeNameEnd])
            ) {
              closeNameEnd++;
            }
            if (closeNameEnd === len && !eof) {
              if (len - lt < 64) {
                setCarry(lt);
                break;
              }
              // Absurdly long closing tag name: emit and move on.
              this.emitBytes(buf, lt, len);
              pos = len;
              break;
            }
            const closeEnd = buf.indexOf(62 /* > */, closeNameEnd);
            if (closeEnd === -1) {
              if (!eof && len - lt < 256) {
                setCarry(lt);
                break;
              }
              // Unclosed closing tag: emit verbatim.
              this.emitBytes(buf, lt, len);
              pos = len;
              break;
            }
            if (this.foreignDepth > 0 || this.inSelect) {
              const closeNameLen = closeNameEnd - (lt + 2);
              if (
                (closeNameLen === 3 ||
                  closeNameLen === 4 ||
                  closeNameLen === 6) &&
                isPureAsciiAlphaRange(buf, lt + 2, closeNameEnd)
              ) {
                const closeName = asciiLowerSlice(buf, lt + 2, closeNameEnd);
                if (
                  this.foreignDepth > 0 &&
                  (closeName === "svg" || closeName === "math")
                ) {
                  this.foreignDepth--;
                } else if (this.foreignDepth === 0 && closeName === "select") {
                  this.inSelect = false;
                }
              }
            }
            this.emitBytes(buf, lt, closeEnd + 1);
            pos = closeEnd + 1;
            break;
          }

          // Start tag `<tagName...`
          if (!isAsciiAlpha(b1)) {
            this.emitByte(60);
            pos = lt + 1;
            break;
          }

          let nameEnd = lt + 2;
          while (nameEnd < len && !isTagBoundaryChar(buf[nameEnd])) {
            nameEnd++;
          }
          if (nameEnd === len && !eof) {
            if (len - lt < MAX_TAG_NAME_CAPTURE + 2) {
              setCarry(lt);
              break;
            }
            // Very long custom tag name — not tracked; emit prefix and continue.
            this.emitBytes(buf, lt, nameEnd);
            this.currentTagName = "";
            this.isDeferredTag = false;
            this.tagFileStart = bufFileStart + lt;
            this.tagAttrState = 0;
            this.lastByteWasSlash = false;
            pos = nameEnd;
            this.mode = Mode.StartTagAttrs;
            break;
          }
          if (nameEnd === len && eof) {
            // Unclosed start tag at EOF.
            this.emitBytes(buf, lt, len);
            pos = len;
            break;
          }

          const nameLen = nameEnd - (lt + 1);
          const tagName =
            nameLen <= MAX_TAG_NAME_CAPTURE &&
            isPureAsciiAlphaRange(buf, lt + 1, nameEnd)
              ? asciiLowerSlice(buf, lt + 1, nameEnd)
              : "";

          const isDeferredStyle =
            tagName === "style" &&
            this.opts.stripStyles &&
            !(this.inSelect && this.foreignDepth === 0);
          const isDeferredScript =
            tagName === "script" && this.opts.stripNonDataScripts;

          this.currentTagName = tagName;
          this.isDeferredTag = isDeferredStyle || isDeferredScript;
          this.tagFileStart = bufFileStart + lt;
          this.tagAttrState = 0;
          this.lastByteWasSlash = false;
          this.currentAttrName = "";
          this.attrNameTruncated = false;
          this.scriptHasPreservedType = false;
          this.scriptHasPreservedId = false;
          this.scriptHasSrc = false;

          if (!this.isDeferredTag) {
            this.emitBytes(buf, lt, nameEnd);
          }
          pos = nameEnd;
          this.mode = Mode.StartTagAttrs;
          break;
        }

        case Mode.Comment: {
          const endIdx = buf.indexOf(COMMENT_END, pos);
          if (endIdx !== -1) {
            this.emitBytes(buf, pos, endIdx + 3);
            pos = endIdx + 3;
            this.mode = Mode.Normal;
          } else if (eof) {
            this.emitBytes(buf, pos, len);
            pos = len;
          } else {
            const keepFrom = Math.max(pos, len - 2);
            this.emitBytes(buf, pos, keepFrom);
            setCarry(keepFrom);
          }
          break;
        }

        case Mode.Cdata: {
          const endIdx = buf.indexOf(CDATA_END, pos);
          if (endIdx !== -1) {
            this.emitBytes(buf, pos, endIdx + 3);
            pos = endIdx + 3;
            this.mode = Mode.Normal;
          } else if (eof) {
            this.emitBytes(buf, pos, len);
            pos = len;
          } else {
            const keepFrom = Math.max(pos, len - 2);
            this.emitBytes(buf, pos, keepFrom);
            setCarry(keepFrom);
          }
          break;
        }

        case Mode.RawKeep:
        case Mode.RawStrip:
        case Mode.ScriptScan: {
          pos = this.scanRawText(buf, bufFileStart, pos, len, eof);
          if (pos === -1) {
            // scanRawText already populated carry and finished this chunk.
            pos = len;
          }
          break;
        }

        case Mode.StartTagAttrs: {
          pos = this.scanStartTagAttrs(buf, bufFileStart, pos, len, eof);
          if (pos === -1) {
            pos = len;
          }
          break;
        }

        case Mode.AttrValue: {
          pos = this.scanAttrValue(buf, bufFileStart, pos, len, eof);
          if (pos === -1) {
            pos = len;
          }
          break;
        }

        case Mode.DataUri: {
          pos = this.scanDataUri(buf, bufFileStart, pos, len, eof);
          if (pos === -1) {
            pos = len;
          }
          break;
        }
      }
    }

    if (eof) {
      // Handle any open deferred / raw-text / data-URI states at EOF so
      // unclosed tags never drop trailing content.
      if (this.mode === Mode.RawStrip || this.mode === Mode.ScriptScan) {
        this.emitFileRange(
          this.rawTagFileStart,
          this.totalBytesProcessed,
          buf,
          bufFileStart,
        );
      } else if (
        (this.mode === Mode.StartTagAttrs || this.mode === Mode.AttrValue) &&
        this.isDeferredTag
      ) {
        this.emitFileRange(
          this.tagFileStart,
          this.totalBytesProcessed,
          buf,
          bufFileStart,
        );
      } else if (this.mode === Mode.DataUri) {
        this.finishDataUri(this.totalBytesProcessed, buf, bufFileStart);
      }
    }
  }

  /**
   * Scans raw-text element body (for RawKeep, RawStrip, ScriptScan).
   * Returns next `pos`, or -1 when a tail was carried over to the next chunk.
   */
  private scanRawText(
    buf: Buffer,
    bufFileStart: number,
    startPos: number,
    len: number,
    eof: boolean,
  ): number {
    const tagName = this.rawTagName;
    const isScript = tagName === "script";
    const isKeep = this.mode === Mode.RawKeep;
    const isScriptScan = this.mode === Mode.ScriptScan;
    const minTail = isScript ? 12 : tagName.length + 4;

    if (this.rawClosingTagPending) {
      const gt = buf.indexOf(62 /* > */, startPos);
      if (gt === -1) {
        if (isKeep) {
          this.emitBytes(buf, startPos, len);
        }
        return len;
      }
      if (isKeep) {
        this.emitBytes(buf, startPos, gt + 1);
      } else if (isScriptScan && this.scriptMarkerMatched) {
        this.emitFileRange(
          this.rawTagFileStart,
          bufFileStart + gt + 1,
          buf,
          bufFileStart,
        );
      }
      this.rawClosingTagPending = false;
      this.mode = Mode.Normal;
      return gt + 1;
    }

    if (!isScript) {
      let searchFrom = startPos;
      while (searchFrom < len) {
        const idx = buf.indexOf(60 /* < */, searchFrom);
        if (idx === -1) {
          if (isKeep) {
            this.emitBytes(buf, startPos, len);
          }
          return len;
        }
        if (idx + 1 >= len) {
          if (!eof) {
            if (isKeep) {
              this.emitBytes(buf, startPos, idx);
            }
            this.carry = Buffer.from(buf.subarray(idx));
            return -1;
          }
          if (isKeep) {
            this.emitBytes(buf, startPos, len);
          }
          return len;
        }
        if (buf[idx + 1] !== 47 /* / */) {
          searchFrom = idx + 1;
          continue;
        }
        const needEnd = idx + 2 + tagName.length + 1;
        if (needEnd > len) {
          if (!eof) {
            if (isKeep) {
              this.emitBytes(buf, startPos, idx);
            }
            this.carry = Buffer.from(buf.subarray(idx));
            return -1;
          }
          if (isKeep) {
            this.emitBytes(buf, startPos, len);
          }
          return len;
        }
        if (matchesBufTagBoundary(buf, idx + 2, tagName)) {
          const gt = buf.indexOf(62 /* > */, idx + 2 + tagName.length);
          if (gt === -1) {
            if (isKeep) {
              this.emitBytes(buf, startPos, len);
            }
            if (!eof) {
              this.rawClosingTagPending = true;
            }
            return len;
          }
          if (isKeep) {
            this.emitBytes(buf, startPos, gt + 1);
          }
          this.mode = Mode.Normal;
          return gt + 1;
        }
        searchFrom = idx + 2;
      }
      if (isKeep) {
        this.emitBytes(buf, startPos, len);
      }
      return len;
    }

    // Script raw-text scan (tracks HTML5 script-data escaped and double-escaped
    // states so `<!--<script></script>` inside a script doesn't end it early).
    let pos = startPos;
    let nextCommentEnd = this.scriptEscaped
      ? buf.indexOf(COMMENT_END, pos)
      : -1;

    while (pos < len) {
      if (this.scriptEscaped && nextCommentEnd !== -1 && nextCommentEnd < pos) {
        nextCommentEnd = buf.indexOf(COMMENT_END, pos);
      }
      const nextLt = buf.indexOf(60 /* < */, pos);

      if (
        this.scriptEscaped &&
        nextCommentEnd !== -1 &&
        (nextLt === -1 || nextCommentEnd < nextLt)
      ) {
        this.scriptEscaped = false;
        this.scriptDoubleEscaped = false;
        pos = nextCommentEnd + 3;
        continue;
      }

      if (nextLt === -1) {
        if (eof) {
          if (isKeep) {
            this.emitBytes(buf, startPos, len);
          } else if (isScriptScan) {
            this.scanInlineScriptMarkers(buf, startPos, len);
          }
          return len;
        }
        // Carry at most 2 bytes when escaped (in case `-->` is split).
        const keepFrom = this.scriptEscaped ? Math.max(pos, len - 2) : len;
        if (isKeep) {
          this.emitBytes(buf, startPos, keepFrom);
        } else if (isScriptScan) {
          this.scanInlineScriptMarkers(buf, startPos, keepFrom);
        }
        if (keepFrom < len) {
          this.carry = Buffer.from(buf.subarray(keepFrom));
          return -1;
        }
        return len;
      }

      // If close to end of chunk and not EOF, carry from `nextLt` so
      // `<!--`, `<script`, or `</script>` split across chunks is intact.
      if (!eof && len - nextLt < minTail) {
        if (isKeep) {
          this.emitBytes(buf, startPos, nextLt);
        } else if (isScriptScan) {
          this.scanInlineScriptMarkers(buf, startPos, nextLt);
        }
        this.carry = Buffer.from(buf.subarray(nextLt));
        return -1;
      }

      // `<!--` enters script escaped state
      if (
        !this.scriptEscaped &&
        nextLt + 3 < len &&
        buf[nextLt + 1] === 33 &&
        buf[nextLt + 2] === 45 &&
        buf[nextLt + 3] === 45
      ) {
        this.scriptEscaped = true;
        pos = nextLt + 4;
        nextCommentEnd = buf.indexOf(COMMENT_END, pos);
        continue;
      }

      // `<script` inside escaped state enters double-escaped state
      if (
        this.scriptEscaped &&
        !this.scriptDoubleEscaped &&
        matchesBufTagBoundary(buf, nextLt + 1, "script")
      ) {
        this.scriptDoubleEscaped = true;
        pos = nextLt + 7;
        continue;
      }

      // `</script`
      if (
        nextLt + 1 < len &&
        buf[nextLt + 1] === 47 &&
        matchesBufTagBoundary(buf, nextLt + 2, "script")
      ) {
        if (this.scriptDoubleEscaped) {
          this.scriptDoubleEscaped = false;
          pos = nextLt + 8;
          continue;
        }
        const gt = buf.indexOf(62 /* > */, nextLt + 8);
        if (gt === -1) {
          if (isKeep) {
            this.emitBytes(buf, startPos, len);
          } else if (isScriptScan) {
            this.scanInlineScriptMarkers(buf, startPos, nextLt);
          }
          if (!eof) {
            this.rawClosingTagPending = true;
          }
          return len;
        }
        if (isKeep) {
          this.emitBytes(buf, startPos, gt + 1);
        } else if (isScriptScan) {
          this.scanInlineScriptMarkers(buf, startPos, nextLt);
          if (this.scriptMarkerMatched) {
            this.emitFileRange(
              this.rawTagFileStart,
              bufFileStart + gt + 1,
              buf,
              bufFileStart,
            );
          }
        }
        this.mode = Mode.Normal;
        return gt + 1;
      }

      pos = nextLt + 1;
    }

    if (isKeep) {
      this.emitBytes(buf, startPos, len);
    } else if (isScriptScan) {
      this.scanInlineScriptMarkers(buf, startPos, len);
    }
    return len;
  }

  private finalizeAttrName(): void {
    if (
      this.isDeferredTag &&
      this.currentTagName === "script" &&
      !this.attrNameTruncated &&
      this.currentAttrName === "src"
    ) {
      this.scriptHasSrc = true;
    }
  }

  private scanStartTagAttrs(
    buf: Buffer,
    bufFileStart: number,
    startPos: number,
    len: number,
    _eof: boolean,
  ): number {
    let i = startPos;
    let emitFrom = startPos;

    while (i < len) {
      const code = buf[i];
      if (code === 62 /* > */) {
        if (this.tagAttrState === 1) {
          this.finalizeAttrName();
        }
        if (!this.isDeferredTag) {
          this.emitBytes(buf, emitFrom, i + 1);
        }
        this.onStartTagEnd(buf, bufFileStart, i);
        return i + 1;
      }

      const prevSlash = code === 47;

      if (this.tagAttrState === 0) {
        // Before attribute name
        if (!isAsciiWhitespace(code) && code !== 47) {
          this.tagAttrState = 1;
          this.currentAttrName = String.fromCharCode(
            code >= 65 && code <= 90 ? code + 32 : code,
          );
          this.attrNameTruncated = false;
        }
      } else if (this.tagAttrState === 1) {
        // Inside attribute name
        if (code === 61 /* = */) {
          this.finalizeAttrName();
          this.tagAttrState = 3;
        } else if (isAsciiWhitespace(code)) {
          this.finalizeAttrName();
          this.tagAttrState = 2;
        } else if (code === 47 /* / */) {
          this.finalizeAttrName();
          this.tagAttrState = 0;
        } else if (!this.attrNameTruncated) {
          if (this.currentAttrName.length < MAX_ATTR_NAME_CAPTURE) {
            this.currentAttrName += String.fromCharCode(
              code >= 65 && code <= 90 ? code + 32 : code,
            );
          } else {
            this.attrNameTruncated = true;
          }
        }
      } else if (this.tagAttrState === 2) {
        // After attribute name
        if (code === 61 /* = */) {
          this.tagAttrState = 3;
        } else if (code === 47 /* / */) {
          this.tagAttrState = 0;
        } else if (!isAsciiWhitespace(code)) {
          this.tagAttrState = 1;
          this.currentAttrName = String.fromCharCode(
            code >= 65 && code <= 90 ? code + 32 : code,
          );
          this.attrNameTruncated = false;
        }
      } else {
        // state === 3: before attribute value
        if (!isAsciiWhitespace(code)) {
          const isQuoted = code === 34 || code === 39;
          this.attrQuote = isQuoted ? code : 0;
          this.attrValueStarted = false;
          this.attrPrevWasDataBoundary = true;
          this.scriptAttrValBuf = "";
          this.scriptAttrValTruncated = false;

          if (this.isDeferredTag) {
            this.attrKind =
              this.currentTagName === "script" &&
              !this.attrNameTruncated &&
              (this.currentAttrName === "type" || this.currentAttrName === "id")
                ? AttrKind.ScriptMeta
                : AttrKind.DropValue;
          } else {
            const attr = this.attrNameTruncated ? "" : this.currentAttrName;
            if (
              this.opts.replaceDataUris &&
              this.currentTagName === "iframe" &&
              attr === "srcdoc"
            ) {
              this.attrKind = AttrKind.DropValue;
            } else if (!this.opts.replaceDataUris) {
              this.attrKind = AttrKind.PassThrough;
            } else if (MULTI_URL_INTERN_ATTRS.has(attr)) {
              this.attrKind = AttrKind.MultiUrl;
            } else if (
              SINGLE_URL_INTERN_ATTRS.has(attr) ||
              (attr === "content" && this.currentTagName === "meta") ||
              ((attr === "href" || attr === "xlink:href") &&
                this.currentTagName !== "link")
            ) {
              this.attrKind = AttrKind.SingleUrl;
            } else {
              this.attrKind = AttrKind.StripDataUri;
            }
          }

          const emitEnd = isQuoted ? i + 1 : i;
          if (!this.isDeferredTag) {
            this.emitBytes(buf, emitFrom, emitEnd);
          }
          this.lastByteWasSlash = false;
          this.mode = Mode.AttrValue;
          return emitEnd;
        }
      }

      this.lastByteWasSlash = prevSlash;
      i++;
    }

    if (!this.isDeferredTag) {
      this.emitBytes(buf, emitFrom, len);
    }
    return len;
  }

  private onStartTagEnd(
    buf: Buffer,
    bufFileStart: number,
    gtIdx: number,
  ): void {
    const tagName = this.currentTagName;
    const isSelfClosing = this.lastByteWasSlash;

    if (tagName === "svg" || tagName === "math") {
      if (!isSelfClosing) {
        this.foreignDepth++;
      }
      this.mode = Mode.Normal;
      return;
    }

    if (tagName === "plaintext") {
      this.mode = Mode.Plaintext;
      return;
    }

    if (this.foreignDepth === 0 && tagName === "select") {
      // In HTML5 "in select" mode, another `<select>` closes the open one.
      this.inSelect = !this.inSelect;
      this.mode = Mode.Normal;
      return;
    }
    if (
      this.inSelect &&
      this.foreignDepth === 0 &&
      (tagName === "input" || tagName === "keygen" || tagName === "textarea")
    ) {
      this.inSelect = false;
    }

    const isStyle = tagName === "style";
    const isScript = tagName === "script";

    if (isStyle && this.inSelect && this.foreignDepth === 0) {
      // HTML5 "in select" insertion mode ignores `<style>` start tags instead
      // of switching to raw-text mode.
      this.mode = Mode.Normal;
      return;
    }

    if (!isStyle && !isScript && !RAW_TEXT_SKIP_TAGS.has(tagName)) {
      this.mode = Mode.Normal;
      return;
    }

    // In foreign content (`<svg>` / `<math>`), self-closing `<style/>` or
    // `<script/>` closes immediately with no matching end tag.
    if (this.foreignDepth > 0 && isSelfClosing) {
      if (isScript && this.isDeferredTag) {
        if (this.scriptHasPreservedType || this.scriptHasPreservedId) {
          this.emitFileRange(
            this.tagFileStart,
            bufFileStart + gtIdx + 1,
            buf,
            bufFileStart,
          );
        }
      }
      this.mode = Mode.Normal;
      return;
    }

    this.rawTagName = tagName;
    this.rawTagFileStart = this.tagFileStart;
    this.rawClosingTagPending = false;
    this.scriptEscaped = false;
    this.scriptDoubleEscaped = false;
    this.scriptMarkerMatched = false;
    this.markerTail = EMPTY_BUF;

    if (isStyle) {
      this.mode = this.opts.stripStyles ? Mode.RawStrip : Mode.RawKeep;
      return;
    }

    if (isScript) {
      if (!this.opts.stripNonDataScripts) {
        this.mode = Mode.RawKeep;
      } else if (this.scriptHasPreservedType || this.scriptHasPreservedId) {
        this.emitFileRange(
          this.tagFileStart,
          bufFileStart + gtIdx + 1,
          buf,
          bufFileStart,
        );
        this.mode = Mode.RawKeep;
      } else if (this.scriptHasSrc) {
        this.mode = Mode.RawStrip;
      } else {
        this.mode = Mode.ScriptScan;
      }
      return;
    }

    // RAW_TEXT_SKIP_TAGS (textarea, title, xmp, iframe, noembed, noframes)
    this.mode = Mode.RawKeep;
  }

  private findAttrValueEnd(buf: Buffer, pos: number, len: number): number {
    if (this.attrQuote !== 0) {
      return buf.indexOf(this.attrQuote, pos);
    }
    for (let i = pos; i < len; i++) {
      const b = buf[i];
      if (b === 62 /* > */ || isAsciiWhitespace(b)) {
        return i;
      }
    }
    return -1;
  }

  private finalizeScriptMetaAttr(): void {
    if (this.scriptAttrValTruncated) {
      return;
    }
    if (
      this.currentAttrName === "type" &&
      PRESERVED_SCRIPT_TYPE_VALUE_PATTERN.test(this.scriptAttrValBuf)
    ) {
      this.scriptHasPreservedType = true;
    } else if (
      this.currentAttrName === "id" &&
      PRESERVED_SCRIPT_ID_VALUE_PATTERN.test(this.scriptAttrValBuf)
    ) {
      this.scriptHasPreservedId = true;
    }
  }

  private scanAttrValue(
    buf: Buffer,
    bufFileStart: number,
    startPos: number,
    len: number,
    eof: boolean,
  ): number {
    const endIdx = this.findAttrValueEnd(buf, startPos, len);
    const valEnd = endIdx === -1 ? len : endIdx;

    if (this.attrKind === AttrKind.ScriptMeta) {
      if (!this.scriptAttrValTruncated) {
        const remaining =
          MAX_SCRIPT_ATTR_VAL_CAPTURE - this.scriptAttrValBuf.length;
        const avail = valEnd - startPos;
        if (avail > remaining) {
          this.scriptAttrValTruncated = true;
        } else if (avail > 0) {
          this.scriptAttrValBuf += buf.toString("latin1", startPos, valEnd);
        }
      }
      if (endIdx === -1) {
        return len;
      }
      this.finalizeScriptMetaAttr();
      this.mode = Mode.StartTagAttrs;
      this.tagAttrState = 0;
      return this.attrQuote !== 0 ? endIdx + 1 : endIdx;
    }

    if (this.attrKind === AttrKind.DropValue) {
      if (endIdx === -1) {
        return len;
      }
      if (!this.isDeferredTag && this.attrQuote !== 0) {
        this.emitByte(this.attrQuote);
      }
      this.mode = Mode.StartTagAttrs;
      this.tagAttrState = 0;
      return this.attrQuote !== 0 ? endIdx + 1 : endIdx;
    }

    if (this.attrKind === AttrKind.PassThrough) {
      if (endIdx === -1) {
        this.emitBytes(buf, startPos, len);
        return len;
      }
      const nextPos = this.attrQuote !== 0 ? endIdx + 1 : endIdx;
      this.emitBytes(buf, startPos, nextPos);
      this.mode = Mode.StartTagAttrs;
      this.tagAttrState = 0;
      return nextPos;
    }

    if (this.attrKind === AttrKind.SingleUrl) {
      if (!this.attrValueStarted) {
        let p = startPos;
        while (p < valEnd && isAsciiWhitespace(buf[p])) {
          p++;
        }
        if (p > startPos) {
          this.emitBytes(buf, startPos, p);
        }
        if (p === valEnd) {
          if (endIdx !== -1) {
            if (this.attrQuote !== 0) {
              this.emitByte(this.attrQuote);
            }
            this.mode = Mode.StartTagAttrs;
            this.tagAttrState = 0;
            return this.attrQuote !== 0 ? endIdx + 1 : endIdx;
          }
          return len;
        }
        if (valEnd - p < 5 && endIdx === -1 && !eof) {
          this.carry = Buffer.from(buf.subarray(p));
          return -1;
        }
        this.attrValueStarted = true;
        if (isDataPrefixAt(buf, p)) {
          this.beginDataUri(bufFileStart + p, DataUriContext.SingleUrl);
          return p;
        }
        // Not a data: URI — downgrade to fast SIMD pass-through.
        this.attrKind = AttrKind.PassThrough;
        return p;
      }
      // After a SingleUrl data: URI finishes, pass through any remaining bytes.
      this.attrKind = AttrKind.PassThrough;
      return startPos;
    }

    // MultiUrl (`srcset`, `data-srcset`, `data-lazy-srcset`) or StripDataUri
    // (`style`, `<link href>`, other attributes): scan for `data:` bounded to
    // the current attribute value and only on valid token boundaries.
    const isMultiUrl = this.attrKind === AttrKind.MultiUrl;
    if (valEnd - startPos >= 5) {
      const valueSlice = buf.subarray(startPos, valEnd);
      let relSearch = 4;
      while (relSearch < valueSlice.length) {
        const relColon = valueSlice.indexOf(58 /* : */, relSearch);
        if (relColon === -1) {
          break;
        }
        const relStart = relColon - 4;
        const dStart = startPos + relStart;
        const hasBoundary =
          relStart === 0
            ? this.attrPrevWasDataBoundary
            : isDataBoundaryByte(valueSlice[relStart - 1], isMultiUrl);
        if (hasBoundary && isDataPrefixAt(buf, dStart)) {
          if (dStart > startPos) {
            this.emitBytes(buf, startPos, dStart);
          }
          this.beginDataUri(
            bufFileStart + dStart,
            isMultiUrl ? DataUriContext.MultiUrl : DataUriContext.Strip,
          );
          return dStart;
        }
        relSearch = relColon + 1;
      }
    }

    if (endIdx !== -1) {
      const nextPos = this.attrQuote !== 0 ? endIdx + 1 : endIdx;
      this.emitBytes(buf, startPos, nextPos);
      this.mode = Mode.StartTagAttrs;
      this.tagAttrState = 0;
      return nextPos;
    }

    if (!eof) {
      // Carry up to 4 bytes in case `data:` is split across chunk boundary.
      const keepFrom = Math.max(startPos, len - 4);
      if (keepFrom > startPos) {
        this.attrPrevWasDataBoundary = isDataBoundaryByte(
          buf[keepFrom - 1],
          isMultiUrl,
        );
        this.emitBytes(buf, startPos, keepFrom);
      }
      this.carry = Buffer.from(buf.subarray(keepFrom));
      return -1;
    }
    this.emitBytes(buf, startPos, len);
    return len;
  }

  private beginDataUri(fileStart: number, context: DataUriContext): void {
    this.dataUriFileStart = fileStart;
    this.dataUriContext = context;
    this.dataUriAction = DataUriAction.Pending;
    this.dataUriHeader = "";
    this.dataUriInHeader = true;
    this.dataUriSubtype = "";
    this.dataUriIsBase64 = false;
    this.dataUriPayloadValid = true;
    this.dataUriHasWhitespace = false;
    this.mode = Mode.DataUri;
  }

  private classifyDataUriHeader(header: string): void {
    // `header` includes `data:...` up to (not including) `,`.
    const lower = header.toLowerCase();
    if (lower.startsWith("data:audio/") || lower.startsWith("data:video/")) {
      this.dataUriAction = DataUriAction.ReplaceMedia;
      return;
    }
    if (lower.startsWith("data:image/")) {
      if (
        this.dataUriContext !== DataUriContext.Strip &&
        this.opts.internDataImages
      ) {
        const afterImage = header.slice("data:image/".length);
        const semi = afterImage.indexOf(";");
        const subtype = semi === -1 ? afterImage : afterImage.slice(0, semi);
        if (!isValidImageSubtype(subtype)) {
          this.dataUriAction = DataUriAction.KeepVerbatim;
          return;
        }
        let isBase64 = false;
        if (semi !== -1) {
          const params = afterImage.slice(semi + 1);
          for (let i = 0; i < params.length; i++) {
            if (!isSafeDataParamByte(params.charCodeAt(i))) {
              this.dataUriAction = DataUriAction.KeepVerbatim;
              return;
            }
          }
          const lowerParams = params.toLowerCase();
          isBase64 =
            lowerParams === "base64" || lowerParams.endsWith(";base64");
        }
        this.dataUriSubtype = subtype;
        this.dataUriIsBase64 = isBase64;
        this.dataUriAction = DataUriAction.InternImage;
        return;
      }
      this.dataUriAction = DataUriAction.StripIfLarge;
      return;
    }
    this.dataUriAction = DataUriAction.StripIfLarge;
  }

  private isDataUriTerminator(b: number): boolean {
    if (this.attrQuote !== 0 && b === this.attrQuote) {
      return true;
    }
    if (this.attrQuote === 0 && (b === 62 /* > */ || isAsciiWhitespace(b))) {
      return true;
    }
    if (this.dataUriContext === DataUriContext.MultiUrl) {
      return (
        isAsciiWhitespace(b) ||
        b === 60 || // <
        b === 62 || // >
        (!this.dataUriInHeader && b === 44) // , after header
      );
    }
    if (this.dataUriContext === DataUriContext.Strip) {
      return (
        isAsciiWhitespace(b) ||
        b === 34 || // "
        b === 39 || // '
        b === 41 || // )
        b === 60 || // <
        b === 62 // >
      );
    }
    // DataUriContext.SingleUrl (quoted):
    // Audio/video data URIs follow EMBEDDED_MEDIA_DATA_URI_PATTERN boundaries.
    if (this.dataUriAction === DataUriAction.ReplaceMedia) {
      return (
        isAsciiWhitespace(b) ||
        b === 34 ||
        b === 39 ||
        b === 41 ||
        b === 60 ||
        b === 62
      );
    }
    return false;
  }

  private scanDataUri(
    buf: Buffer,
    bufFileStart: number,
    startPos: number,
    len: number,
    _eof: boolean,
  ): number {
    let i = startPos;

    if (this.dataUriInHeader) {
      while (i < len) {
        const b = buf[i];
        if (this.isDataUriTerminator(b)) {
          this.finishDataUri(bufFileStart + i, buf, bufFileStart);
          return i;
        }
        if (b === 44 /* , */) {
          this.classifyDataUriHeader(this.dataUriHeader);
          this.dataUriInHeader = false;
          i++;
          break;
        }
        if (this.dataUriHeader.length < MAX_DATA_URI_HEADER_BYTES) {
          this.dataUriHeader += String.fromCharCode(b);
        } else {
          // Abnormally long header before `,` — leave verbatim.
          this.dataUriAction = DataUriAction.KeepVerbatim;
          this.dataUriInHeader = false;
          i++;
          break;
        }
        i++;
      }
      if (this.dataUriInHeader) {
        return len;
      }
    }

    // Body scan (after `,`).
    // Fast path: SingleUrl quoted non-media, non-validating (or already invalid)
    // can skip directly to the closing quote using native SIMD `indexOf`.
    if (
      this.dataUriContext === DataUriContext.SingleUrl &&
      this.attrQuote !== 0 &&
      this.dataUriAction !== DataUriAction.ReplaceMedia &&
      !(
        this.dataUriAction === DataUriAction.InternImage &&
        this.dataUriPayloadValid
      )
    ) {
      const end = buf.indexOf(this.attrQuote, i);
      if (end === -1) {
        return len;
      }
      this.finishDataUri(bufFileStart + end, buf, bufFileStart);
      return end;
    }

    const validateIntern =
      this.dataUriAction === DataUriAction.InternImage &&
      this.dataUriPayloadValid;
    const isBase64 = this.dataUriIsBase64;
    const allowWs =
      isBase64 && this.dataUriContext === DataUriContext.SingleUrl;

    while (i < len) {
      const b = buf[i];
      if (this.isDataUriTerminator(b)) {
        this.finishDataUri(bufFileStart + i, buf, bufFileStart);
        return i;
      }
      if (validateIntern && this.dataUriPayloadValid) {
        if (isBase64) {
          if (!isBase64Byte(b)) {
            if (allowWs && isAsciiWhitespaceByte(b)) {
              this.dataUriHasWhitespace = true;
            } else {
              this.dataUriPayloadValid = false;
            }
          }
        } else if (!isSafeNonBase64UriByte(b)) {
          this.dataUriPayloadValid = false;
        }
      }
      i++;
    }

    return len;
  }

  private finishDataUri(
    uriFileEnd: number,
    buf: Buffer,
    bufFileStart: number,
  ): void {
    const uriLen = uriFileEnd - this.dataUriFileStart;
    const isLinkHref =
      this.currentTagName === "link" && this.currentAttrName === "href";

    if (this.dataUriInHeader) {
      // Never saw a comma — leave verbatim unless it's audio/video.
      const lower = this.dataUriHeader.toLowerCase();
      if (lower.startsWith("data:audio/") || lower.startsWith("data:video/")) {
        this.emitBytes(ABOUT_BLANK);
        this.replacementCount += 1;
        this.replacedBytes += uriLen;
      } else {
        this.emitFileRange(
          this.dataUriFileStart,
          uriFileEnd,
          buf,
          bufFileStart,
        );
      }
    } else if (this.dataUriAction === DataUriAction.ReplaceMedia) {
      this.emitBytes(ABOUT_BLANK);
      this.replacementCount += 1;
      this.replacedBytes += uriLen;
    } else if (this.dataUriAction === DataUriAction.StripIfLarge) {
      if (uriLen > DATA_URI_INTERN_MIN_BYTES || isLinkHref) {
        this.emitBytes(ABOUT_BLANK);
      } else {
        this.emitFileRange(
          this.dataUriFileStart,
          uriFileEnd,
          buf,
          bufFileStart,
        );
      }
    } else if (this.dataUriAction === DataUriAction.InternImage) {
      if (this.dataUriPayloadValid && uriLen > DATA_URI_INTERN_MIN_BYTES) {
        const placeholder = this.vault.add(this.dataUriSubtype, {
          byteStart: this.dataUriFileStart,
          byteEnd: uriFileEnd,
          stripWhitespace: this.dataUriIsBase64 && this.dataUriHasWhitespace,
        });
        this.emitAscii(placeholder);
      } else {
        this.emitFileRange(
          this.dataUriFileStart,
          uriFileEnd,
          buf,
          bufFileStart,
        );
      }
    } else {
      this.emitFileRange(this.dataUriFileStart, uriFileEnd, buf, bufFileStart);
    }

    this.attrPrevWasDataBoundary = false;
    this.mode = Mode.AttrValue;
  }
}

function materializeSegmentsFromBuffer(
  segments: OutputSegment[],
  source: Buffer,
): string {
  const parts: Buffer[] = [];
  for (const seg of segments) {
    if (Buffer.isBuffer(seg)) {
      parts.push(seg);
    } else {
      parts.push(source.subarray(seg.copyStart, seg.copyEnd));
    }
  }
  return Buffer.concat(parts).toString("utf8");
}

async function materializeSegmentsFromFile(
  segments: OutputSegment[],
  filePath: string,
): Promise<string> {
  const hasCopy = segments.some((seg) => !Buffer.isBuffer(seg));
  if (!hasCopy) {
    return Buffer.concat(segments as Buffer[]).toString("utf8");
  }
  const fh = await open(filePath, "r");
  try {
    const parts: Buffer[] = [];
    for (const seg of segments) {
      if (Buffer.isBuffer(seg)) {
        parts.push(seg);
      } else {
        const size = seg.copyEnd - seg.copyStart;
        const out = Buffer.allocUnsafe(size);
        let filled = 0;
        while (filled < size) {
          const { bytesRead } = await fh.read(
            out,
            filled,
            size - filled,
            seg.copyStart + filled,
          );
          if (bytesRead === 0) {
            break;
          }
          filled += bytesRead;
        }
        parts.push(filled === size ? out : out.subarray(0, filled));
      }
    }
    return Buffer.concat(parts).toString("utf8");
  } finally {
    await fh.close();
  }
}

export interface PreprocessHtmlFileResult {
  htmlContent: string;
  vault: DataUriVault;
  replacedBytes: number;
  replacementCount: number;
  internedCount: number;
  internedBytes: number;
}

/**
 * Streams an HTML file from disk in fixed-size chunks, stripping `<style>`,
 * non-data `<script>`, `<iframe srcdoc>`, and non-image `data:` URIs while
 * interning large `data:image/...` URIs into a disk-backed `DataUriVault`.
 *
 * Peak memory during preprocessing stays O(kept HTML + 512KB) regardless of
 * how many tens of megabytes of fonts, CSS, or base64 images are in the file.
 */
export async function preprocessHtmlFile(
  filePath: string,
  opts?: { chunkSize?: number; internDataImages?: boolean },
): Promise<PreprocessHtmlFileResult> {
  const chunkSize = opts?.chunkSize ?? FILE_STREAM_CHUNK_BYTES;
  const scanner = new HtmlStreamScanner({
    stripStyles: true,
    stripNonDataScripts: true,
    replaceDataUris: true,
    internDataImages: opts?.internDataImages ?? true,
  });

  const fh = await open(filePath, "r");
  try {
    const readBuf = Buffer.allocUnsafe(chunkSize);
    let offset = 0;
    while (true) {
      const { bytesRead } = await fh.read(readBuf, 0, chunkSize, offset);
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
      scanner.push(readBuf.subarray(0, bytesRead));
    }
  } finally {
    await fh.close();
  }

  const segments = scanner.finish();
  const htmlContent = await materializeSegmentsFromFile(segments, filePath);
  return {
    htmlContent,
    vault: scanner.vault,
    replacedBytes: scanner.replacedBytes,
    replacementCount: scanner.replacementCount,
    internedCount: scanner.vault.size,
    internedBytes: scanner.vault.totalInternedBytes,
  };
}

/**
 * Synchronous buffer entrypoint for the streaming preprocessor. Supports
 * custom `chunkSize` (primarily for chunk-boundary testing).
 */
export function preprocessHtmlBuffer(
  source: Buffer,
  opts?: Partial<StreamPreprocessOptions> & { chunkSize?: number },
): PreprocessHtmlFileResult {
  const scanner = new HtmlStreamScanner({
    stripStyles: opts?.stripStyles ?? true,
    stripNonDataScripts: opts?.stripNonDataScripts ?? true,
    replaceDataUris: opts?.replaceDataUris ?? true,
    internDataImages: opts?.internDataImages ?? false,
  });

  const chunkSize = opts?.chunkSize ?? source.length;
  if (source.length > 0) {
    if (chunkSize >= source.length) {
      scanner.push(source);
    } else {
      for (let offset = 0; offset < source.length; offset += chunkSize) {
        scanner.push(
          source.subarray(offset, Math.min(offset + chunkSize, source.length)),
        );
      }
    }
  }

  const segments = scanner.finish();
  const htmlContent = materializeSegmentsFromBuffer(segments, source);
  return {
    htmlContent,
    vault: scanner.vault,
    replacedBytes: scanner.replacedBytes,
    replacementCount: scanner.replacementCount,
    internedCount: scanner.vault.size,
    internedBytes: scanner.vault.totalInternedBytes,
  };
}

/**
 * Linear-time, HTML-tokenizer-aware stripper for `<style>` and non-data
 * `<script>` elements.
 *
 * Unlike regexes, this respects HTML comments, quoted attribute values, and
 * raw-text elements (`<script>`, `<style>`, `<textarea>`, `<title>`, etc.), so:
 * - Literal `<style>...</style>` or `"<style>...<\/style>"` inside a `<script>`
 *   string is never misread as a real `<style>` element.
 * - Unclosed opening tags stop stripping immediately instead of backtracking
 *   quadratically.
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
