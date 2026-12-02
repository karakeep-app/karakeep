import * as fs from "fs";
import * as path from "path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { assert, beforeEach, describe, expect, inject, it } from "vitest";

import { createKarakeepClient } from "@karakeep/sdk";

import { createTestUser } from "../../utils/api";
import { waitUntil } from "../../utils/general";
import { getTrpcClient } from "../../utils/trpc";

const e2eDir = path.join(__dirname, "../..");
const imageFixture = fs.readFileSync(path.join(e2eDir, "setup/html/image.png"));
const pdfFixture = fs.readFileSync(path.join(e2eDir, "fixtures/test.pdf"));

// The same tests run against both instances. "local" crawls with its own
// browser. "remote" sends all its crawls to the remote sandbox (the sandbox
// service in docker-compose.yml) and can't reach the test site or chrome
// itself, so anything it fetched locally would fail.
describe.each([
  { mode: "local", port: inject("karakeepPort") },
  { mode: "remote", port: inject("karakeepRemotePort") },
])("Crawler Tests ($mode)", ({ port }) => {
  if (!port) {
    throw new Error("Missing required environment variables");
  }

  let client: ReturnType<typeof createKarakeepClient>;
  let apiKey: string;

  async function getBookmark(bookmarkId: string) {
    const { data } = await client.GET(`/bookmarks/{bookmarkId}`, {
      params: {
        path: {
          bookmarkId,
        },
        query: {
          includeContent: true,
        },
      },
    });
    return data;
  }

  async function createLinkBookmark(url: string) {
    const { data: bookmark } = await client.POST("/bookmarks", {
      body: {
        type: "link",
        url,
      },
    });
    assert(bookmark);
    return bookmark;
  }

  /** Waits until done(bookmark) is true, then returns the bookmark. */
  async function waitForBookmark(
    bookmarkId: string,
    description: string,
    done: (
      bookmark: NonNullable<Awaited<ReturnType<typeof getBookmark>>>,
    ) => boolean,
  ) {
    await waitUntil(async () => {
      const data = await getBookmark(bookmarkId);
      assert(data);
      return done(data);
    }, description);
    const bookmark = await getBookmark(bookmarkId);
    assert(bookmark);
    return bookmark;
  }

  async function downloadAsset(assetId: string) {
    const response = await fetch(
      `http://localhost:${port}/api/v1/assets/${assetId}`,
      { headers: { authorization: `Bearer ${apiKey}` } },
    );
    expect(response.status).toBe(200);
    return Buffer.from(await response.arrayBuffer());
  }

  /**
   * Number of pages in a Chromium-generated PDF, read straight from the raw
   * bytes: the pages root dictionary carries `/Count N`, which mirrors the
   * `/Type /Page` object count. Avoids adding a PDF parser dependency.
   */
  function pdfPageCount(bytes: Uint8Array): number {
    const raw = new TextDecoder("latin1").decode(bytes);
    const counts = [...raw.matchAll(/\/Count (\d+)/g)].map((m) => Number(m[1]));
    return counts.length > 0 ? Math.max(...counts) : 0;
  }

  async function fetchAssetBytes(assetId: string): Promise<Uint8Array> {
    const assetResponse = await fetch(
      `http://localhost:${port}/api/v1/assets/${assetId}`,
      { headers: { authorization: `Bearer ${apiKey}` } },
    );
    expect(assetResponse.ok).toBe(true);
    expect(assetResponse.headers.get("content-type")).toContain(
      "application/pdf",
    );
    return new Uint8Array(await assetResponse.arrayBuffer());
  }

  interface ParsedPdfPage {
    text: string;
    /** Text items with their baseline in PDF points, measured from the bottom. */
    items: { str: string; y: number }[];
    links: string[];
    /** Page height in PDF points. */
    height: number;
  }

  /**
   * Extracts the text, links and text positions of a PDF. Chromium compresses
   * page content streams and subsets its fonts, so the raw bytes only expose a
   * few dictionaries; parsing them is the only way to assert that the Screen
   * PDF really kept screen-only content, selectable text and link annotations.
   */
  async function parsePdf(bytes: Uint8Array): Promise<ParsedPdfPage[]> {
    const loadingTask = getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: true,
      // Text extraction doesn't need the optional canvas package.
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
              ? [{ str: item.str, y: item.transform[5] }]
              : [],
          ),
          links: annotations
            .filter((annotation) => annotation.subtype === "Link")
            .flatMap((annotation) => {
              const link = annotation as { url?: string; unsafeUrl?: string };
              const url = link.url ?? link.unsafeUrl;
              return url ? [url] : [];
            }),
          height: page.view[3] - page.view[1],
        });
      }
      return pages;
    } finally {
      await loadingTask.destroy();
    }
  }

  beforeEach(async () => {
    apiKey = await createTestUser(undefined, String(port));
    client = createKarakeepClient({
      baseUrl: `http://localhost:${port}/api/v1/`,
      headers: {
        "Content-Type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
    });
  });

  it("should crawl a website", async () => {
    const created = await createLinkBookmark("http://nginx:80/hello.html");
    const bookmark = await waitForBookmark(
      created.id,
      "Bookmark is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.crawledAt).toBeDefined();
    expect(bookmark.content.htmlContent).toContain("Hello World");
    expect(bookmark.content.title).toContain("My test title");
    expect(bookmark.content.url).toBe("http://nginx:80/hello.html");
    expect(
      bookmark.assets.find((a) => a.assetType === "screenshot"),
    ).toBeDefined();
    expect(bookmark.assets.find((a) => a.assetType === "pdf")).toBeDefined();
  });

  it("should preserve a screen pdf on demand", async () => {
    let { data: bookmark } = await client.POST("/bookmarks", {
      body: {
        type: "link",
        url: "http://nginx:80/screen-pdf.html",
      },
    });
    assert(bookmark);

    await waitUntil(async () => {
      const data = await getBookmark(bookmark!.id);
      assert(data);
      assert(data.content.type === "link");
      return data.content.crawledAt !== null;
    }, "Bookmark is crawled");

    const trpc = getTrpcClient(apiKey, String(port));
    await trpc.bookmarks.recrawlBookmark.mutate({
      bookmarkId: bookmark.id,
      storePdf: true,
      storeScreenPdf: true,
    });

    let pdfAssetId: string | undefined;
    let screenPdfAssetId: string | undefined;
    await waitUntil(
      async () => {
        const data = await getBookmark(bookmark!.id);
        assert(data);
        pdfAssetId = data.assets.find((a) => a.assetType === "pdf")?.id;
        screenPdfAssetId = data.assets.find(
          (a) => a.assetType === "screenPdf",
        )?.id;
        return pdfAssetId !== undefined && screenPdfAssetId !== undefined;
      },
      "Screen PDF is captured",
      120000,
    );
    assert(pdfAssetId);
    assert(screenPdfAssetId);
    expect(pdfAssetId).not.toBe(screenPdfAssetId);

    const printBytes = await fetchAssetBytes(pdfAssetId);
    expect(new TextDecoder().decode(printBytes.slice(0, 4))).toBe("%PDF");
    const printText = (await parsePdf(printBytes))
      .map((page) => page.text)
      .join("\n");
    // The print PDF is paginated with `@media print`, where the screen-only
    // block is hidden.
    expect(printText).not.toContain("SCREEN ONLY CONTENT");

    const screenBytes = await fetchAssetBytes(screenPdfAssetId);
    expect(new TextDecoder().decode(screenBytes.slice(0, 4))).toBe("%PDF");
    // The fixture is ~24,000 CSS px tall (a 100vh hero plus 12 long sections),
    // so the default 19,200px page cap must split it across pages instead of
    // stretching a single page.
    const screenPageCount = pdfPageCount(screenBytes);
    expect(screenPageCount).toBeGreaterThanOrEqual(2);
    expect(screenPageCount).toBeLessThanOrEqual(4);
    expect(screenBytes.byteLength).toBeGreaterThan(5_000);

    const screenPdf = await parsePdf(screenBytes);
    const screenText = screenPdf.map((page) => page.text).join("\n");
    // Proves the screen media was used and that text stays selectable.
    expect(screenText).toContain("SCREEN ONLY CONTENT");
    // The default color scheme is the system one, which Chrome resolves to
    // light in the test container.
    expect(screenText).toContain("LIGHT THEME CAPTURE");
    expect(screenText).not.toContain("DARK THEME CAPTURE");
    // Links stay clickable annotations in the PDF.
    const screenLinks = screenPdf.flatMap((page) => page.links);
    expect(screenLinks).toContain("https://example.com/section-1");
    expect(screenLinks).toContain("https://example.com/final");
    // Fixed elements must be anchored once instead of repeating on every page,
    // and must stay at the top despite the positioned wrapper they sit in.
    const fixedHeaderPages = screenPdf.filter((page) =>
      page.text.includes("FIXED HEADER"),
    );
    expect(fixedHeaderPages).toHaveLength(1);
    const fixedHeaderItems = screenPdf[0].items.filter((item) =>
      item.str.includes("FIXED"),
    );
    expect(fixedHeaderItems.length).toBeGreaterThan(0);
    const fixedHeaderTopmostY = Math.max(
      ...fixedHeaderItems.map((item) => item.y),
    );
    expect(screenPdf[0].height - fixedHeaderTopmostY).toBeLessThan(100);

    // A themed recrawl must refresh the existing Screen PDF even though
    // automatic Screen PDF capture is off: the worker regenerates copies the
    // bookmark already has.
    await trpc.bookmarks.recrawlBookmark.mutate({
      bookmarkId: bookmark.id,
      colorScheme: "dark",
    });
    let darkScreenPdfAssetId: string | undefined;
    await waitUntil(
      async () => {
        const data = await getBookmark(bookmark!.id);
        assert(data);
        darkScreenPdfAssetId = data.assets.find(
          (a) => a.assetType === "screenPdf",
        )?.id;
        return (
          darkScreenPdfAssetId !== undefined &&
          darkScreenPdfAssetId !== screenPdfAssetId
        );
      },
      "Screen PDF is refreshed in the dark theme",
      120000,
    );
    assert(darkScreenPdfAssetId);
    const darkScreenText = (
      await parsePdf(await fetchAssetBytes(darkScreenPdfAssetId))
    )
      .map((page) => page.text)
      .join("\n");
    expect(darkScreenText).toContain("DARK THEME CAPTURE");
    expect(darkScreenText).not.toContain("LIGHT THEME CAPTURE");
  });

  it("should clip and paginate very long screen pdfs", async () => {
    let { data: bookmark } = await client.POST("/bookmarks", {
      body: {
        type: "link",
        url: "http://nginx:80/screen-pdf-long.html",
      },
    });
    assert(bookmark);

    await waitUntil(async () => {
      const data = await getBookmark(bookmark!.id);
      assert(data);
      assert(data.content.type === "link");
      return data.content.crawledAt !== null;
    }, "Bookmark is crawled");

    const trpc = getTrpcClient(apiKey, String(port));
    await trpc.bookmarks.recrawlBookmark.mutate({
      bookmarkId: bookmark.id,
      storeScreenPdf: true,
    });

    let screenPdfAssetId: string | undefined;
    await waitUntil(
      async () => {
        const data = await getBookmark(bookmark!.id);
        assert(data);
        screenPdfAssetId = data.assets.find(
          (a) => a.assetType === "screenPdf",
        )?.id;
        return screenPdfAssetId !== undefined;
      },
      "Screen PDF is captured",
      120000,
    );
    assert(screenPdfAssetId);

    const bytes = await fetchAssetBytes(screenPdfAssetId);
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
    // The fixture is 100,000px tall and the default total cap clips it to
    // 60,000px, which is split into ceil(60,000 / 19,200) = 4 pages of
    // 15,500px each.
    expect(pdfPageCount(bytes)).toBe(4);
  });

  it("should keep existing PDFs when a recrawl is blocked", async () => {
    const created = await createLinkBookmark(
      "http://nginx:80/offline-copy-guard.html",
    );
    await waitForBookmark(
      created.id,
      "Bookmark is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );

    const trpc = getTrpcClient(apiKey, String(port));
    await trpc.bookmarks.recrawlBookmark.mutate({
      bookmarkId: created.id,
      storePdf: true,
      storeScreenPdf: true,
    });
    const withCopies = await waitForBookmark(
      created.id,
      "PDFs are captured",
      (b) =>
        b.assets.some((a) => a.assetType === "pdf") &&
        b.assets.some((a) => a.assetType === "screenPdf"),
    );
    assert(withCopies.content.type === "link");
    const crawledAtBefore = withCopies.content.crawledAt;
    const pdfAssetId = withCopies.assets.find((a) => a.assetType === "pdf")?.id;
    const screenPdfAssetId = withCopies.assets.find(
      (a) => a.assetType === "screenPdf",
    )?.id;
    assert(pdfAssetId);
    assert(screenPdfAssetId);

    // Point the bookmark at a bot wall and recrawl. The recrawl forces a
    // refresh of the existing copies, but they must survive the blocked render
    // instead of being replaced by the challenge page.
    await trpc.bookmarks.updateBookmark.mutate({
      bookmarkId: created.id,
      url: "http://nginx:80/challenge.html",
    });
    await trpc.bookmarks.recrawlBookmark.mutate({
      bookmarkId: created.id,
      colorScheme: "dark",
    });
    const afterBlockedRecrawl = await waitForBookmark(
      created.id,
      "Blocked recrawl finishes",
      (b) =>
        b.content.type === "link" &&
        b.content.crawlStatus === "success" &&
        b.content.crawledAt !== crawledAtBefore,
    );
    for (const [assetType, assetId] of [
      ["pdf", pdfAssetId],
      ["screenPdf", screenPdfAssetId],
    ] as const) {
      expect(
        afterBlockedRecrawl.assets.find((a) => a.assetType === assetType)?.id,
      ).toBe(assetId);
      const text = (
        await parsePdf(new Uint8Array(await downloadAsset(assetId)))
      )
        .map((page) => page.text)
        .join("\n");
      expect(text).toContain("GOOD_COPY_MARKER");
      expect(text).not.toContain("CHALLENGE_PAGE_MARKER");
    }
  });

  it("should crawl browser-rendered content", async () => {
    const created = await createLinkBookmark(
      "http://nginx:80/browser-rendered.html",
    );
    const bookmark = await waitForBookmark(
      created.id,
      "Browser-rendered bookmark is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.crawledAt).toBeDefined();
    expect(bookmark.content.htmlContent).toContain(
      "Browser rendered crawler content",
    );
    expect(bookmark.content.htmlContent).not.toContain("Static shell only");
    expect(bookmark.content.title).toContain("Browser rendered title");
    expect(bookmark.content.url).toBe("http://nginx:80/browser-rendered.html");
    expect(
      bookmark.assets.find((a) => a.assetType === "screenshot"),
    ).toBeDefined();
  });

  it("should download the banner image", async () => {
    const created = await createLinkBookmark("http://nginx:80/article.html");
    const bookmark = await waitForBookmark(
      created.id,
      "Bookmark is crawled with its banner image",
      (b) =>
        b.content.type === "link" &&
        b.content.crawledAt !== null &&
        b.assets.some((a) => a.assetType === "bannerImage"),
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.title).toBe("Article title");
    expect(bookmark.content.htmlContent).toContain("héllo wörld");
    const banner = bookmark.assets.find((a) => a.assetType === "bannerImage");
    assert(banner);
    // The worker stores a downscaled webp version of the banner.
    const response = await fetch(
      `http://localhost:${port}/api/v1/assets/${banner.id}`,
      { headers: { authorization: `Bearer ${apiKey}` } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^image\//);
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("should store a full-page archive", async () => {
    const created = await createLinkBookmark("http://nginx:80/article.html");
    await waitForBookmark(
      created.id,
      "Bookmark is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );

    await getTrpcClient(apiKey, String(port)).bookmarks.recrawlBookmark.mutate({
      bookmarkId: created.id,
      archiveFullPage: true,
    });
    const bookmark = await waitForBookmark(
      created.id,
      "Bookmark is archived",
      (b) => b.assets.some((a) => a.assetType === "fullPageArchive"),
    );
    const archive = bookmark.assets.find(
      (a) => a.assetType === "fullPageArchive",
    );
    assert(archive);
    const html = (await downloadAsset(archive.id)).toString("utf8");
    expect(html).toContain("Article heading");
    // Monolith inlines the page's image.
    expect(html).toContain("data:image/png;base64,");
  });

  it("should preserve offline copies without recrawling", async () => {
    const created = await createLinkBookmark("http://nginx:80/article.html");
    const crawled = await waitForBookmark(
      created.id,
      "Bookmark is crawled",
      (b) =>
        b.content.type === "link" &&
        b.content.crawlStatus === "success" &&
        b.assets.some((a) => a.assetType === "pdf"),
    );
    assert(crawled.content.type === "link");
    const assetIdOf = (
      b: NonNullable<Awaited<ReturnType<typeof getBookmark>>>,
      assetType: string,
    ) => b.assets.find((a) => a.assetType === assetType)?.id;
    const screenshotId = assetIdOf(crawled, "screenshot");
    const pdfId = assetIdOf(crawled, "pdf");
    assert(screenshotId);
    assert(pdfId);

    // Only the requested copy changes; the crawl result stays as it was.
    const expectUntouched = (
      b: NonNullable<Awaited<ReturnType<typeof getBookmark>>>,
    ) => {
      assert(b.content.type === "link" && crawled.content.type === "link");
      expect(b.content.crawlStatus).toBe("success");
      expect(b.content.crawledAt).toEqual(crawled.content.crawledAt);
      expect(b.content.htmlContent).toBe(crawled.content.htmlContent);
      expect(assetIdOf(b, "screenshot")).toBe(screenshotId);
    };

    const trpc = getTrpcClient(apiKey, String(port));
    await trpc.bookmarks.preserveOfflineCopy.mutate({
      bookmarkId: created.id,
      kind: "fullPageArchive",
    });
    const pending = await getBookmark(created.id);
    assert(pending);
    expectUntouched(pending);

    const archived = await waitForBookmark(
      created.id,
      "Bookmark is archived",
      (b) => b.assets.some((a) => a.assetType === "fullPageArchive"),
    );
    expectUntouched(archived);
    expect(assetIdOf(archived, "pdf")).toBe(pdfId);
    const archiveId = assetIdOf(archived, "fullPageArchive");
    assert(archiveId);
    const html = (await downloadAsset(archiveId)).toString("utf8");
    expect(html).toContain("Article heading");

    await trpc.bookmarks.preserveOfflineCopy.mutate({
      bookmarkId: created.id,
      kind: "pdf",
    });
    const withNewPdf = await waitForBookmark(
      created.id,
      "Bookmark has a new PDF",
      (b) => {
        const id = assetIdOf(b, "pdf");
        return id !== undefined && id !== pdfId;
      },
    );
    expectUntouched(withNewPdf);
    expect(assetIdOf(withNewPdf, "fullPageArchive")).toBe(archiveId);
    const newPdfId = assetIdOf(withNewPdf, "pdf");
    assert(newPdfId);
    const pdf = await downloadAsset(newPdfId);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("should crawl a precrawled archive instead of the live page", async () => {
    const archiveHtml =
      "<!doctype html><html><head><meta charset='utf-8'>" +
      "<title>Précrawled title</title></head><body>" +
      "<p>PRECRAWLED_ARCHIVE_MARKER</p>" +
      '<p>Précrawled "content" \\ only</p></body></html>';
    const form = new FormData();
    form.append("url", "http://nginx:80/hello.html");
    form.append(
      "file",
      new File([archiveHtml], "archive.html", { type: "text/html" }),
    );
    const response = await fetch(
      `http://localhost:${port}/api/v1/bookmarks/singlefile`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
      },
    );
    expect(response.status).toBe(201);
    const created = (await response.json()) as { id: string };

    const bookmark = await waitForBookmark(
      created.id,
      "Precrawled bookmark is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.title).toBe("Précrawled title");
    expect(bookmark.content.htmlContent).toContain(
      'Précrawled "content" \\ only',
    );
    expect(bookmark.content.htmlContent).not.toContain("Hello World");
    expect(
      bookmark.assets.find((a) => a.assetType === "screenshot"),
    ).toBeDefined();

    const trpc = getTrpcClient(apiKey, String(port));
    await trpc.bookmarks.recrawlBookmark.mutate({
      bookmarkId: created.id,
      storePdf: true,
      storeScreenPdf: true,
    });
    const withCopies = await waitForBookmark(
      created.id,
      "PDFs are captured from the precrawled archive",
      (b) =>
        b.assets.some((a) => a.assetType === "pdf") &&
        b.assets.some((a) => a.assetType === "screenPdf"),
    );
    const pdfAssetId = withCopies.assets.find((a) => a.assetType === "pdf")?.id;
    const screenPdfAssetId = withCopies.assets.find(
      (a) => a.assetType === "screenPdf",
    )?.id;
    assert(pdfAssetId);
    assert(screenPdfAssetId);
    expect(pdfAssetId).not.toBe(screenPdfAssetId);
    for (const assetId of [pdfAssetId, screenPdfAssetId]) {
      const bytes = await downloadAsset(assetId);
      expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      // The PDFs must be rendered from the uploaded archive, not from the live
      // URL (which points at hello.html here).
      const text = (await parsePdf(new Uint8Array(bytes)))
        .map((page) => page.text)
        .join("\n");
      expect(text).toContain("PRECRAWLED_ARCHIVE_MARKER");
      expect(text).not.toContain("Hello World");
    }
    expect(
      withCopies.assets.find((a) => a.assetType === "precrawledArchive"),
    ).toBeDefined();

    // On-demand offline copies (the bookmark menu's "Preserve as PDF" /
    // "Preserve as Screen PDF") must also render the archive instead of
    // fetching the live URL, which may be behind a login.
    await trpc.bookmarks.preserveOfflineCopy.mutate({
      bookmarkId: created.id,
      kind: "pdf",
    });
    await trpc.bookmarks.preserveOfflineCopy.mutate({
      bookmarkId: created.id,
      kind: "screenPdf",
    });
    const preserved = await waitForBookmark(
      created.id,
      "Offline copies are preserved from the precrawled archive",
      (b) => {
        const pdfId = b.assets.find((a) => a.assetType === "pdf")?.id;
        const screenPdfId = b.assets.find(
          (a) => a.assetType === "screenPdf",
        )?.id;
        return (
          pdfId !== undefined &&
          pdfId !== pdfAssetId &&
          screenPdfId !== undefined &&
          screenPdfId !== screenPdfAssetId
        );
      },
    );
    for (const assetType of ["pdf", "screenPdf"]) {
      const assetId = preserved.assets.find(
        (a) => a.assetType === assetType,
      )?.id;
      assert(assetId);
      const text = (
        await parsePdf(new Uint8Array(await downloadAsset(assetId)))
      )
        .map((page) => page.text)
        .join("\n");
      expect(text).toContain("PRECRAWLED_ARCHIVE_MARKER");
      expect(text).not.toContain("Hello World");
    }
  });

  it("should fail crawling a disallowed non-redirect URL", async () => {
    const created = await createLinkBookmark("http://127.0.0.1:80/hello.html");
    const bookmark = await waitForBookmark(
      created.id,
      "Disallowed non-redirect bookmark crawl fails",
      (b) => b.content.type === "link" && b.content.crawlStatus === "failure",
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.crawlStatus).toBe("failure");
    expect(bookmark.content.crawledAt).toBeNull();
    expect(bookmark.content.htmlContent).toBeNull();
  });

  it("should fail crawling a redirect to a disallowed URL", async () => {
    const created = await createLinkBookmark(
      "http://nginx:80/redirect-to-loopback",
    );
    const bookmark = await waitForBookmark(
      created.id,
      "Disallowed redirect bookmark crawl fails",
      (b) => b.content.type === "link" && b.content.crawlStatus === "failure",
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.crawlStatus).toBe("failure");
    expect(bookmark.content.crawledAt).toBeNull();
    expect(bookmark.content.htmlContent).toBeNull();
  });

  it("image lings jobs be converted into images", async () => {
    const created = await createLinkBookmark("http://nginx:80/image.png");
    const bookmark = await waitForBookmark(
      created.id,
      "Bookmark is crawled and converted to an image",
      (b) => b.content.type === "asset",
    );
    assert(bookmark.content.type === "asset");
    expect(bookmark.content.assetType).toBe("image");
    expect(bookmark.content.assetId).toBeDefined();
    expect(bookmark.content.fileName).toBe("image.png");
    expect(bookmark.content.sourceUrl).toBe("http://nginx:80/image.png");
    assert(bookmark.content.assetId);
    expect(
      Buffer.compare(
        await downloadAsset(bookmark.content.assetId),
        imageFixture,
      ),
    ).toBe(0);
  });

  it("should convert PDF links into PDFs", async () => {
    const created = await createLinkBookmark(
      "http://nginx:80/fixtures/test.pdf",
    );
    const bookmark = await waitForBookmark(
      created.id,
      "Bookmark is crawled and converted to a PDF",
      (b) => b.content.type === "asset",
    );
    assert(bookmark.content.type === "asset");
    expect(bookmark.content.assetType).toBe("pdf");
    expect(bookmark.content.fileName).toBe("test.pdf");
    assert(bookmark.content.assetId);
    expect(
      Buffer.compare(await downloadAsset(bookmark.content.assetId), pdfFixture),
    ).toBe(0);
  });
});
