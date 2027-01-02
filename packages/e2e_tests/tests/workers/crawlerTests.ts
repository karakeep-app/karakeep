import * as fs from "fs";
import * as path from "path";
import { assert, expect, it as base } from "vitest";

import { createKarakeepClient } from "@karakeep/sdk";

import { createTestUser } from "../../utils/api";
import { waitUntil } from "../../utils/general";
import { getTrpcClient } from "../../utils/trpc";

const e2eDir = path.join(__dirname, "../..");
const imageFixture = fs.readFileSync(path.join(e2eDir, "setup/html/image.png"));
const pdfFixture = fs.readFileSync(path.join(e2eDir, "fixtures/test.pdf"));

// Each test gets its own user, since they run concurrently and several of them
// bookmark the same page.
async function setup(port: number) {
  const apiKey = await createTestUser(undefined, String(port));
  const client = createKarakeepClient({
    baseUrl: `http://localhost:${port}/api/v1/`,
    headers: {
      "Content-Type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
  });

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

  return {
    apiKey,
    getBookmark,
    createLinkBookmark,
    waitForBookmark,
    downloadAsset,
  };
}

// The same tests run against both instances, from crawler-local.test.ts and
// crawler-remote.test.ts so that the two run in parallel. "local" crawls with
// its own browser. "remote" sends all its crawls to the remote sandbox (the
// sandbox service in docker-compose.yml) and can't reach the test site or
// chrome itself, so anything it fetched locally would fail.
export function crawlerTests(port: number) {
  if (!port) {
    throw new Error("Missing required environment variables");
  }

  const it = base.extend<{ crawler: Awaited<ReturnType<typeof setup>> }>({
    // Vitest requires destructuring, even when no other fixtures are needed.
    // oxlint-disable-next-line no-empty-pattern
    crawler: async ({}, use) => use(await setup(port)),
  });

  it.concurrent("should crawl a website", async ({ crawler }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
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

  it.concurrent("recovers a dead domain from Wayback and keeps the original URL", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
    const url = "https://dead.invalid/article";
    const created = await createLinkBookmark(url);
    const bookmark = await waitForBookmark(
      created.id,
      "Archived article is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.url).toBe(url);
    expect(bookmark.content.title).toBe("Archived article");
    expect(bookmark.content.htmlContent).toContain("original text");
    expect(bookmark.content.htmlContent).toContain("https://dead.invalid/more");
    expect(bookmark.content.htmlContent).not.toContain("web.archive.org");
    const trpc = getTrpcClient(crawler.apiKey, String(port));
    const broken = await trpc.bookmarks.getBrokenLinks.query();
    expect(broken.bookmarks).toContainEqual(
      expect.objectContaining({ id: created.id, url, statusCode: 0 }),
    );
    expect(
      bookmark.assets.some(
        (a) =>
          a.assetType === "screenshot" ||
          a.assetType === "pdf" ||
          a.assetType === "bannerImage",
      ),
    ).toBe(false);
  });

  it.concurrent("keeps internal 404s private", async ({ crawler }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
    const created = await createLinkBookmark("http://nginx/missing");
    const bookmark = await waitForBookmark(
      created.id,
      "Internal 404 is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.title).toContain("404");
  });

  it.concurrent("should crawl browser-rendered content", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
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

  // Popups aren't covered by the crawler's request checks.
  it.concurrent("should not let a page open popups", async ({ crawler }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
    const created = await createLinkBookmark("http://nginx:80/popup.html");
    const bookmark = await waitForBookmark(
      created.id,
      "Popup test page is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.htmlContent).toContain("No popup opened");
  });

  // Prefetches skip the crawler's request checks, so the Chrome image turns
  // them off.
  it.concurrent("should not let a page prefetch internal URLs", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
    const created = await createLinkBookmark(
      "http://nginx:80/speculation-rules.html",
    );
    const bookmark = await waitForBookmark(
      created.id,
      "Speculation rules test page is crawled",
      (b) => b.content.type === "link" && b.content.crawledAt !== null,
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.content.htmlContent).toContain("127.0.0.1 is blocked");
  });

  it.concurrent.for(["dom", "api"])(
    "opts out via %s without exposing autoconsent globals",
    async (mode, { crawler }) => {
      const { createLinkBookmark, waitForBookmark } = crawler;
      const created = await createLinkBookmark(
        `http://nginx:80/autoconsent.html?${mode}`,
      );
      const bookmark = await waitForBookmark(
        created.id,
        "Consent test page is crawled",
        (b) => b.content.type === "link" && b.content.crawledAt !== null,
      );
      assert(bookmark.content.type === "link");
      expect(bookmark.content.htmlContent).toContain(
        "Cookies rejected in isolation",
      );
    },
  );

  const nonUtf8Pages = [
    {
      page: "charset-iso-8859-1.html",
      title: "Grüße aus Köln",
      text: "Schöne Grüße: Ärger, Öfen und Übermut, süß und groß.",
    },
    {
      page: "charset-shift_jis.html",
      title: "日本語のテストページ",
      text: "これはシフトJISで書かれた記事です。",
    },
  ];

  // Script injection used to decode non-UTF-8 pages as UTF-8 (#3250).
  it.concurrent.for(nonUtf8Pages)(
    "should keep the characters of $page",
    async ({ page, title, text }, { crawler }) => {
      const { createLinkBookmark, waitForBookmark } = crawler;
      const created = await createLinkBookmark(`http://nginx:80/${page}`);
      const bookmark = await waitForBookmark(
        created.id,
        `${page} is crawled`,
        (b) => b.content.type === "link" && b.content.crawledAt !== null,
      );
      assert(bookmark.content.type === "link");
      expect(bookmark.content.title).toBe(title);
      expect(bookmark.content.htmlContent).toContain(text);
      expect(bookmark.content.htmlContent).not.toContain("�");
    },
  );

  // The archive is made from the UTF-8 serialized DOM, which still declares
  // the page's original charset (#3039).
  it.concurrent.for(nonUtf8Pages)(
    "should archive $page in UTF-8",
    async ({ page, title, text }, { crawler }) => {
      const { apiKey, createLinkBookmark, waitForBookmark, downloadAsset } =
        crawler;
      const created = await createLinkBookmark(`http://nginx:80/${page}`);
      await waitForBookmark(
        created.id,
        `${page} is crawled`,
        (b) => b.content.type === "link" && b.content.crawledAt !== null,
      );
      const trpc = getTrpcClient(apiKey, String(port));
      await trpc.bookmarks.preserveOfflineCopy.mutate({
        bookmarkId: created.id,
        kind: "fullPageArchive",
      });
      const archived = await waitForBookmark(
        created.id,
        `${page} is archived`,
        (b) => b.assets.some((a) => a.assetType === "fullPageArchive"),
      );
      const archiveId = archived.assets.find(
        (a) => a.assetType === "fullPageArchive",
      )?.id;
      assert(archiveId);
      const html = (await downloadAsset(archiveId)).toString("utf8");
      expect(html).toMatch(/<meta[^>]*charset=utf-8/i);
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).toContain(text);
      expect(html).not.toContain("\uFFFD");
      expect(html).not.toContain("&#65533;");
    },
  );

  it.concurrent("should download the banner image", async ({ crawler }) => {
    const { apiKey, createLinkBookmark, waitForBookmark } = crawler;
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

  it.concurrent("should store a full-page archive", async ({ crawler }) => {
    const { apiKey, createLinkBookmark, waitForBookmark, downloadAsset } =
      crawler;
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

  it.concurrent("should preserve offline copies without recrawling", async ({
    crawler,
  }) => {
    const {
      apiKey,
      getBookmark,
      createLinkBookmark,
      waitForBookmark,
      downloadAsset,
    } = crawler;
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

  it.concurrent("should crawl a precrawled archive instead of the live page", async ({
    crawler,
  }) => {
    const { apiKey, waitForBookmark } = crawler;
    const archiveHtml =
      "<!doctype html><html><head><meta charset='utf-8'>" +
      "<title>Précrawled title</title></head><body>" +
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
  });

  it.concurrent("should fail crawling a disallowed non-redirect URL", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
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

  it.concurrent("should fail crawling a redirect to a disallowed URL", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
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

  it.concurrent("image lings jobs be converted into images", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark, downloadAsset } = crawler;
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

  it.concurrent("should convert PDF links into PDFs", async ({ crawler }) => {
    const { createLinkBookmark, waitForBookmark, downloadAsset } = crawler;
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

  it.concurrent("should not store a non-PDF served as application/pdf", async ({
    crawler,
  }) => {
    const { createLinkBookmark, waitForBookmark } = crawler;
    const created = await createLinkBookmark("http://nginx:80/not-a-pdf");
    const bookmark = await waitForBookmark(
      created.id,
      "Mislabeled PDF bookmark crawl fails",
      (b) => b.content.type === "link" && b.content.crawlStatus === "failure",
    );
    assert(bookmark.content.type === "link");
    expect(bookmark.assets).toHaveLength(0);
  });
}
