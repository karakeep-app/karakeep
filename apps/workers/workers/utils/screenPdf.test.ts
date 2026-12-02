import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { chromium } from "patchright";
import type { Browser, BrowserContext, Page } from "patchright";
import { afterAll, describe, expect, test } from "vitest";

import { captureScreenPdf } from "./screenPdf";
import type { ScreenPdfCaptureDetails } from "./screenPdf";

/**
 * These tests drive a real Chromium because the Screen PDF pipeline mutates the
 * rendered DOM (lazy images, `vh` pinning, fixed-element anchoring) before
 * Chromium's print-to-PDF. DOM layout isn't implemented by jsdom, so a browser
 * is the only meaningful environment.
 *
 * CI installs Playwright's Chromium after the worker tests, so fall back
 * gracefully when no browser is available instead of failing the suite.
 */
async function launchTestBrowser(): Promise<Browser | undefined> {
  const attempts: Parameters<typeof chromium.launch>[0][] = [
    { channel: "chrome", args: ["--no-sandbox"] },
    { args: ["--no-sandbox"] },
  ];
  for (const options of attempts) {
    try {
      return await chromium.launch(options);
    } catch {
      // Try the next launch configuration.
    }
  }
  return undefined;
}

const browser = await launchTestBrowser();

if (!browser) {
  console.warn("No Chromium available; skipping the Screen PDF capture tests.");
}

interface PdfTextItem {
  str: string;
  /** [a, b, c, d, e, f]; f is the baseline in PDF points from the bottom. */
  transform: number[];
}

interface ParsedPdfPage {
  text: string;
  items: PdfTextItem[];
  annotations: { subtype?: string; url?: string; unsafeUrl?: string }[];
  /** Page height in PDF points. */
  height: number;
}

