import { describe, expect, it } from "vitest";

import { charsetFromContentType, decodeHtml } from "./decodeHtml";

const page = (meta: string, body: string) =>
  `<!doctype html><html><head>${meta}<title>t</title></head><body>${body}</body></html>`;

const utf8 = (s: string) => new TextEncoder().encode(s);
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
// An ASCII page with "日本語" encoded as Shift_JIS at %TEXT%.
const shiftJis = (html: string) => {
  const [before, after] = html.split("%TEXT%");
  return Uint8Array.from(
    Buffer.concat([
      Buffer.from(before, "ascii"),
      Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]),
      Buffer.from(after, "ascii"),
    ]),
  );
};

describe("decodeHtml", () => {
  it("uses the Content-Type charset", () => {
    const body = latin1(page("", "Grüße"));
    expect(decodeHtml(body, "text/html; charset=iso-8859-1")).toContain(
      "Grüße",
    );
  });

  it("uses a <meta charset> when the header declares none", () => {
    const body = shiftJis(page('<meta charset="shift_jis">', "%TEXT%"));
    expect(decodeHtml(body, "text/html")).toContain("日本語");
  });

  it("uses a <meta http-equiv> declaration", () => {
    const body = latin1(
      page(
        '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">',
        "Grüße",
      ),
    );
    expect(decodeHtml(body, null)).toContain("Grüße");
  });

  it("prefers the Content-Type charset over <meta>", () => {
    const body = utf8(page('<meta charset="shift_jis">', "Grüße"));
    expect(decodeHtml(body, "text/html; charset=utf-8")).toContain("Grüße");
  });

  it("prefers a BOM over the header and <meta>", () => {
    const body = utf8("\uFEFF" + page('<meta charset="shift_jis">', "Grüße"));
    const decoded = decodeHtml(body, "text/html; charset=iso-8859-1");
    expect(decoded).toContain("Grüße");
    expect(decoded.startsWith("\uFEFF")).toBe(false);
  });

  it("decodes pages that declare nothing as UTF-8", () => {
    expect(decodeHtml(utf8(page("", "Grüße")), "text/html")).toContain("Grüße");
  });

  it("ignores an unknown charset label", () => {
    const body = utf8(page("", "Grüße"));
    expect(decodeHtml(body, "text/html; charset=bogus")).toContain("Grüße");
  });

  it("falls back to UTF-8 for encodings TextDecoder can't decode", () => {
    // iso-2022-kr maps to the "replacement" encoding.
    const body = utf8(page("", "Grüße"));
    expect(decodeHtml(body, "text/html; charset=iso-2022-kr")).toContain(
      "Grüße",
    );
  });
});

describe("charsetFromContentType", () => {
  it.each([
    ["text/html; charset=utf-8", "utf-8"],
    ["text/html;charset=Shift_JIS", "Shift_JIS"],
    ['text/html; charset="iso-8859-1"', "iso-8859-1"],
    ["text/html; CHARSET = windows-1251 ", "windows-1251"],
    [
      'text/html; profile="https://example.org/;charset=windows-1252"; charset=utf-8',
      "utf-8",
    ],
    ["text/html", undefined],
    ["text/html; charset=", undefined],
    [null, undefined],
  ])("%s -> %s", (contentType, expected) => {
    expect(charsetFromContentType(contentType)).toBe(expected);
  });
});
