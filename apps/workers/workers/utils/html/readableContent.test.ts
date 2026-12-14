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
    // The standfirst is exactly 234 characters — the upper bound reported in
    // #3507 — to lock the DEFUDDLE_SUBSTANTIVE_MIN_LENGTH = 300 threshold.
    // If the threshold were lowered to 220-233, this test would catch it.
    const standfirst =
      "IndieWire pattern: a standfirst mirroring the bug report, just long enough to sit precisely at the upper bound of what Defuddle returns from schema.org articleBody when no recognizable content container is found on the page body text.";
    // Lock the exact length so the threshold is regression-proof.
    expect(standfirst.length).toBe(234);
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

  test("does not replace Defuddle with longer but link-heavy Readability output", async () => {
    // Spy on Readability to return content that is longer than Defuddle's
    // output but has high link density (>0.4). The link-density cap must
    // prevent replacement.
    const spy = vi.spyOn(Readability.prototype, "parse").mockReturnValue({
      content: `<p>Short base. <a href="/promo1">This is a very long promotional link text that takes up most of the content</a> <a href="/promo2">Another extremely long promotional link to inflate density</a> <a href="/promo3">Yet one more long promotional link text for good measure</a></p>`,
      textContent:
        "Short base. This is a very long promotional link text that takes up most of the content Another extremely long promotional link to inflate density Yet one more long promotional link text for good measure",
      length: 280,
      excerpt: "",
      byline: "",
      dir: "",
      title: "Promo",
      siteName: "",
      lang: "en",
      publishedTime: null,
    } as ReturnType<InstanceType<typeof Readability>["parse"]>);
    try {
      const shortArticlePara =
        "A short article paragraph that Defuddle extracts. It is below the 300-char threshold so Readability is tried, but the Readability output is link-heavy and must not replace it.";
      const html = `
        <html>
          <head><meta property="og:type" content="article"></head>
          <body>
            <article>
              <p>${shortArticlePara}</p>
            </article>
          </body>
        </html>
      `;

      const result = extractReadableContent(
        html,
        "https://example.com/article",
      );

      // Readability must actually have been tried; otherwise the assertions
      // below could pass even if the fallback never ran.
      expect(spy).toHaveBeenCalledTimes(1);

      expect(result.readableContent).not.toBeNull();
      const content = result.readableContent!.content;

      // Must contain the original article paragraph, not the promo text.
      expect(content).toContain("short article paragraph");
      expect(content).not.toContain("promotional link");
      expect(content).not.toContain("Promo link");

      // The assessment must describe the retained Defuddle output, not the
      // rejected link-heavy candidate. Re-run with Readability disabled and
      // use that Defuddle-only result as the reference for both content and
      // assessment; if the rejected candidate leaked into either, these
      // assertions fail.
      spy.mockImplementation(() => {
        throw new Error("Readability disabled for reference run");
      });
      const defuddleOnly = extractReadableContent(
        html,
        "https://example.com/article",
      );
      expect(defuddleOnly.readableContent).not.toBeNull();
      expect(result.readableContent!.content).toBe(
        defuddleOnly.readableContent!.content,
      );
      expect(result.readerViewAssessment).toEqual(
        defuddleOnly.readerViewAssessment,
      );
    } finally {
      spy.mockRestore();
    }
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

  test("preserves Defuddle output when Readability.parse throws", async () => {
    // Readability.parse can throw on malformed or unusual documents. When it
    // does, we must not lose Defuddle's valid output or fail the whole job.
    const spy = vi
      .spyOn(Readability.prototype, "parse")
      .mockImplementation(() => {
        throw new Error("Readability failed on this document");
      });
    try {
      const html = `
        <html>
          <head><meta property="og:type" content="article"></head>
          <body>
            <article>
              <p>A short article that Defuddle extracts successfully.</p>
            </article>
          </body>
        </html>
      `;

      // Should not throw, and should return Defuddle's output.
      const result = extractReadableContent(
        html,
        "https://example.com/article",
      );

      expect(result.readableContent).not.toBeNull();
      expect(result.readableContent!.content).toContain(
        "short article that Defuddle extracts",
      );
      expect(result.readerViewAssessment.status).not.toBe("unavailable");
    } finally {
      spy.mockRestore();
    }
  });

  test("does not replace Defuddle article+images with longer text-only Readability output", async () => {
    // An article with images must not be replaced by longer text that has no
    // images. The media guard checks that the Readability candidate has at
    // least as many <img> tags as the Defuddle candidate.
    const spy = vi.spyOn(Readability.prototype, "parse").mockReturnValue({
      content:
        "<p>This is a longer block of text without any images at all. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but it lacks the images that the original article contained, so the media guard must prevent replacement.</p>",
      textContent:
        "This is a longer block of text without any images at all. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but it lacks the images that the original article contained, so the media guard must prevent replacement.",
      length: 350,
      excerpt: "",
      byline: "",
      dir: "",
      title: "Text only",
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
              <p>Short article with two images below.</p>
              <img src="photo1.jpg" alt="Photo 1">
              <img src="photo2.jpg" alt="Photo 2">
            </article>
          </body>
        </html>
      `;

      const result = extractReadableContent(
        html,
        "https://example.com/article",
      );

      expect(result.readableContent).not.toBeNull();
      const content = result.readableContent!.content;

      // Must preserve the article with images, not replace with text-only block.
      expect(content).toContain("Short article with two images");
      expect(content).toContain("photo1.jpg");
      expect(content).toContain("photo2.jpg");
      expect(content).not.toContain("longer block of text without any images");
    } finally {
      spy.mockRestore();
    }
  });

  test("does not replace a short article with video with longer text-only Readability output", async () => {
    // The media guard covers every element hasVisibleContent recognises, not
    // just <img>: a short article whose visible content is an embedded video
    // must not be replaced by a longer text-only Readability candidate.
    const spy = vi.spyOn(Readability.prototype, "parse").mockReturnValue({
      content:
        "<p>This is a longer block of text without any media at all. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but it lacks the video that the original article contained, so the media guard must prevent replacement.</p>",
      textContent:
        "This is a longer block of text without any media at all. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but it lacks the video that the original article contained, so the media guard must prevent replacement.",
      length: 350,
      excerpt: "",
      byline: "",
      dir: "",
      title: "Text only",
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
              <p>Short article with an embedded video below.</p>
              <video src="clip.mp4" poster="poster.jpg" controls></video>
            </article>
          </body>
        </html>
      `;

      const result = extractReadableContent(
        html,
        "https://example.com/video-article",
      );

      expect(spy).toHaveBeenCalledTimes(1);
      expect(result.readableContent).not.toBeNull();
      const content = result.readableContent!.content;

      // Must preserve the article with its video, not replace with text-only.
      expect(content).toContain("Short article with an embedded video");
      expect(content).toContain("clip.mp4");
      expect(content).not.toContain("longer block of text without any media");
    } finally {
      spy.mockRestore();
    }
  });

  test("does not trade a video for an image in a longer Readability candidate", async () => {
    // Media kinds are not interchangeable: a candidate with one <img> and no
    // video must not replace an article whose visible content is a <video>,
    // even though the combined media count is equal.
    const spy = vi.spyOn(Readability.prototype, "parse").mockReturnValue({
      content:
        '<p>This is a longer block of text with a single image instead of the video. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but the media kinds do not match.</p><img src="replacement.jpg" alt="Replacement">',
      textContent:
        "This is a longer block of text with a single image instead of the video. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but the media kinds do not match.",
      length: 350,
      excerpt: "",
      byline: "",
      dir: "",
      title: "Image instead of video",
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
              <p>Short article with an embedded video below.</p>
              <video src="clip.mp4" poster="poster.jpg" controls></video>
            </article>
          </body>
        </html>
      `;

      const result = extractReadableContent(
        html,
        "https://example.com/video-article",
      );

      expect(spy).toHaveBeenCalledTimes(1);
      expect(result.readableContent).not.toBeNull();
      const content = result.readableContent!.content;

      expect(content).toContain("clip.mp4");
      expect(content).not.toContain("replacement.jpg");
    } finally {
      spy.mockRestore();
    }
  });

  test("does not trade an image for a video in a longer Readability candidate", async () => {
    // The same guard in the other direction: a video-only candidate must not
    // replace an article whose image is its visible content.
    const spy = vi.spyOn(Readability.prototype, "parse").mockReturnValue({
      content:
        '<p>This is a longer block of text with a single video instead of the image. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but the media kinds do not match.</p><video src="replacement.mp4" controls></video>',
      textContent:
        "This is a longer block of text with a single video instead of the image. It is deliberately made much longer than the Defuddle output to trigger the replacement logic, but the media kinds do not match.",
      length: 350,
      excerpt: "",
      byline: "",
      dir: "",
      title: "Video instead of image",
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
              <p>Short article with a photo below.</p>
              <img src="photo1.jpg" alt="Photo 1">
            </article>
          </body>
        </html>
      `;

      const result = extractReadableContent(
        html,
        "https://example.com/photo-article",
      );

      expect(spy).toHaveBeenCalledTimes(1);
      expect(result.readableContent).not.toBeNull();
      const content = result.readableContent!.content;

      expect(content).toContain("photo1.jpg");
      expect(content).not.toContain("replacement.mp4");
    } finally {
      spy.mockRestore();
    }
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
