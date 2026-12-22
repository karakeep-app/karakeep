import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";

const PLACEHOLDER_TAG = "KARAKEEPDATAURIREF";
const NONCE_HEX_LEN = 24; // 96 bits of cryptographic entropy
const INDEX_HEX_LEN = 8; // up to 4B entries
// 180 chars is a multiple of 4 (valid base64 length), >= 133 (so Defuddle's
// `isBase64Placeholder` does not drop it as a tiny lazy-load placeholder), and
// makes the full `data:image/<subtype>;base64,...` URI > 200 chars (so
// `isPlaceholderDataImage` in readableContent.ts preserves it as a real image).
const PLACEHOLDER_BASE64_LEN = 180;
const PLACEHOLDER_PAD_LEN =
  PLACEHOLDER_BASE64_LEN -
  PLACEHOLDER_TAG.length -
  NONCE_HEX_LEN -
  INDEX_HEX_LEN;
const PLACEHOLDER_PAD = "A".repeat(PLACEHOLDER_PAD_LEN);

// Minimum byte length for interning a `data:image/...` URI. Strictly > 200
// bytes so tiny 1x1 GIF/PNG lazy-load placeholders remain verbatim and continue
// to be replaced by `normalizeLazyLoadImages` and Defuddle.
export const DATA_URI_INTERN_MIN_BYTES = 256;

const STREAM_COPY_CHUNK_BYTES = 64 * 1024;

export interface DataUriVaultEntry {
  byteStart: number;
  byteEnd: number;
  stripWhitespace: boolean;
}

export function isAsciiWhitespaceByte(b: number): boolean {
  return b === 32 || b === 9 || b === 10 || b === 12 || b === 13;
}

export function isBase64Byte(b: number): boolean {
  return (
    (b >= 65 && b <= 90) || // A-Z
    (b >= 97 && b <= 122) || // a-z
    (b >= 48 && b <= 57) || // 0-9
    b === 43 || // +
    b === 47 || // /
    b === 61 // =
  );
}

/**
 * Printable ASCII URI characters that can never close a single- or
 * double-quoted HTML attribute, inject tags, or introduce HTML entities.
 */
export function isSafeNonBase64UriByte(b: number): boolean {
  return (
    b >= 0x21 &&
    b <= 0x7e &&
    b !== 0x22 && // "
    b !== 0x27 && // '
    b !== 0x26 && // &
    b !== 0x3c && // <
    b !== 0x3e && // >
    b !== 0x5c // \
  );
}

export function isSafeDataParamByte(b: number): boolean {
  return (
    (b >= 65 && b <= 90) || // A-Z
    (b >= 97 && b <= 122) || // a-z
    (b >= 48 && b <= 57) || // 0-9
    b === 43 || // +
    b === 45 || // -
    b === 46 || // .
    b === 59 || // ;
    b === 61 // =
  );
}

export function isValidImageSubtype(subtype: string): boolean {
  if (subtype.length === 0 || subtype.length > 64) {
    return false;
  }
  const first = subtype.charCodeAt(0);
  const firstOk =
    (first >= 65 && first <= 90) ||
    (first >= 97 && first <= 122) ||
    (first >= 48 && first <= 57);
  if (!firstOk) {
    return false;
  }
  for (let i = 1; i < subtype.length; i++) {
    const c = subtype.charCodeAt(i);
    if (
      !(
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57) ||
        c === 43 || // +
        c === 45 || // -
        c === 46 // .
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Strips ASCII whitespace bytes from a buffer slice. Returns the input buffer
 * untouched (zero copy) when no whitespace is present.
 */
function compactAsciiWhitespace(buf: Buffer): Buffer {
  let firstWs = -1;
  for (let i = 0; i < buf.length; i++) {
    if (isAsciiWhitespaceByte(buf[i])) {
      firstWs = i;
      break;
    }
  }
  if (firstWs === -1) {
    return buf;
  }
  const out = Buffer.allocUnsafe(buf.length);
  if (firstWs > 0) {
    buf.copy(out, 0, 0, firstWs);
  }
  let writeIdx = firstWs;
  for (let i = firstWs + 1; i < buf.length; i++) {
    const b = buf[i];
    if (!isAsciiWhitespaceByte(b)) {
      out[writeIdx++] = b;
    }
  }
  return out.subarray(0, writeIdx);
}

async function writeBuffer(
  stream: ReturnType<typeof createWriteStream>,
  data: Buffer | string,
): Promise<void> {
  if (!stream.write(data)) {
    await new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        stream.off("error", onError);
        resolve();
      };
      const onError = (err: Error) => {
        stream.off("drain", onDrain);
        reject(err);
      };
      stream.once("drain", onDrain);
      stream.once("error", onError);
    });
  }
}

