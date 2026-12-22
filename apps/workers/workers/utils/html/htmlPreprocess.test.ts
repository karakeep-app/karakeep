import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import DOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";

import {
  preprocessHtmlBuffer,
  preprocessHtmlFile,
  preprocessHtmlForMetadata,
  stripNonContentMarkupForDom,
} from "./htmlPreprocess";

describe("stripNonContentMarkupForDom", () => {
  test("preserves content when a script string contains <style> and escaped <\\/style>", () => {
    const html = `<html><head><script>var s="<style>"+css+"<\\/style>";</script><meta property="og:title" content="Keep Me"></head><body><article><p>Important article body.</p></article><div><style>.x{color:red}</style></div></body></html>`;

    const metaHtml = preprocessHtmlForMetadata(html).htmlContent;
    expect(metaHtml).toContain('<meta property="og:title" content="Keep Me">');
    expect(metaHtml).toContain("Important article body.");
    expect(metaHtml).not.toContain(".x{color:red}");

    const domHtml = stripNonContentMarkupForDom(html);
    expect(domHtml).toContain('<meta property="og:title" content="Keep Me">');
    expect(domHtml).toContain("Important article body.");
    expect(domHtml).not.toContain(".x{color:red}");
    expect(domHtml).not.toContain("var s=");
  });

  test("ignores <style> and <script> text inside HTML comments, textarea, title, and quoted attributes", () => {
    const html = [
      "<html><head>",
      "<title>How &lt;style&gt; and <script> tags work</title>",
      "<!-- <style>unclosed comment style <script>unclosed -->",
      "</head><body>",
      '<div data-example="<style>" data-label="a > b"><p>Visible text</p></div>',
      "<textarea><style>.in-textarea{}</style><script>inTextarea()</script></textarea>",
      '<script data-expr="a > b">dropMe()</script>',
      "<style>/* İ */.drop{}</style>",
      "<article>Keep after Unicode</article>",
      "</body></html>",
    ].join("");

    const stripped = stripNonContentMarkupForDom(html);
    expect(stripped).toContain(
      "<title>How &lt;style&gt; and <script> tags work</title>",
    );
    expect(stripped).toContain(
      '<div data-example="<style>" data-label="a > b"><p>Visible text</p></div>',
    );
    expect(stripped).toContain(
      "<textarea><style>.in-textarea{}</style><script>inTextarea()</script></textarea>",
    );
    expect(stripped).toContain("<article>Keep after Unicode</article>");
    expect(stripped).not.toContain("dropMe()");
    expect(stripped).not.toContain(".drop{}");
  });

  test("keeps all JSON-LD, JSON data, math, and site-extractor scripts while stripping executable scripts", () => {
    const html = `
      <html>
        <head>
          <style>body { color: red; }</style>
          <script src="https://cdn.example.com/app.js"></script>
          <script data-type="application/ld+json">window.__FAKE__ = 1;</script>
          <script>window.__BIG_BUNDLE__ = 1;</script>
          <script type="application/ld+json">{"@type":"Article"}</script>
          <script type="application/json">{"replies":["hello"]}</script>
          <script type="math/tex">E = mc^2</script>
          <script id="initial-state">{"mastodon":true}</script>
          <script id="preloads-json">{"substack":true}</script>
        </head>
        <body>
          <p>Article text</p>
          <script>$RC("B:0","S:0")</script>
          <script>var ytInitialData = {"chapters":[]};</script>
          <script>var ytInitialPlayerResponse = {"videoDetails":{}};</script>
          <script>window.__preloadedData = {"nyt":true};</script>
          <script>window._preloads = JSON.parse("{}");</script>
        </body>
      </html>
    `;

    const stripped = stripNonContentMarkupForDom(html);
    expect(stripped).not.toContain("color: red");
    expect(stripped).not.toContain("cdn.example.com/app.js");
    expect(stripped).not.toContain("__FAKE__");
    expect(stripped).not.toContain("__BIG_BUNDLE__");
    expect(stripped).toContain('"@type":"Article"');
    expect(stripped).toContain('{"replies":["hello"]}');
    expect(stripped).toContain("E = mc^2");
    expect(stripped).toContain('{"mastodon":true}');
    expect(stripped).toContain('{"substack":true}');
    expect(stripped).toContain('$RC("B:0","S:0")');
    expect(stripped).toContain("ytInitialData");
    expect(stripped).toContain("ytInitialPlayerResponse");
    expect(stripped).toContain("__preloadedData");
    expect(stripped).toContain("_preloads");
  });

  test("preserves trailing content on unclosed <style> or <script> tags", () => {
    const unclosedStyle = "<style>body{color:red}<p>Trailing content</p>";
    expect(stripNonContentMarkupForDom(unclosedStyle)).toContain(
      "<p>Trailing content</p>",
    );

    const unclosedScript = "<script>var x = 1;<p>Trailing content</p>";
    expect(stripNonContentMarkupForDom(unclosedScript)).toContain(
      "<p>Trailing content</p>",
    );
  });

  test("handles mixed-case tags and skips non-matching close-tag prefixes", () => {
    const html = [
      "<STYLE>/* </stylesheet> */ .a{color:red}</StYlE>",
      "<ScRiPt>var s = '</scripting>';</SCRIPT>",
      "<div data-single='a > b <style>'><p>Kept</p></div>",
    ].join("");

    const stripped = stripNonContentMarkupForDom(html);
    expect(stripped).toBe("<div data-single='a > b <style>'><p>Kept</p></div>");
  });

  test("handles namespaced tags, CDATA, plaintext, foreign self-closing tags, and MIME parameters", () => {
    const namespaced =
      '<o:p data-x="<style>">Hello</o:p><style>.a{}</style><p>After</p>';
    expect(stripNonContentMarkupForDom(namespaced)).toBe(
      '<o:p data-x="<style>">Hello</o:p><p>After</p>',
    );

    const cdata = "<svg><![CDATA[ <style>.x{}</style> text ]]></svg>";
    expect(stripNonContentMarkupForDom(cdata)).toBe(cdata);

    const plaintext = "<plaintext>Visible <style>not css</style> after";
    expect(stripNonContentMarkupForDom(plaintext)).toBe(plaintext);

    const foreignSelfClosing =
      "<svg><style/><script/></svg><p>Visible</p><style>x{}</style><script>bad()</script>";
    expect(stripNonContentMarkupForDom(foreignSelfClosing)).toBe(
      "<svg></svg><p>Visible</p>",
    );

    const jsonMimeParams = [
      '<script type="application/ld+json; charset=utf-8">{"@type":"Article"}</script>',
      "<script type='application/json;charset=utf-8'>{\"ok\":true}</script>",
      '<script type="application/json5">dropMe()</script>',
    ].join("");
    const strippedJson = stripNonContentMarkupForDom(jsonMimeParams);
    expect(strippedJson).toContain('"@type":"Article"');
    expect(strippedJson).toContain('{"ok":true}');
    expect(strippedJson).not.toContain("dropMe()");

    // Quote inside an unquoted attribute value doesn't enter quoted state.
    const unquotedAttrQuote =
      '<style media=x">css</style><p>Visible</p>" ><style>real</style>';
    expect(stripNonContentMarkupForDom(unquotedAttrQuote)).toBe(
      '<p>Visible</p>" >',
    );

    // HTML5 script-data double-escaped state (`<!--<script></script>`).
    const doubleEscapedScript =
      '<script type="application/json">{"x":"<!--<script></script><style>"}</script><p>Visible</p><style>x</style>';
    expect(stripNonContentMarkupForDom(doubleEscapedScript)).toBe(
      '<script type="application/json">{"x":"<!--<script></script><style>"}</script><p>Visible</p>',
    );

    // HTML5 "in select" mode ignores `<style>` instead of entering raw-text mode.
    const styleInSelect =
      "<select><style>ignored</select><p>Visible</p><style>x{}</style>";
    expect(stripNonContentMarkupForDom(styleInSelect)).toBe(
      "<select><style>ignored</select><p>Visible</p>",
    );
  });
});

