import type {
  FetchResourceRequest,
  FetchResourceResponse,
} from "./protocol.ts";
import { isHttpUrl } from "../utils/url.ts";

// Matches the content script's SingleFile limit (maxResourceSize: 10 MB):
// the fallback must not download and buffer resources SingleFile would
// discard anyway.
export const MAX_RESOURCE_BYTES = 10 * 1024 * 1024;

function isNonPublicIPv4(
  first: number,
  second: number,
  third: number,
): boolean {
  return (
    first === 0 || // unspecified (0.0.0.0/8)
    first === 10 || // private (10.0.0.0/8)
    first === 127 || // loopback (127.0.0.0/8)
    (first === 172 && second >= 16 && second <= 31) || // private (172.16.0.0/12)
    (first === 192 && second === 168) || // private (192.168.0.0/16)
    (first === 198 && (second === 18 || second === 19)) || // benchmarking (198.18.0.0/15)
    (first === 100 && second >= 64 && second <= 127) || // carrier-grade NAT (100.64.0.0/10)
    (first === 169 && second === 254) || // link-local (169.254.0.0/16)
    // Reserved/testing-only /24s (mirrors the worker validator's ipaddr.js
    // `reserved` class; the third octet is needed to tell them apart from
    // neighbouring public space):
    (first === 192 && second === 0 && (third === 0 || third === 2)) || // 192.0.0.0/24, 192.0.2.0/24
    (first === 192 && second === 88 && third === 99) || // 192.88.99.0/24
    (first === 198 && second === 51 && third === 100) || // 198.51.100.0/24
    (first === 203 && second === 0 && third === 113) || // 203.0.113.0/24
    first >= 224 // multicast (224/4), reserved (240/4), broadcast (255.255.255.255)
  );
}

/**
 * Expand an IPv6 literal (without brackets) to its eight 16-bit groups, or
 * return null if it does not parse. URL canonicalisation rewrites embedded
 * IPv4 forms (e.g. ::ffff:127.0.0.1 becomes ::ffff:7f00:1), so groups — not
 * string prefixes — are the reliable unit for range checks.
 */