/**
 * Ensures the leading `data:` scheme is lowercase (DOMPurify's data-URI check
 * is case-sensitive on `"data:"`), copying only when an uppercase scheme byte
 * is actually present.
 */
function normalizeDataScheme(buf: Buffer): Buffer {
  if (
    buf.length >= 5 &&
    buf[0] === 100 && // d
    buf[1] === 97 && // a
    buf[2] === 116 && // t
    buf[3] === 97 && // a
    buf[4] === 58 // :
  ) {
    return buf;
  }
  const out = Buffer.from(buf);
  const limit = Math.min(4, out.length);
  for (let i = 0; i < limit; i++) {
    if (out[i] >= 65 && out[i] <= 90) {
      out[i] += 32;
    }
  }
  return out;
}

async function streamEntryToWriter(
  sourceFd: FileHandle,
  entry: DataUriVaultEntry,
  dest: ReturnType<typeof createWriteStream>,
  scratchBuf: Buffer,
): Promise<void> {
  let offset = entry.byteStart;
  const end = entry.byteEnd;
  let isFirstChunk = true;
  while (offset < end) {
    const toRead = Math.min(scratchBuf.length, end - offset);
    const { bytesRead } = await sourceFd.read(scratchBuf, 0, toRead, offset);
    if (bytesRead === 0) {
      break;
    }
    offset += bytesRead;
    const view = scratchBuf.subarray(0, bytesRead);
    let toWrite = entry.stripWhitespace ? compactAsciiWhitespace(view) : view;
    if (isFirstChunk) {
      toWrite = normalizeDataScheme(toWrite);
      isFirstChunk = false;
    }
    if (toWrite.length > 0) {
      // Must copy if we didn't allocate a new buffer and the stream applies
      // backpressure before consuming scratchBuf.
      const chunk = toWrite === view ? Buffer.from(toWrite) : toWrite;
      await writeBuffer(dest, chunk);
    }
  }
}

/**
 * Holds disk (or buffer) byte ranges for large `data:image/...` URIs extracted
 * during HTML preprocessing so metadata extraction (cheerio/parse5), linkedom,
 * Defuddle, Readability, and JSDOM/DOMPurify never allocate memory for
 * megabytes of inline base64 payloads.
 *
 * Each placeholder carries a per-instance cryptographic random nonce so
 * untrusted HTML can never forge a reference token, and only strictly
 * attribute-safe `data:image/...` payloads are interned.
 */
export class DataUriVault {
  readonly nonce: string;
  readonly entries: DataUriVaultEntry[] = [];
  totalInternedBytes = 0;
  private readonly pattern: RegExp;
  private readonly singlePattern: RegExp;

  constructor(nonce?: string) {
    this.nonce = nonce ?? randomBytes(NONCE_HEX_LEN / 2).toString("hex");
    const core = `data:image/[a-z0-9][a-z0-9.+-]{0,63};base64,${PLACEHOLDER_TAG}${this.nonce}([0-9a-f]{${INDEX_HEX_LEN}})A{${PLACEHOLDER_PAD_LEN}}`;
    this.pattern = new RegExp(core, "g");
    this.singlePattern = new RegExp(`^${core}$`);
  }

  get size(): number {
    return this.entries.length;
  }

  add(subtype: string, entry: DataUriVaultEntry): string {
    const id = this.entries.length;
    this.entries.push(entry);
    this.totalInternedBytes += entry.byteEnd - entry.byteStart;
    const indexHex = id.toString(16).padStart(INDEX_HEX_LEN, "0");
    return `data:image/${subtype.toLowerCase()};base64,${PLACEHOLDER_TAG}${this.nonce}${indexHex}${PLACEHOLDER_PAD}`;
  }