describe("preprocessHtmlForMetadata", () => {
  test("replaces embedded audio/video data URIs and strips styles and executable scripts while keeping data scripts", () => {
    const html = `<html><head><style>body{}</style><script>dropMe()</script><script type="application/ld+json">{"@type":"Article"}</script></head><body><video src="data:video/mp4;base64,AAAA"></video></body></html>`;
    const result = preprocessHtmlForMetadata(html);
    expect(result.replacementCount).toBe(1);
    expect(result.replacedBytes).toBeGreaterThan(0);
    expect(result.htmlContent).toContain('src="about:blank"');
    expect(result.htmlContent).not.toContain("body{}");
    expect(result.htmlContent).not.toContain("dropMe()");
    expect(result.htmlContent).toContain('"@type":"Article"');
  });
});

describe("SingleFile streaming preprocessing and DataUriVault", () => {
  const bigJpeg = `data:image/jpeg;base64,${"AbCd1234".repeat(60)}`;
  const bigWebp = `data:image/webp;base64,${"EfGh5678".repeat(60)}`;
  const bigPng = `data:image/png;base64,${"IjKl90+/".repeat(60)}`;
  const tinyGif =
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

  test("interns large image data URIs and strips SingleFile bloat while keeping tiny placeholders and layout styles", async () => {
    const bigCss = `data:text/css;base64,${"AAAA".repeat(100)}`;
    const bigFont = `data:font/woff2;base64,${"BBBB".repeat(100)}`;
    const bigIframeHtml = `data:text/html;base64,${"CCCC".repeat(100)}`;
    const html = [
      `<!doctype html><html><head>`,
      `<meta property="og:image" content="${bigJpeg}">`,
      `<link rel="icon" href="${bigPng}">`,
      `<link rel="stylesheet" href="${bigCss}">`,
      `<link rel="preload" href="${bigFont}">`,
      `<style>@font-face{src:url(${bigFont})}</style>`,
      `</head><body>`,
      `<div style="background-image:url(${bigWebp});font-weight:700" title="Example: data:text/plain,hello">`,
      `<img src="${bigJpeg}" srcset="${bigJpeg} 1x, ${bigWebp} 2x">`,
      `<img src="${tinyGif}" data-src="https://example.com/lazy.jpg">`,
      `<img src=${bigPng} alt="unquoted">`,
      `<svg><image href="${bigPng}"/></svg>`,
      `<iframe srcdoc="<html><body><img src=&quot;${bigJpeg}&quot;></body></html>"></iframe>`,
      `<iframe src="${bigIframeHtml}"></iframe>`,
      `</div></body></html>`,
    ].join("");

    const buf = Buffer.from(html, "utf8");
    const pre = preprocessHtmlBuffer(buf, { internDataImages: true });

    // Large images in image-bearing attributes were interned (not left raw).
    expect(pre.internedCount).toBe(6); // og:image, img src, srcset x2, unquoted img src, svg image href
    expect(pre.htmlContent).not.toContain("AbCd1234".repeat(10));
    expect(pre.htmlContent).not.toContain("EfGh5678".repeat(10));
    expect(pre.htmlContent).not.toContain("IjKl90+/".repeat(10));

    // Tiny 1x1 placeholder and short prose example stayed verbatim.
    expect(pre.htmlContent).toContain(tinyGif);
    expect(pre.htmlContent).toContain('title="Example: data:text/plain,hello"');

    // Non-content SingleFile bloat was stripped.
    expect(pre.htmlContent).toContain(
      'style="background-image:url(about:blank);font-weight:700"',
    );
    expect(pre.htmlContent).toContain('<link rel="icon" href="about:blank">');
    expect(pre.htmlContent).toContain(
      '<link rel="stylesheet" href="about:blank">',
    );
    expect(pre.htmlContent).toContain('<iframe srcdoc=""></iframe>');
    expect(pre.htmlContent).toContain('<iframe src="about:blank"></iframe>');

    // Restoring recovers all interned images byte-for-byte.
    const restored = await pre.vault.resolveString(
      pre.htmlContent,
      async (start, end) => buf.subarray(start, end),
    );
    expect(restored).toContain(
      `<meta property="og:image" content="${bigJpeg}">`,
    );
    expect(restored).toContain(
      `<img src="${bigJpeg}" srcset="${bigJpeg} 1x, ${bigWebp} 2x">`,
    );
    expect(restored).toContain(`<img src=${bigPng} alt="unquoted">`);
    expect(restored).toContain(`<svg><image href="${bigPng}"/></svg>`);
  });

  test("rejects unsafe/forged payloads from interning and strips whitespace in multiline base64 on restore", async () => {
    const multilineB64 = `data:image/png;base64,\n${"AAAA".repeat(40)}\n${"BBBB".repeat(40)}`;
    const unsafeSvgInSingleQuotes = `data:image/svg+xml,<svg onload="alert(1)">${"x".repeat(300)}</svg>`;
    const forgedToken = `data:image/png;base64,KARAKEEPDATAURIREF${"0".repeat(24)}00000000${"A".repeat(130)}`;
    const html = [
      `<img id="multi" src="${multilineB64}">`,
      `<img id="unsafe" src='${unsafeSvgInSingleQuotes}'>`,
      `<img id="forged" src="${forgedToken}">`,
    ].join("");

    const buf = Buffer.from(html, "utf8");
    const pre = preprocessHtmlBuffer(buf, { internDataImages: true });

    // Only multilineB64 should be interned; unsafe SVG stays verbatim for
    // DOMPurify, and forgedToken (short, wrong nonce) is not treated as a ref.
    expect(pre.internedCount).toBe(1);
    expect(pre.htmlContent).toContain(unsafeSvgInSingleQuotes);
    expect(pre.htmlContent).toContain(forgedToken);

    const restored = await pre.vault.resolveString(
      pre.htmlContent,
      async (start, end) => buf.subarray(start, end),
    );
    expect(restored).toContain(
      `src="data:image/png;base64,${"AAAA".repeat(40)}${"BBBB".repeat(40)}"`,
    );
    expect(restored).toContain(forgedToken);
  });

  test("preprocessHtmlFile reads from disk and resolveToFile streams restored output back to disk", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "karakeep-pre-test-"));
    try {
      const inPath = path.join(tmpDir, "in.html");
      const outPath = path.join(tmpDir, "out.html");
      const html = `<html><head><meta property="og:image" content="${bigJpeg}"><style>body{}</style></head><body><article><img src="${bigPng}"></article></body></html>`;
      await writeFile(inPath, html, "utf8");

      const pre = await preprocessHtmlFile(inPath);
      expect(pre.internedCount).toBe(2);
      expect(pre.htmlContent).not.toContain("IjKl90+/".repeat(10));

      await pre.vault.resolveToFile(pre.htmlContent, inPath, outPath);
      const restored = await readFile(outPath, "utf8");
      expect(restored).toContain(
        `<meta property="og:image" content="${bigJpeg}">`,
      );
      expect(restored).toContain(`<img src="${bigPng}">`);
      expect(restored).not.toContain("<style>");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("preserves trailing-whitespace script types, token boundaries for data: URIs, lazy/adapter image attrs, and padded closing tags", async () => {
    const paddedClose = "x".repeat(2048);
    const html = [
      `<!doctype html><html><head>`,
      `<script type="application/ld+json ">{"@type":"Article"}</script>`,
      `<script type="application/json ">{"ok":true}</script>`,
      `<link rel="canonical" href="https://example.com/?q=data:text/plain,hello">`,
      `<style>body{color:red}</style data-pad="${paddedClose}">`,
      `<script>dropMe()</script data-pad="${paddedClose}">`,
      `<script>window.ytInitialData={};</script data-pad="${paddedClose}">`,
      `</head><body>`,
      `<div style="--data:${"a".repeat(300)};background:url(${bigWebp})" title="Metadata: ${"b".repeat(300)}">`,
      `<img id="landingImage" data-old-hires="${bigJpeg}" data-src="${bigPng}" src="x">`,
      `</div></body></html>`,
    ].join("");

    const buf = Buffer.from(html, "utf8");
    const pre = preprocessHtmlBuffer(buf, { internDataImages: true });
    // Trailing-whitespace JSON-LD / JSON scripts kept.
    expect(pre.htmlContent).toContain('"@type":"Article"');
    expect(pre.htmlContent).toContain('{"ok":true}');
    // Padded closing tags on <style> and <script> handled cleanly.
    expect(pre.htmlContent).not.toContain("color:red");
    expect(pre.htmlContent).not.toContain("dropMe()");
    expect(pre.htmlContent).toContain("window.ytInitialData={};");
    // Token-boundary check: URLs, CSS custom properties, and prose not mangled.
    expect(pre.htmlContent).toContain(
      '<link rel="canonical" href="https://example.com/?q=data:text/plain,hello">',
    );
    expect(pre.htmlContent).toContain(`--data:${"a".repeat(300)}`);
    expect(pre.htmlContent).toContain(`title="Metadata: ${"b".repeat(300)}"`);
    // Real CSS url(data:...) still stripped.
    expect(pre.htmlContent).toContain("background:url(about:blank)");
    // Adapter / lazy image attributes interned and restorable (not about:blank).
    expect(pre.internedCount).toBe(2);
    expect(pre.htmlContent).not.toContain('data-old-hires="about:blank"');
    expect(pre.htmlContent).not.toContain('data-src="about:blank"');

    const restored = await pre.vault.resolveString(
      pre.htmlContent,
      async (start, end) => buf.subarray(start, end),
    );
    expect(restored).toContain(`data-old-hires="${bigJpeg}"`);
    expect(restored).toContain(`data-src="${bigPng}"`);
  });
});

