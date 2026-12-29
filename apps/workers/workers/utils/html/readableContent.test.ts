import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { describe, expect, test } from "vitest";

import { preprocessHtmlBuffer } from "./htmlPreprocess";
import { parseSubprocessIpcOutputSchema } from "./parseHtmlSubprocessIpc";
import { runParseSubprocess } from "./parseSubprocess";
import {
  extractReadableContent,
  sanitizeProvidedContent,
} from "./readableContent";

const paragraph =
  "A long enough article paragraph with complete sentences so extraction keeps it cleanly and assesses readability properly.";

describe("extractReadableContent", () => {
  test("renders MathJax math/tex scripts into MathML via defuddle/node", () => {
    const html = `
      <html>
        <head><meta property="og:type" content="article"></head>
        <body>
          <article>
            <h1>Physics Note</h1>
            <p>${paragraph}</p>
            <p>Energy equivalence: <script type="math/tex">E = mc^2</script></p>
            <p>${paragraph}</p>
            <p>${paragraph}</p>
          </article>
        </body>
      </html>
    `;

    const result = extractReadableContent(
      html,
      "https://example.com/physics-note",
    );
    expect(result.readableContent).not.toBeNull();
    expect(result.readableContent?.content).toContain("<math");
    expect(result.readableContent?.content).toContain("<mrow>");
    expect(result.readableContent?.content).toContain("<mi>E</mi>");
  });

  test("falls back to Readability with an intact document when Defuddle returns empty", () => {
    // Defuddle strips trailing headings, so a page containing only an <h1>
    // yields empty output from Defuddle and exercises the Readability fallback.
    const html = `<html><body><main><h1>Only a heading</h1></main></body></html>`;

    const result = extractReadableContent(html, "https://example.com/tiny");
    expect(result.readableContent?.content).toContain("Only a heading");
  });

  test("handles HTML fragments, empty input, and relative URLs with base href", () => {
    const emptyResult = extractReadableContent("", "https://example.com/empty");
    expect(emptyResult.readableContent).toBeNull();
    expect(emptyResult.readerViewAssessment.status).toBe("unavailable");

    const fragment = `<article><h1>Fragment</h1><p>${paragraph}</p><p>${paragraph}</p><a href="next.html">Next</a></article>`;
    const fragResult = extractReadableContent(
      fragment,
      "https://example.com/posts/first.html",
    );
    expect(fragResult.readableContent?.content).toContain(
      'href="https://example.com/posts/next.html"',
    );

    // Valid HTML5 that omits <body>, and malformed HTML with content after </body>.
    const bodyContent = `<div id="root"><h1>Omitted Body</h1>${Array.from({ length: 6 }, () => `<p>${paragraph}</p>`).join("")}</div>`;
    for (const html of [
      `<html><head><title>No Body Tag</title></head>${bodyContent}</html>`,
      `<html><head><title>After Body</title></head><body></body>${bodyContent}</html>`,
    ]) {
      const result = extractReadableContent(
        html,
        "https://example.com/posts/body-reparent",
      );
      expect(result.readableContent?.content).toContain("Omitted Body");
      expect(result.readableContent?.content).toContain("article paragraph");
      expect(result.readerViewAssessment.status).toBe("readable");
    }

    // Content appearing between </head> and <body> keeps original order.
    const preBodyHtml = `<html><head><title>Order</title></head><p>FIRST_PARAGRAPH ${paragraph}</p><body><p>SECOND_PARAGRAPH ${paragraph}</p></body></html>`;
    const preBodyResult = extractReadableContent(
      preBodyHtml,
      "https://example.com/posts/order",
    );
    const orderedContent = preBodyResult.readableContent?.content ?? "";
    expect(orderedContent.indexOf("FIRST_PARAGRAPH")).toBeGreaterThanOrEqual(0);
    expect(orderedContent.indexOf("SECOND_PARAGRAPH")).toBeGreaterThan(
      orderedContent.indexOf("FIRST_PARAGRAPH"),
    );
  });

  test("unwraps hidden modal wrappers on Facebook and Threads without dropping non-login dialogs", () => {
    const fbHtml = `
      <html>
        <body>
          <div id="scrollview" aria-hidden="true">
            <div role="dialog" aria-modal="true">
              <div role="article">
                <p>POST_BODY ${paragraph}</p>
                <p>${paragraph}</p>
              </div>
            </div>
          </div>
          <div role="dialog" aria-modal="true">
            <form action="/login">
              <input type="text" name="email" />
              <input type="password" name="pass" />
              <button>Log in</button>
            </form>
          </div>
        </body>
      </html>
    `;
    const fbResult = extractReadableContent(
      fbHtml,
      "https://www.facebook.com/example/posts/123",
    );
    expect(fbResult.readableContent?.content).toContain("POST_BODY");
    expect(fbResult.readableContent?.content).not.toContain("Log in");

    // A non-login dialog whose text contains "log in" as a substring (e.g.
    // "Catalog information") must not be deleted as a login overlay.
    const fbCatalogHtml = `
      <html>
        <body>
          <div role="dialog">
            <p>Catalog information: ${paragraph} ${paragraph}</p>
          </div>
        </body>
      </html>
    `;
    const fbCatalogResult = extractReadableContent(
      fbCatalogHtml,
      "https://www.facebook.com/photo/?fbid=123",
    );
    expect(fbCatalogResult.readableContent?.content).toContain(
      "Catalog information",
    );

    const threadsHtml = `
      <html>
        <body>
          <div id="scrollview" aria-hidden="true">
            <article>
              <p>THREADS_POST ${paragraph}</p>
              <p>${paragraph}</p>
            </article>
          </div>
        </body>
      </html>
    `;
    const threadsResult = extractReadableContent(
      threadsHtml,
      "https://www.threads.com/@user/post/123",
    );
    expect(threadsResult.readableContent?.content).toContain("THREADS_POST");
  });

  test("sanitizes provided HTML and assesses reader view", () => {
    const provided = `<script>alert(1)</script>${Array.from({ length: 5 }, () => `<p>${paragraph}</p>`).join("")}`;
    const source = `<html><head><meta property="og:type" content="article"></head><body><article>${provided}</article></body></html>`;

    const result = sanitizeProvidedContent(
      provided,
      source,
      "https://example.com/posts/provided",
    );
    expect(result.readableContent.content).not.toContain("<script>");
    expect(result.readableContent.content).toContain("article paragraph");
    expect(result.readerViewAssessment.status).toBe("readable");
  });

  test("preserves archived article data images while dropping sidebar images and disallowed anchor data URIs", async () => {
    const articleGif = `data:image/gif;base64,${"R0lGODlh".repeat(50)}`;
    const articleJpeg = `data:image/jpeg;base64,${"ArtJpeg1".repeat(50)}`;
    const pictureWebp = `data:image/webp;base64,${"UklGRh4A".repeat(50)}`;
    const sidebarJpeg = `data:image/jpeg;base64,${"SideBarJ".repeat(50)}`;
    const tinyPlaceholderGif =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

    const html = `
      <!doctype html>
      <html>
        <head><meta property="og:type" content="article"><title>Archived Post</title></head>
        <body>
          <main>
            <article>
              <h1>Archived Post</h1>
              <p>${paragraph}</p>
              <img src="${articleGif}" data-lazy="https://remote.example.com/should-not-replace.gif" alt="Archived GIF">
              <img src="${tinyPlaceholderGif}" data-lazy="https://remote.example.com/lazy-loaded.jpg" alt="Lazy Photo">
              <picture>
                <source srcset="${pictureWebp} 2x">
                <img src="${articleJpeg}" alt="Picture Hero">
              </picture>
              <a href="${sidebarJpeg}">Disallowed data link</a>
              <p>${paragraph}</p>
              <p>${paragraph}</p>
              <p>${paragraph}</p>
            </article>
            <aside class="sidebar">
              <img src="${sidebarJpeg}" alt="Sidebar Ad">
            </aside>
          </main>
        </body>
      </html>
    `;

    const buf = Buffer.from(html, "utf8");
    const pre = preprocessHtmlBuffer(buf, { internDataImages: true });
    const extracted = extractReadableContent(
      pre.htmlContent,
      "https://example.com/posts/archived",
      { alreadyPreprocessed: true },
    );
    expect(extracted.readableContent).not.toBeNull();
    expect(extracted.readerViewAssessment.status).toBe("readable");

    const restored = await pre.vault.resolveString(
      extracted.readableContent!.content,
      async (start, end) => buf.subarray(start, end),
    );
    // Real archived GIF preserved (not overwritten by data-lazy) and restored.
    expect(restored).toContain(`src="${articleGif}"`);
    expect(restored).not.toContain("should-not-replace.gif");
    // Tiny 1x1 placeholder replaced by data-lazy.
    expect(restored).toContain("https://remote.example.com/lazy-loaded.jpg");
    // Picture img preserved and restored.
    expect(restored).toContain(`src="${articleJpeg}"`);
    // Sidebar image and disallowed <a href="data:..."> were dropped and not restored.
    expect(restored).not.toContain(sidebarJpeg);
  });

  test("offline parsing keeps the snapshot without calling the Reddit API", async () => {
    const requests: (string | undefined)[] = [];
    await using proxy = createServer((req, res) => {
      requests.push(req.url);
      res.writeHead(403).end();
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const address = proxy.address();
    if (!address || typeof address === "string") {
      throw new Error("Missing proxy port");
    }
    const parsed = await runParseSubprocess(
      `<html><head><title>Saved post</title></head><body>
        <article><p>${paragraph} <a href="/more">More</a></p></article>
      </body></html>`,
      "http://reddit.invalid/r/news/comments/example/",
      "test-offline",
      AbortSignal.timeout(15_000),
      {
        httpProxy: `http://127.0.0.1:${address.port}`,
        httpsProxy: undefined,
        noProxy: undefined,
      },
      { offline: true },
    );
    expect(requests).toEqual([]);
    expect(parsed.metadata.title).toBe("Saved post");
    expect(parsed.readableContent?.content).toContain(
      "http://reddit.invalid/more",
    );
  }, 20_000);

  test("parseHtmlSubprocess processes SingleFile archive and restores og:image and article images via file IPC", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "karakeep-subproc-"));
    try {
      const htmlPath = path.join(tmpDir, "page.html");
      const contentPath = path.join(tmpDir, "content.html");
      const ogImg = `data:image/jpeg;base64,${"OgBanner".repeat(80)}`;
      const articleImg = `data:image/png;base64,${"ArticleP".repeat(80)}`;
      const sidebarImg = `data:image/jpeg;base64,${"SidebarX".repeat(80)}`;
      const fontData = `data:font/woff2;base64,${"FontData".repeat(200)}`;

      const html = `<!doctype html>
        <html>
          <head>
            <meta charset="utf-8">
            <title>SingleFile End-to-End</title>
            <meta property="og:type" content="article">
            <meta property="og:title" content="SingleFile End-to-End">
            <meta property="og:image" content="${ogImg}">
            <link rel="stylesheet" href="data:text/css;base64,${"Q1NT".repeat(200)}">
            <style>@font-face{src:url(${fontData})}</style>
          </head>
          <body>
            <main>
              <article>
                <h1>SingleFile End-to-End</h1>
                <p>${paragraph}</p>
                <figure><img src="${articleImg}" alt="Diagram"><figcaption>Diagram</figcaption></figure>
                <p>${paragraph}</p>
                <p>${paragraph}</p>
                <p>${paragraph}</p>
              </article>
              <aside>
                <img src="${sidebarImg}" alt="Sidebar">
                <iframe srcdoc="<html><body><img src=&quot;${sidebarImg}&quot;></body></html>"></iframe>
              </aside>
            </main>
          </body>
        </html>`;
      await writeFile(htmlPath, html, "utf8");

      const scriptPath = fileURLToPath(
        new URL("../../../scripts/parseHtmlSubprocess.ts", import.meta.url),
      );
      const result = await execa(
        process.execPath,
        ["--import", "tsx", scriptPath],
        {
          input: JSON.stringify({
            htmlPath,
            readableContentPath: contentPath,
            url: "https://example.com/singlefile-e2e",
            jobId: "test-singlefile-e2e",
          }),
          reject: false,
          timeout: 25_000,
        },
      );
      expect(result.exitCode, result.stderr).toBe(0);

      const parsed = parseSubprocessIpcOutputSchema.parse(
        JSON.parse(result.stdout),
      );
      expect(parsed.metadata.title).toBe("SingleFile End-to-End");
      expect(parsed.metadata.image).toBe(ogImg);
      expect(parsed.readableContentInFile).toBe(true);
      expect(parsed.readableContent).toBeNull();
      expect(parsed.readerViewAssessment?.status).toBe("readable");

      const contentHtml = await readFile(contentPath, "utf8");
      expect(contentHtml).toContain(`src="${articleImg}"`);
      expect(contentHtml).not.toContain(sidebarImg);
      expect(contentHtml).not.toContain("FontData");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);
});