  /**
   * Resolves a single metadata URL (e.g. `meta.image`) if it matches a vault
   * placeholder; otherwise returns the input unchanged without doing any I/O.
   */
  async resolveSingle(
    value: string,
    readRange: (start: number, end: number) => Promise<Buffer>,
  ): Promise<string> {
    if (this.entries.length === 0) {
      return value;
    }
    const match = this.singlePattern.exec(value);
    if (!match) {
      return value;
    }
    const entry = this.entries[parseInt(match[1], 16)];
    if (!entry) {
      return value;
    }
    const raw = await readRange(entry.byteStart, entry.byteEnd);
    const clean = normalizeDataScheme(
      entry.stripWhitespace ? compactAsciiWhitespace(raw) : raw,
    );
    return clean.toString("ascii");
  }

  /**
   * Resolves all surviving placeholders in an HTML string in memory.
   */
  async resolveString(
    text: string,
    readRange: (start: number, end: number) => Promise<Buffer>,
  ): Promise<string> {
    if (this.entries.length === 0) {
      return text;
    }
    this.pattern.lastIndex = 0;
    let match = this.pattern.exec(text);
    if (!match) {
      return text;
    }

    const parts: string[] = [];
    let lastIdx = 0;
    while (match !== null) {
      if (match.index > lastIdx) {
        parts.push(text.slice(lastIdx, match.index));
      }
      const entry = this.entries[parseInt(match[1], 16)];
      if (entry) {
        const raw = await readRange(entry.byteStart, entry.byteEnd);
        const clean = normalizeDataScheme(
          entry.stripWhitespace ? compactAsciiWhitespace(raw) : raw,
        );
        parts.push(clean.toString("ascii"));
      } else {
        parts.push(match[0]);
      }
      lastIdx = match.index + match[0].length;
      match = this.pattern.exec(text);
    }
    if (lastIdx < text.length) {
      parts.push(text.slice(lastIdx));
    }
    return parts.join("");
  }

  /**
   * Streams `text` to `destPath`, expanding each surviving placeholder directly
   * from `sourcePath` on disk in fixed-size chunks so the full restored HTML is
   * never materialized in V8 heap.
   */
  async resolveToFile(
    text: string,
    sourcePath: string,
    destPath: string,
  ): Promise<void> {
    const dest = createWriteStream(destPath);
    const finished = new Promise<void>((resolve, reject) => {
      dest.once("finish", resolve);
      dest.once("error", reject);
    });
    // Prevent an unhandled rejection if we throw before awaiting `finished`.
    finished.catch(() => undefined);

    if (this.entries.length === 0) {
      try {
        await writeBuffer(dest, text);
        dest.end();
        await finished;
      } catch (err) {
        dest.destroy();
        throw err;
      }
      return;
    }

    this.pattern.lastIndex = 0;
    let match = this.pattern.exec(text);
    if (!match) {
      try {
        await writeBuffer(dest, text);
        dest.end();
        await finished;
      } catch (err) {
        dest.destroy();
        throw err;
      }
      return;
    }

    const sourceFd = await open(sourcePath, "r");
    const scratchBuf = Buffer.allocUnsafe(STREAM_COPY_CHUNK_BYTES);
    try {
      let lastIdx = 0;
      while (match !== null) {
        if (match.index > lastIdx) {
          await writeBuffer(dest, text.slice(lastIdx, match.index));
        }
        const entry = this.entries[parseInt(match[1], 16)];
        if (entry) {
          await streamEntryToWriter(sourceFd, entry, dest, scratchBuf);
        } else {
          await writeBuffer(dest, match[0]);
        }
        lastIdx = match.index + match[0].length;
        match = this.pattern.exec(text);
      }
      if (lastIdx < text.length) {
        await writeBuffer(dest, text.slice(lastIdx));
      }
      dest.end();
      await finished;
    } catch (err) {
      dest.destroy();
      throw err;
    } finally {
      await sourceFd.close();
    }
  }
}
