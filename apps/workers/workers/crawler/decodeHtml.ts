import sniffHtmlEncoding from "html-encoding-sniffer";

/**
 * Decodes an HTML response body the way a browser would: a BOM wins, then the
 * Content-Type charset, then a <meta charset> near the top of the document
 * (the HTML Standard's encoding sniffing algorithm). `Response.text()` always
 * decodes as UTF-8, which garbles pages served in other charsets.
 *
 * Pages that declare nothing are decoded as UTF-8 (the HTML Standard says
 * windows-1252, but UTF-8 is the better guess today and what we did before).
 */
export function decodeHtml(
  body: Uint8Array,
  contentType: string | null,
): string {
  const encoding = sniffHtmlEncoding(body, {
    transportLayerEncodingLabel: charsetFromContentType(contentType),
    defaultEncoding: "UTF-8",
  });
  try {
    return new TextDecoder(encoding).decode(body);
  } catch {
    // An encoding Node's TextDecoder doesn't support (e.g. "replacement").
    return new TextDecoder("utf-8").decode(body);
  }
}

// Matches one `; name=value` parameter. Quoted values are consumed whole, so a
// "charset=" inside another parameter's quoted value isn't mistaken for one.
const CONTENT_TYPE_PARAM = /;\s*([^\s;=]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/g;

export function charsetFromContentType(contentType: string | null) {
  for (const [, name, value] of contentType?.matchAll(CONTENT_TYPE_PARAM) ??
    []) {
    if (name.toLowerCase() === "charset") {
      const charset = value.replace(/^"(.*)"$/, "$1").trim();
      return charset || undefined;
    }
  }
  return undefined;
}
