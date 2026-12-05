import { describe, expect, test } from "vitest";

import {
  extractReadableContent,
  sanitizeProvidedContent,
} from "./readableContent";

const paragraph =
  "A long enough article paragraph with complete sentences so extraction keeps it cleanly and assesses readability properly.";

describe("extractReadableContent", () => {
  test("keeps an archived image without changing live lazy loading", () => {
    // Lossless 64 x 64 WebP, smaller than the usual lazy-placeholder cutoff.
    const embedded =
      "data:image/webp;base64,UklGRiAAAABXRUJQVlA4TBQAAAAvP8APAAcQEf0PAAnh/3stov+pHw==";
    const remote = "https://images.example.org/photo.webp";
    const html = `<article><h1>Test image</h1><p>${paragraph}</p>
      <img src="${embedded}" data-src="${remote}"><p>${paragraph}</p></article>`;
    const url = "https://example.org/article";
    expect(
      extractReadableContent(html, url, { fromArchive: true }).readableContent
        ?.content,
    ).toContain(`src="${embedded}"`);
    expect(
      extractReadableContent(html, url).readableContent?.content,
    ).toContain(`src="${remote}"`);
  });

  test("keeps a larger embedded archive image instead of its lazy URL", () => {
    // 120 x 80 WebP with a 472-character base64 payload.
    const embedded =
      "data:image/webp;base64,UklGRlgBAABXRUJQVlA4IEwBAADwDQCdASp4AFAAPmEqj0WkIyGbnyy4QAYEsgBiER6/L/xy8Jg5Pxc/HLfO4YFiA/gH5Adf/nxn9myQD9VfQA/QDt/8oABxkpJAEDGkVEUKNUwAQ8Gxrubu6lz1Tkrc3d3d3d0Ct9v/1FTPVdXVcdH+ezvU/cTEi8AA/vp5UQ/bJNpnrWKYZkx9Ht4SsBeXJaachnLzvh75C/O+H1J1Ac8XcmcCHK89Iezf/onXrBC//onXr3O3JqcXv6crAL4ZgaESYGeiwwzf9wq9zf5NKxC0AMbFLi2L6nGKZV9JD7Rr0VOEl41XqtsvppH3/r/KFQUdzpbtnIW7W9uf9Olf//rLhzwnMXrqZ8wYFJnYBTi421oNOGcsjAmSn9KlhPtARGLmbh+30OUO0BQD8ORKMq39VTAQFuFd6811GWJVXxAufWTxWOEZKRS6ISAAAA==";
    const remote = "https://images.example.org/photo.webp";
    const html = `<article><h1>Test image</h1><p>${paragraph}</p>
      <img src="${embedded}" data-src="${remote}"><p>${paragraph}</p></article>`;
    const { readableContent } = extractReadableContent(
      html,
      "https://example.org/article",
      { fromArchive: true },
    );
    expect(readableContent?.content).toContain(` src="${embedded}"`);
    expect(readableContent?.content).not.toContain(` src="${remote}"`);
  });

  test("uses the lazy URL for a one-pixel archive placeholder", () => {
    const placeholder =
      "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAAcQEf0PRET/Aw==";
    const remote = "https://images.example.org/photo.webp";
    const html = `<article><h1>Test image</h1><p>${paragraph}</p>
      <img src="${placeholder}" data-src="${remote}"><p>${paragraph}</p></article>`;
    const { readableContent } = extractReadableContent(
      html,
      "https://example.org/article",
      { fromArchive: true },
    );
    expect(readableContent?.content).toContain(` src="${remote}"`);
    expect(readableContent?.content).not.toContain(` src="${placeholder}"`);
  });

  test.each([
    [
      "png",
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAAAAABX3VL4AAAADklEQVR4nGP4/5/h/38AC/oD/eAlihAAAAAASUVORK5CYII=",
    ],
    [
      "jpeg",
      "/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEwAAQEAAAAAAAAAAAAAAAAAAAAGAQEBAAAAAAAAAAAAAAAAAAAGBxABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIABAAEAMBIgACEQADEQD/2gAMAwEAAhEDEQA/AIsATX9//9k=",
    ],
    ["gif", "R0lGODlhAgACAIAAAExpcf8AACH5BAUAAAAALAAAAAACAAIAAAICjFMAOw=="],
    [
      "avif",
      "AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAACQAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAsbWRhdBIACgc4ADaQENBpMhcZQmMEwAA0AACQQMkcYUuNGtYQVLH7IA==",
    ],
  ])("keeps an embedded %s in an archive only", (type, fixture) => {
    let payload = fixture;
    if (type === "jpeg") {
      // A 4 KiB JPEG comment puts dimensions beyond the short prefix.
      const bytes = Buffer.from(payload, "base64");
      payload = Buffer.concat([
        bytes.subarray(0, 2),
        Buffer.from([0xff, 0xfe, 0x10, 0x02]),
        Buffer.alloc(4096),
        bytes.subarray(2),
      ]).toString("base64");
    }
    const embedded = `data:image/${type};base64,${payload}`;
    const remote = "https://images.example.org/photo.webp";
    const html = `<article><h1>Test image</h1><p>${paragraph}</p>
      <img src="${embedded}" data-src="${remote}"><p>${paragraph}</p></article>`;
    const url = "https://example.org/article";
    const archived = extractReadableContent(html, url, { fromArchive: true });
    expect(archived.readableContent?.content).toContain(` src="${embedded}"`);
    expect(archived.readableContent?.content).not.toContain(` src="${remote}"`);
    expect(
      extractReadableContent(html, url).readableContent?.content,
    ).toContain(` src="${remote}"`);
    const wrongType = type === "png" ? "gif" : "png";
    const mismatched = extractReadableContent(
      html.replace(embedded, `data:image/${wrongType};base64,${payload}`),
      url,
      { fromArchive: true },
    );
    expect(mismatched.readableContent?.content).toContain(` src="${remote}"`);
  });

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
});
