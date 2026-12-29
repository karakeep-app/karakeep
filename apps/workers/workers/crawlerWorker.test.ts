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
    .values({ name: "Test", email: `${crypto.randomUUID()}@example.com` })
    .returning();
  const [{ id }] = await mocks.db
    .insert(bookmarks)
    .values({ userId: user.id, type: BookmarkTypes.LINK })
    .returning();
  await mocks.db
    .insert(bookmarkLinks)
    .values({ id, url, author: "Saved author" });
  const parse = vi.fn(async () => ({
    metadata: { title: "Error" },
    readableContent: { content: "<p>Error</p>" },
    readerViewAssessment: null,
  }));
  vi.spyOn(localCrawler, "fetchPage").mockImplementation(async () => ({
    statusCode,
    url,
    screenshot: undefined,
    pdf: undefined,
    htmlContent: "<title>Error</title>",
    parsed: parse(),
  }));
  fetchWayback
    .mockClear()
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValue(null);
  const { run } = mocks.createRunner.mock.calls[0][1];
  const crawl = (
    runNumber: number,
    abortSignal = new AbortController().signal,
  ) =>
    run({
      id: "job",
      data: { bookmarkId: id, runInference: false },
      runNumber,
      priority: 0,
      abortSignal,
    });
  const read = () =>
    mocks.db.query.bookmarkLinks.findFirst({ where: eq(bookmarkLinks.id, id) });
  return { crawl, read, parse };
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

test("recovers an unparseable 404 and rethrows the parse error on an archive miss", async () => {
  const error = new Error("Parser timed out");
  const { crawl, read, parse } = await setup(404);
  parse.mockRejectedValue(error);
  await crawl(0);
  expect(await read()).toMatchObject({
    crawlStatusCode: 404,
    htmlContent: snapshot.readableContent.content,
  });

  await expect(crawl(0)).rejects.toBe(error);
  expect(fetchWayback).toHaveBeenCalledTimes(2);
});

test("does not share a successful URL just because parsing failed", async () => {
  const error = new Error("Parser timed out");
  const { crawl, parse } = await setup(200);
  parse.mockRejectedValue(error);
  await expect(crawl(0)).rejects.toBe(error);
  expect(fetchWayback).not.toHaveBeenCalled();
});

test("cancelling during a 410 parse stops the crawl before recovery", async () => {
  const { crawl, parse } = await setup(410);
  const controller = new AbortController();
  const reason = new Error("Job cancelled");
  parse.mockImplementation(() => {
    setImmediate(() => controller.abort(reason));
    return Promise.withResolvers<never>().promise;
  });
  await expect(crawl(0, controller.signal)).rejects.toBe(reason);
  expect(fetchWayback).not.toHaveBeenCalled();
});
