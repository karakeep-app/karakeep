import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

  test("produces byte-for-byte identical output across arbitrary chunk sizes (including 1-byte chunks)", async () => {
    const complexHtml = [
      `<!doctype html><!-- comment with <style> and — emoji 🚀 --><html><head>`,
      `<title>Héllo 世界 &lt;style&gt;</title>`,
      `<meta property="og:image" content="${bigJpeg}">`,
      `<style>body { background: url(${bigWebp}); }</style>`,
      `<script src="https://cdn.example.com/bundle.js"></script>`,
      `<script>var drop = 1;</script>`,
      `<script type="application/ld+json">{"x":"<!--<script></script><style>"}</script>`,
      `<script>window.ytInitialData = {"ok":true};</script>`,
      `</head><body>`,
      `<svg><style/><script/><image href="${bigPng}"/></svg>`,
      `<select><style>ignored</select>`,
      `<div style="background:url(${bigWebp});color:red">`,
      `<img src="${bigJpeg}" srcset="${bigJpeg} 1x, ${bigWebp} 2x">`,
      `<video src="data:video/mp4;base64,AAAA"></video>`,
      `<iframe srcdoc="<p>nested ${bigPng}</p>">fallback</iframe>`,
      `<p>Unicode café 日本語 🎉</p>`,
      `</div></body></html>`,
    ].join("");

    const buf = Buffer.from(complexHtml, "utf8");
    const baseline = preprocessHtmlBuffer(buf, { internDataImages: true });
    const baselineRestored = await baseline.vault.resolveString(
      baseline.htmlContent,
      async (start, end) => buf.subarray(start, end),
    );

    for (const chunkSize of [1, 2, 3, 7, 17, 64, 257]) {
      const chunked = preprocessHtmlBuffer(buf, {
        internDataImages: true,
        chunkSize,
      });
      expect(chunked.internedCount).toBe(baseline.internedCount);
      expect(chunked.replacementCount).toBe(baseline.replacementCount);
      expect(chunked.replacedBytes).toBe(baseline.replacedBytes);

      const chunkedRestored = await chunked.vault.resolveString(
        chunked.htmlContent,
        async (start, end) => buf.subarray(start, end),
      );
      expect(chunkedRestored).toBe(baselineRestored);
    }
  });

  test("preprocessHtmlFile streams from disk and resolveToFile streams restored output back to disk", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "karakeep-pre-test-"));
    try {
      const inPath = path.join(tmpDir, "in.html");
      const outPath = path.join(tmpDir, "out.html");
      const html = `<html><head><meta property="og:image" content="${bigJpeg}"><style>body{}</style></head><body><article><img src="${bigPng}"></article></body></html>`;
      await writeFile(inPath, html, "utf8");

      const pre = await preprocessHtmlFile(inPath, { chunkSize: 37 });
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

  test("preserves trailing-whitespace script types, token boundaries for data: URIs, lazy/adapter image attrs, and padded closing tags across chunks", async () => {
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
    for (const chunkSize of [buf.length, 31, 128]) {
      const pre = preprocessHtmlBuffer(buf, {
        internDataImages: true,
        chunkSize,
      });
      // Trailing-whitespace JSON-LD / JSON scripts kept.
      expect(pre.htmlContent).toContain('"@type":"Article"');
      expect(pre.htmlContent).toContain('{"ok":true}');
      // Padded closing tags on <style> and <script> handled cleanly across chunks.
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
    }
  });
});