export function ipv6Groups(host: string): number[] | null {
  let literal = host;
  const lastColon = literal.lastIndexOf(":");
  const lastGroup = literal.slice(lastColon + 1);
  if (lastGroup.includes(".")) {
    const octets = lastGroup.split(".").map(Number);
    if (
      octets.length !== 4 ||
      octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)
    ) {
      return null;
    }
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    literal = `${literal.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = literal.split("::");
  if (halves.length > 2) {
    return null;
  }
  const parseHalf = (half: string): number[] | null => {
    if (half === "") {
      return [];
    }
    const groups = half.split(":").map((g) => parseInt(g, 16));
    return groups.every(
      (g, i) => /^[0-9a-f]{1,4}$/i.test(half.split(":")[i]) && g <= 0xffff,
    )
      ? groups
      : null;
  };
  const left = parseHalf(halves[0]);
  const right = halves.length === 2 ? parseHalf(halves[1]) : [];
  if (!left || !right) {
    return null;
  }
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - left.length - right.length;
  if (missing < 1) {
    return null;
  }
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isNonPublicHost(hostname: string): boolean {
  // A trailing dot is the DNS root label: "localhost." resolves to the same
  // host as "localhost", so strip it before suffix checks.
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    return isNonPublicIPv4(Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]));
  }
  if (host.includes(":")) {
    const groups = ipv6Groups(host);
    if (!groups) {
      // Fail closed on any IPv6 literal we cannot expand and classify.
      return true;
    }
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    // Unspecified, loopback, and deprecated IPv4-compatible forms (::a.b.c.d)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }
    // IPv4-mapped (::ffff:0:0/96): classify by the embedded IPv4 address.
    if (
      g0 === 0 &&
      g1 === 0 &&
      g2 === 0 &&
      g3 === 0 &&
      g4 === 0 &&
      g5 === 0xffff
    ) {
      return isNonPublicIPv4(g6 >> 8, g6 & 0xff, g7 >> 8);
    }
    // NAT64 well-known prefix (64:ff9b::/96) and IPv4-translated
    // (::ffff:0:0:0/96) forms carry an IPv4 address in the last 32 bits that
    // a translator on the host network may route to; classify by it.
    if (
      (g0 === 0x0064 &&
        g1 === 0xff9b &&
        g2 === 0 &&
        g3 === 0 &&
        g4 === 0 &&
        g5 === 0) ||
      (g0 === 0 &&
        g1 === 0 &&
        g2 === 0 &&
        g3 === 0 &&
        g4 === 0xffff &&
        g5 === 0)
    ) {
      return isNonPublicIPv4(g6 >> 8, g6 & 0xff, g7 >> 8);
    }
    return (
      (g0 & 0xff00) === 0xff00 || // multicast (ff00::/8)
      (g0 & 0xfe00) === 0xfc00 || // unique local fc00::/7
      (g0 & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (g0 & 0xffc0) === 0xfec0 || // deprecated site-local fec0::/10
      g0 === 0x2002 || // 6to4 (2002::/16)
      // Reserved 2001::/23 (mirrors the worker validator's ipaddr.js
      // `reserved` class): spans Teredo (2001::/32), benchmarking
      // (2001:2::/48) and deprecated (2001:10::/28), so they are not
      // listed separately.
      (g0 === 0x2001 && (g1 & 0xfe00) === 0) ||
      (g0 === 0x2001 && g1 === 0x0db8) || // documentation (2001:db8::/32)
      (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) // discard-only (100::/64)
    );
  }
  return false;
}

// SingleFile's custom-fetch hook only ever sets an Accept header (see
// getContent in single-file-core's core/util.js). Forward nothing else: a
// caller-supplied Authorization/Cookie/etc. must never ride along on this
// privileged background fetch.
const ALLOWED_FETCH_HEADERS = new Set(["accept"]);

export function filterFetchHeaders(
  headers?: Record<string, string>,
): Record<string, string> | undefined {
  if (!headers) {
    return undefined;
  }
  const filtered: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lowerName = name.toLowerCase();
    if (ALLOWED_FETCH_HEADERS.has(lowerName) && typeof value === "string") {
      filtered[lowerName] = value;
    }
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

async function readBodyWithLimit(
  response: Response,
): Promise<Uint8Array | null> {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > MAX_RESOURCE_BYTES ? null : bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_RESOURCE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function handleFetchResourceMessage(
  request: FetchResourceRequest,
): Promise<FetchResourceResponse> {
  try {
    if (!isHttpUrl(request.url)) {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(request.url);
    } catch {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    if (isNonPublicHost(parsedUrl.hostname)) {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    const response = await fetch(parsedUrl.toString(), {
      headers: filterFetchHeaders(request.headers),
      // Never attach cookies: the page-context fetch this replaces sent
      // none cross-origin, and this fallback exists only to bypass CORS.
      credentials: "omit",
      cache: "force-cache",
      redirect: "follow",
    });
    // SHORTCUT(revisit-when: extension fetch exposes redirect hops):
    // redirect stages cannot be validated hop-by-hop from an extension
    // service worker or background script — `redirect: "manual"` always
    // resolves to an opaque redirect there (Fetch Standard exposes hops
    // only to navigations), so we fetch with `follow` and validate the
    // final URL before returning any of its body. Residuals, stated
    // plainly: (1) a redirect to a non-public host IS dispatched as a
    // credential-free GET before the final check rejects it — only the
    // body/headers are withheld, so GET side effects on internal
    // endpoints are not prevented; (2) hostnames are literal-checked
    // only, DNS resolution is not pinned; (3) distinct errors (network
    // failure vs unsupported destination) reveal whether an internal
    // host responded at all.
    if (
      response.type === "opaqueredirect" ||
      response.type === "opaque" ||
      (response.redirected && !response.url)
    ) {
      // Fail closed when the final destination cannot be verified
      // instead of falling back to the (public) original URL.
      await response.body?.cancel().catch(() => undefined);
      return {
        success: false,
        error: `Redirect to unsupported destination: ${parsedUrl.toString()}`,
      };
    }
    let finalUrl: URL;
    try {
      finalUrl = new URL(response.url || parsedUrl.toString());
    } catch {
      return { success: false, error: `Unsupported URL: ${request.url}` };
    }
    if (
      !/^https?:$/i.test(finalUrl.protocol) ||
      isNonPublicHost(finalUrl.hostname)
    ) {
      await response.body?.cancel().catch(() => undefined);
      return {
        success: false,
        error: `Redirect to unsupported destination: ${finalUrl.toString()}`,
      };
    }
    const bodyBytes = await readBodyWithLimit(response);
    if (!bodyBytes) {
      return {
        success: false,
        error: `Resource too large: ${finalUrl.toString()}`,
      };
    }
    return {
      success: true,
      status: response.status,
      statusText: response.statusText,
      url: finalUrl.toString(),
      // The body below is decoded/repacked, so stale transfer headers from
      // the wire response would no longer describe it.
      headers: Object.fromEntries(
        Array.from(response.headers.entries()).filter(
          ([name]) => name !== "content-encoding" && name !== "content-length",
        ),
      ),
      body: arrayBufferToBase64(bodyBytes),
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function arrayBufferToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
