import { eq } from "drizzle-orm";
import { beforeAll, expect, test, vi } from "vitest";

import { bookmarkLinks, bookmarks, users } from "@karakeep/db/schema";
import { LinkCrawlerQueue, SearchIndexingQueue } from "@karakeep/shared-server";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { localCrawler } from "./crawler/localCrawler";
import { CrawlerWorker } from "./crawlerWorker";

const mocks = await vi.hoisted(async () => {
  vi.stubEnv("CRAWLER_WAYBACK_MODE", "fallback");
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return { db: getInMemoryDB(true), createRunner: vi.fn() };
});

vi.mock("@karakeep/db", async (original) => ({
  ...(await original<typeof import("@karakeep/db")>()),
  db: mocks.db,
}));

vi.mock("@karakeep/shared/queueing", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/queueing")>()),
  getQueueClient: () => ({ createRunner: mocks.createRunner }),
}));

const url = "https://example.com/article";
const snapshot = {
  metadata: { title: "Saved article" },
  readableContent: { content: "<p>Original story</p>" },
  readerViewAssessment: null,
};
const fetchWayback = vi.spyOn(localCrawler, "fetchWayback");

beforeAll(async () => {
  vi.spyOn(localCrawler, "init").mockResolvedValue(undefined);
  vi.spyOn(localCrawler, "getContentTypeAndMetadata").mockResolvedValue({
    contentType: "text/html",
    metadata: Promise.resolve(null),
  });
  vi.spyOn(SearchIndexingQueue, "enqueue").mockResolvedValue(undefined);
  await CrawlerWorker.build(LinkCrawlerQueue);
});

async function setup(statusCode: number) {
  const [user] = await mocks.db
    .insert(users)
    .values({ name: "Test", email: `test-${statusCode}@example.com` })
    .returning();
  const [{ id }] = await mocks.db
    .insert(bookmarks)
    .values({ userId: user.id, type: BookmarkTypes.LINK })
    .returning();
  await mocks.db
    .insert(bookmarkLinks)
    .values({ id, url, author: "Saved author" });
  vi.spyOn(localCrawler, "fetchPage").mockResolvedValue({
    statusCode,
    url,
    screenshot: undefined,
    pdf: undefined,
    htmlContent: "<title>Error</title>",
    parsed: Promise.resolve({
      metadata: { title: "Error" },
      readableContent: { content: "<p>Error</p>" },
      readerViewAssessment: null,
    }),
  });
  fetchWayback
    .mockClear()
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValue(null);
  const { run } = mocks.createRunner.mock.calls[0][1];
  const crawl = (runNumber: number) =>
    run({
      id: "job",
      data: { bookmarkId: id, runInference: false },
      runNumber,
      priority: 0,
      abortSignal: new AbortController().signal,
    });
  const read = () =>
    mocks.db.query.bookmarkLinks.findFirst({ where: eq(bookmarkLinks.id, id) });
  return { crawl, read };
}

test.each([404, 410])(
  "recovers a %i immediately and keeps the article on a later archive miss",
  async (statusCode) => {
    const { crawl, read } = await setup(statusCode);
    await crawl(0);
    const recovered = await read();
    expect(recovered).toMatchObject({
      url,
      crawlStatusCode: statusCode,
      title: snapshot.metadata.title,
      htmlContent: snapshot.readableContent.content,
      author: "Saved author",
    });

    await crawl(0);
    expect(fetchWayback).toHaveBeenCalledTimes(2);
    expect(await read()).toMatchObject({
      title: snapshot.metadata.title,
      htmlContent: snapshot.readableContent.content,
    });
  },
);

test.each([403, 429, 503])(
  "only recovers a %i on the last live attempt",
  async (statusCode) => {
    const { crawl, read } = await setup(statusCode);
    const last = LinkCrawlerQueue.opts.defaultJobArgs.numRetries;
    await expect(crawl(last - 1)).rejects.toThrow("Will retry crawl");
    expect(fetchWayback).not.toHaveBeenCalled();
    await crawl(last);
    expect(fetchWayback).toHaveBeenCalledTimes(1);
    expect(await read()).toMatchObject({
      crawlStatusCode: statusCode,
      htmlContent: snapshot.readableContent.content,
    });
  },
);