describe("HTML preprocessor fuzzing and security invariants", () => {
  function makeRng(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick<T>(rng: () => number, arr: readonly T[]): T {
    return arr[Math.floor(rng() * arr.length)];
  }

  function randInt(rng: () => number, min: number, max: number): number {
    return min + Math.floor(rng() * (max - min + 1));
  }

  function makeB64(rng: () => number, len: number, withWs = false): string {
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let out = "";
    for (let i = 0; i < len; i++) {
      if (withWs && i > 0 && i % 40 === 0) {
        out += pick(rng, ["\n", " ", "\r\n", "\t"]);
      }
      out += alphabet[Math.floor(rng() * alphabet.length)];
    }
    return out;
  }

  function generateRandomHtml(
    rng: () => number,
    allowUnclosed: boolean,
  ): string {
    const n = randInt(rng, 4, 18);
    const parts: string[] = [];
    const bigB64 = () => makeB64(rng, randInt(rng, 260, 360), rng() < 0.25);
    const smallB64 = () => makeB64(rng, randInt(rng, 8, 60), false);

    for (let i = 0; i < n; i++) {
      switch (randInt(rng, 0, 20)) {
        case 0:
          parts.push(
            pick(rng, [
              "Hello world ",
              "Café 日本語 🚀🎉 ",
              "İ unicode ",
              "1 < 2 && 3 > 2 ",
              "<3 heart ",
            ]),
          );
          break;
        case 1:
          parts.push(
            `<!-- ${pick(rng, ["comment", "<style>x</style>", "<script>y</script>", "🚀"])} -->`,
          );
          break;
        case 2:
          parts.push(`<![CDATA[<style>a</style><script>b</script>]]>`);
          break;
        case 3:
          parts.push(
            `<${pick(rng, ["style", "STYLE"])}${pick(rng, ["", ' media=x"'])}>${pick(rng, ["body{color:red}", "/* </stylesheet> */", `url(data:font/woff2;base64,${bigB64()})`])}</style${pick(rng, ["", ' data-pad="abcdef"'])}>`,
          );
          break;
        case 4: {
          const attr = pick(rng, [
            "",
            ' src="https://cdn.example.com/a.js"',
            ' type="application/ld+json"',
            ' type="application/ld+json "',
            " type='application/json; charset=utf-8'",
            ' type="math/tex"',
            ' id="initial-state"',
            ' data-type="application/ld+json"',
          ]);
          const body = pick(rng, [
            "var x = 1;",
            '{"x":"<!--<script></script><style>"}',
            '$RC("B:0","S:0")',
            "window.ytInitialData = {};",
            "var y = '</scripting>';",
          ]);
          parts.push(
            `<script${attr}>${body}</script${pick(rng, ["", ' data-z="123"'])}>`,
          );
          break;
        }
        case 5:
          parts.push(
            `<svg><style/><script/><script type="application/json"/><image href="data:image/png;base64,${bigB64()}"/></svg>`,
          );
          break;
        case 6:
          parts.push(
            `<select><style>ignored</select><p>after</p><style>.drop{}</style>`,
          );
          break;
        case 7: {
          const tag = pick(rng, ["textarea", "title", "xmp", "noframes"]);
          parts.push(`<${tag}><style>.keep{}</style></${tag}>`);
          break;
        }
        case 8:
          parts.push(
            `<iframe srcdoc="<html><body><img src=&quot;data:image/jpeg;base64,${bigB64()}&quot;></body></html>"></iframe>`,
          );
          break;
        case 9:
          parts.push(
            `<link rel="${pick(rng, ["icon", "stylesheet", "canonical"])}" href="${pick(
              rng,
              [
                `data:image/png;base64,${bigB64()}`,
                `data:text/css;base64,${bigB64()}`,
                "https://example.com/?q=data:text/plain,hello",
              ],
            )}">`,
          );
          break;
        case 10: {
          const attr = pick(rng, [
            "src",
            "poster",
            "data-old-hires",
            "data-src",
          ]);
          const uri = pick(rng, [
            `data:image/jpeg;base64,${bigB64()}`,
            `DATA:IMAGE/PNG;BASE64,${bigB64()}`,
            `data:image/gif;base64,${smallB64()}`,
            `data:image/svg+xml,%3Csvg%3E${"A".repeat(280)}%3C%2Fsvg%3E`,
            `data:image/svg+xml,<svg onload="alert(1)">${"x".repeat(280)}</svg>`,
            `data:video/mp4;base64,${smallB64()}`,
            `data:text/html;base64,${bigB64()}`,
            "https://example.com/photo.jpg",
          ]);
          const q = uri.includes('"') ? "'" : '"';
          parts.push(`<img ${attr}=${q}${uri}${q} alt="ok">`);
          break;
        }
        case 11:
          parts.push(
            `<img srcset="data:image/jpeg;base64,${bigB64()} 1x, data:image/webp;base64,${bigB64()} 2x">`,
          );
          break;
        case 12:
          parts.push(
            `<meta property="og:image" content="data:image/jpeg;base64,${bigB64()}">`,
          );
          break;
        case 13:
          parts.push(
            `<div style="background-image:url(data:image/webp;base64,${bigB64()});--data:${"a".repeat(280)}">x</div>`,
          );
          break;
        case 14:
          parts.push(
            `<div title="Metadata: ${"b".repeat(280)} data:text/plain,hi">z</div>`,
          );
          break;
        case 15:
          parts.push(
            `<a href="data:image/png;base64,${bigB64()}">disallowed</a>`,
          );
          break;
        case 16:
          if (allowUnclosed && i === n - 1) {
            parts.push(
              pick(rng, [
                "<style>unclosed<p>keep</p>",
                "<script>unclosed<p>keep</p>",
                "<style>x</style unclosed-close-tag",
                "<!-- unclosed comment <style>x</style>",
                '<div attr="unclosed',
                "<plaintext><style>kept</style>",
              ]),
            );
          }
          break;
        default:
          parts.push(`<div class="main" data-id="${i}">Text</div>`);
          break;
      }
    }
    return parts.join("");
  }

  test("seeded structured HTML fuzzing preserves vault bounds and round-trip restoration", async () => {
    const rng = makeRng(0xdeadbeef);
    for (let i = 0; i < 300; i++) {
      const buf = Buffer.from(generateRandomHtml(rng, true), "utf8");
      const pre = preprocessHtmlBuffer(buf, { internDataImages: true });

      for (const entry of pre.vault.entries) {
        expect(entry.byteStart).toBeGreaterThanOrEqual(0);
        expect(entry.byteEnd).toBeLessThanOrEqual(buf.length);
        expect(entry.byteStart).toBeLessThan(entry.byteEnd);
      }

      const restored = await pre.vault.resolveString(
        pre.htmlContent,
        async (s, e) => buf.subarray(s, e),
      );
      // No vault placeholders may remain after full restoration.
      expect(restored).not.toContain(pre.vault.nonce);
    }
  });

  test("seeded malformed-markup chaos fuzzing handles arbitrary tag/attribute soup without throwing", async () => {
    const atoms = [
      "<",
      ">",
      "</",
      "<!",
      "<!--",
      "-->",
      "<![CDATA[",
      "]]>",
      '"',
      "'",
      "=",
      "/",
      " ",
      "\n",
      "(",
      ")",
      ",",
      ":",
      ";",
      "style",
      "script",
      "svg",
      "select",
      "iframe",
      "plaintext",
      "img",
      "link",
      "src",
      "srcset",
      "srcdoc",
      "href",
      "type",
      "data:",
      "DATA:",
      "image/png;base64,",
      "video/mp4;base64,",
      "application/ld+json",
      "ytInitial",
      "A".repeat(270),
      "🚀",
      "İ",
    ];

    const rng = makeRng(0xfeedface);
    for (let i = 0; i < 500; i++) {
      const len = randInt(rng, 5, 35);
      let s = "";
      for (let j = 0; j < len; j++) {
        s += pick(rng, atoms);
      }
      const buf = Buffer.from(s, "utf8");
      const pre = preprocessHtmlBuffer(buf, { internDataImages: true });
      for (const entry of pre.vault.entries) {
        expect(entry.byteStart).toBeGreaterThanOrEqual(0);
        expect(entry.byteEnd).toBeLessThanOrEqual(buf.length);
        expect(entry.byteStart).toBeLessThan(entry.byteEnd);
      }
      const restored = await pre.vault.resolveString(
        pre.htmlContent,
        async (start, end) => buf.subarray(start, end),
      );
      expect(restored).not.toContain(pre.vault.nonce);
    }
  });

  test("restored interned HTML is always idempotent under DOMPurify (including uppercase DATA: schemes)", async () => {
    const rng = makeRng(0xcafebabe);
    const dom = new JSDOM("");
    const purify = DOMPurify(dom.window);
    try {
      for (let i = 0; i < 150; i++) {
        const buf = Buffer.from(generateRandomHtml(rng, false), "utf8");
        const pre = preprocessHtmlBuffer(buf, { internDataImages: true });
        const sanitized = purify.sanitize(pre.htmlContent);
        const restored = await pre.vault.resolveString(
          sanitized,
          async (s, e) => buf.subarray(s, e),
        );
        expect(purify.sanitize(restored)).toBe(restored);
      }
    } finally {
      dom.window.close();
    }
  }, 15_000);

  test("handles large padded closing tags and repeated attributes in linear time", () => {
    const paddedStyle = `<style>${"a".repeat(200_000)}</style data-pad="${"b".repeat(200_000)}"><p>ok</p>`;
    const paddedScript = `<script>${"a".repeat(200_000)}</script data-pad="${"b".repeat(200_000)}"><p>ok</p>`;
    const manyAttrs = `<div class="main">Text</div>`.repeat(20_000);

    for (const html of [paddedStyle, paddedScript]) {
      const res = preprocessHtmlBuffer(Buffer.from(html, "utf8"), {
        internDataImages: true,
      });
      expect(res.htmlContent).toBe("<p>ok</p>");
    }

    const attrsRes = preprocessHtmlBuffer(Buffer.from(manyAttrs, "utf8"), {
      internDataImages: true,
    });
    expect(attrsRes.htmlContent.length).toBe(manyAttrs.length);
  });
});