async function parsePdf(bytes: Buffer): Promise<ParsedPdfPage[]> {
  const loadingTask = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    // The Node build warns about the optional canvas package; text extraction
    // and annotations don't need it.
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  try {
    const pages: ParsedPdfPage[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const [textContent, annotations] = await Promise.all([
        page.getTextContent(),
        page.getAnnotations(),
      ]);
      pages.push({
        text: textContent.items
          .flatMap((item) => ("str" in item ? [item.str] : []))
          .join(" "),
        items: textContent.items.flatMap((item) =>
          "str" in item && item.str.trim()
            ? [{ str: item.str, transform: item.transform }]
            : [],
        ),
        annotations: annotations.map((annotation) => ({
          subtype: annotation.subtype,
          url: "url" in annotation ? annotation.url : undefined,
          unsafeUrl:
            "unsafeUrl" in annotation ? annotation.unsafeUrl : undefined,
        })),
        height: page.view[3] - page.view[1],
      });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

describe.skipIf(!browser)("captureScreenPdf", () => {
  const contexts: BrowserContext[] = [];

  async function newPage(
    html: string,
    options: { colorScheme?: "light" | "dark" } = {},
  ): Promise<Page> {
    const context = await browser!.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: options.colorScheme,
    });
    contexts.push(context);
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    return page;
  }

  async function capture(page: Page) {
    let details: ScreenPdfCaptureDetails | undefined;
    const pdf = await captureScreenPdf(page, {
      maxPageHeightPx: 19_200,
      maxTotalHeightPx: 60_000,
      lazyLoadWaitMs: 0,
      onLayout: (layout) => {
        details = layout;
      },
    });
    expect(details).toBeDefined();
    return { pdf, details: details! };
  }

  afterAll(async () => {
    await Promise.all(contexts.map((context) => context.close()));
    await browser?.close();
  });

  test("renders the screen layout with selectable text", async () => {
    const page = await newPage(`
      <!doctype html>
      <html><head><style>
        .screen-only { display: block; }
        .print-only { display: none; }
        @media print {
          .screen-only { display: none; }
          .print-only { display: block; }
        }
      </style></head><body>
        <p class="screen-only">SCREEN_ONLY_MARKER</p>
        <p class="print-only">PRINT_ONLY_MARKER</p>
      </body></html>
    `);

    const { pdf } = await capture(page);
    const pages = await parsePdf(pdf);
    const text = pages.map((p) => p.text).join("\n");

    expect(text).toContain("SCREEN_ONLY_MARKER");
    expect(text).not.toContain("PRINT_ONLY_MARKER");
  });

  test("keeps links clickable", async () => {
    const page = await newPage(`
      <!doctype html>
      <html><body>
        <p><a href="https://example.com/section-1">Section 1 link</a></p>
        <p><a href="https://example.com/final">Final link</a></p>
      </body></html>
    `);

    const { pdf } = await capture(page);
    const urls = (await parsePdf(pdf))
      .flatMap((p) => p.annotations)
      .filter((annotation) => annotation.subtype === "Link")
      .map((annotation) => annotation.url ?? annotation.unsafeUrl);

    expect(urls).toContain("https://example.com/section-1");
    expect(urls).toContain("https://example.com/final");
  });

  test("anchors fixed elements in their document position", async () => {
    // The fixed header sits inside a positioned wrapper offset 300px down the
    // page. Switching it to `position: absolute` makes its offsets relative to
    // that wrapper, so its coordinates must be translated to stay at the top of
    // the document instead of moving down by 300px.
    const page = await newPage(`
      <!doctype html>
      <html><body style="margin:0">
        <div style="position: relative; top: 300px; left: 40px">
          <header
            id="fixed-header"
            style="position: fixed; top: 16px; left: 24px; width: 320px; height: 48px; background: #000; color: #fff"
          >FIXED_HEADER_MARKER</header>
        </div>
        <div style="height: 3000px">TALL_CONTENT_MARKER</div>
      </body></html>
    `);

    const { pdf, details } = await capture(page);
    expect(details.fixedCount).toBe(1);

    const pages = await parsePdf(pdf);
    const occurrences = pages.flatMap((p, pageIndex) =>
      p.items
        .filter((item) => item.str.includes("FIXED_HEADER_MARKER"))
        .map((item) => ({
          pageIndex,
          height: p.height,
          y: item.transform[5],
        })),
    );

    // Fixed elements repeat on every PDF page if they aren't anchored.
    expect(occurrences).toHaveLength(1);
    const [header] = occurrences;
    expect(header.pageIndex).toBe(0);
    // PDF points are 1/72in and CSS pixels 1/96in, so 300px is 225pt. A small
    // tolerance covers the text baseline sitting inside the 48px-tall header.
    expect(header.height - header.y).toBeLessThan(100);

    // The capture must restore the original fixed positioning afterwards.
    const restored = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>("#fixed-header")!;
      return {
        position: getComputedStyle(header).position,
        style: header.getAttribute("style"),
      };
    });
    expect(restored.position).toBe("fixed");
    expect(restored.style).toContain("position: fixed");
  });

  test("pins viewport-relative elements to their on-screen height", async () => {
    const page = await newPage(`
      <!doctype html>
      <html><body style="margin:0">
        <div style="height: 100vh; background: #dbeafe">HERO_MARKER</div>
        <div style="height: 3000px">TALL_CONTENT_MARKER</div>
      </body></html>
    `);

    const { pdf, details } = await capture(page);
    expect(details.pinnedCount).toBeGreaterThanOrEqual(1);
    // Viewport (900px) + content (3000px), not the stretched PDF page height.
    expect(details.rawHeight).toBeLessThan(5000);

    const pages = await parsePdf(pdf);
    expect(pages.map((p) => p.text).join("\n")).toContain("HERO_MARKER");
  });

  test("renders the active color scheme", async () => {
    const html = `
      <!doctype html>
      <html><head><style>
        .theme-marker { display: none; }
        @media (prefers-color-scheme: light) {
          .light-marker { display: block; }
        }
        @media (prefers-color-scheme: dark) {
          .dark-marker { display: block; }
        }
      </style></head><body>
        <p class="theme-marker light-marker">LIGHT_THEME_MARKER</p>
        <p class="theme-marker dark-marker">DARK_THEME_MARKER</p>
      </body></html>
    `;

    const lightPages = await parsePdf(
      (await capture(await newPage(html, { colorScheme: "light" }))).pdf,
    );
    const lightText = lightPages.map((p) => p.text).join("\n");
    expect(lightText).toContain("LIGHT_THEME_MARKER");
    expect(lightText).not.toContain("DARK_THEME_MARKER");

    const darkPages = await parsePdf(
      (await capture(await newPage(html, { colorScheme: "dark" }))).pdf,
    );
    const darkText = darkPages.map((p) => p.text).join("\n");
    expect(darkText).toContain("DARK_THEME_MARKER");
    expect(darkText).not.toContain("LIGHT_THEME_MARKER");
  });
});
