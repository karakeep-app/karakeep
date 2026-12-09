import { Readability } from "@mozilla/readability";
import { describe, expect, test, vi } from "vitest";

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

  test("prefers Readability over Defuddle when Defuddle returns only a standfirst", () => {
    // Simulates the IndieWire pattern from issue #3507: schema.org articleBody
    // is set to a short standfirst (dek), but the actual article content is in
    // the page body with no recognizable content container.  Defuddle picks up
    // the standfirst; Readability finds the full article.
    //
    // The standfirst is 234 characters — the upper bound reported in #3507 —
    // so the test locks the DEFUDDLE_SUBSTANTIVE_MIN_LENGTH = 300 threshold.
    const standfirst =
      "A deliberately long standfirst mirroring the IndieWire pattern from the bug report, long enough to sit at the upper bound of what Defuddle returns from schema.org articleBody when no content container is found.";
    const fullParagraphs = Array.from(
      { length: 8 },
      (_, i) =>
        `<p>Article paragraph ${i + 1} with enough text to be substantive. ${paragraph}</p>`,
    ).join("\n");

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta property="og:type" content="article">
          <title>Test Article</title>
          <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "NewsArticle",
            "headline": "Test Article Headline",
            "articleBody": "${standfirst}"
          }
          </script>
        </head>
        <body>
          <div class="page-content">
            <h1>Test Article Headline</h1>
            <p class="standfirst">${standfirst}</p>
            ${fullParagraphs}
          </div>
        </body>
      </html>
    `;

    const result = extractReadableContent(html, "https://example.com/article");

    // Should extract the full article, not just the standfirst.
    expect(result.readableContent).not.toBeNull();
    const content = result.readableContent!.content;

    expect(content).toContain("Article paragraph 1");
    expect(content).toContain("Article paragraph 8");

    const textLength = content
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim().length;
    expect(textLength).toBeGreaterThan(standfirst.length * 5);
  });

  test("does not replace Defuddle article content with link-heavy Readability output from nav", () => {
    // Source page has a short article paragraph inside <article> and a
    // navigation block outside it with many links.  Defuddle extracts the
    // paragraph (below 300 chars); Readability may pick up the nav text
    // (longer, link-heavy).  The link-density cap must keep the article.
    const shortArticlePara =
      "A short article paragraph that Defuddle extracts from the article element. It is long enough to be substantive but below the 300-char threshold.";
    const navLinks = Array.from(
      { length: 10 },
      (_, i) =>
        `<a href="/section-${i}">Section ${i} link text for padding</a>`,
    ).join(" · ");

    const html = `
      <html>
        <head><meta property="og:type" content="article"></head>
        <body>
          <article>
            <p>${shortArticlePara}</p>
          </article>
          <nav>
            <h2>Site Navigation</h2>
            ${navLinks}
            <p>Additional nav description text to make Readability prefer this block due to its total character count exceeding the article paragraph.</p>
          </nav>
        </body>
      </html>
    `;

    const result = extractReadableContent(html, "https://example.com/article");

    expect(result.readableContent).not.toBeNull();
    const content = result.readableContent!.content;

    // The article paragraph must survive; nav text must not replace it.
    expect(content).toContain("short article paragraph");
    expect(content).not.toContain("Site Navigation");
    expect(content).not.toContain("Section 0");
  });

  test("does not call Readability when Defuddle output is substantive", async () => {
    // Spy on Readability.prototype.parse to confirm the fast path.
    const spy = vi.spyOn(Readability.prototype, "parse").mockReturnValue({
      content: "<p>Readability mock</p>",
      textContent: "Readability mock",
      length: 16,
      excerpt: "",
      byline: "",
      dir: "",
      title: "Mock",
      siteName: "",
      lang: "en",
      publishedTime: null,
    } as ReturnType<InstanceType<typeof Readability>["parse"]>);
    try {
      const html = `
        <html>
          <head><meta property="og:type" content="article"></head>
          <body>
            <article>
              <p>${paragraph}</p>
              <p>${paragraph}</p>
              <p>${paragraph}</p>
            </article>
          </body>
        </html>
      `;
      const result = extractReadableContent(html, "https://example.com/normal");

      expect(result.readableContent).not.toBeNull();
      expect(result.readableContent!.content).toContain("article paragraph");
      expect(result.readerViewAssessment.status).toBe("readable");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test("keeps Defuddle output when it is substantive", () => {
    const html = `
      <html>
        <head><meta property="og:type" content="article"></head>
        <body>
          <article>
            <p>${paragraph}</p>
            <p>${paragraph}</p>
            <p>${paragraph}</p>
          </article>
        </body>
      </html>
    `;

    const result = extractReadableContent(html, "https://example.com/normal");

    expect(result.readableContent).not.toBeNull();
    expect(result.readableContent!.content).toContain("article paragraph");
    expect(result.readerViewAssessment.status).toBe("readable");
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
