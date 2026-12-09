import { describe, expect, it, vi } from "vitest";

import type { CrawlContext, CrawlPageResult } from "./common";
import { jsonPart, MultipartWriter } from "../sandbox/protocol";

const mocks = vi.hoisted(() => ({ postToSandbox: vi.fn() }));
vi.mock("../sandbox/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../sandbox/client")>()),
  postToSandbox: mocks.postToSandbox,
}));

import { remoteCrawler } from "./remoteCrawler";

const ctx = {
  jobId: "1",
  bookmarkId: "b1",
  userId: "u1",
  url: "https://example.com/",
  runProxy: {},
  browserCrawlingEnabled: true,
  abortSignal: new AbortController().signal,
} as unknown as CrawlContext;

const opts = { forceStorePdf: false, skipParseOnRetryableStatus: false };
const html = "<html><body>héllo</body></html>";
const screenshot = Buffer.from([0xff, 0xd8, 0x00, 0x0d, 0x0a, 0x2d, 0xff]);
const page = jsonPart("page", { statusCode: 200, url: "https://example.com/" });
const parsed = {
  metadata: { title: "Example" },
  readableContent: { content: "<p>héllo</p>" },
  readerViewAssessment: null,
};

/** Has the mocked sandbox respond with a stream the test writes parts to. */
function sandboxResponds() {
  const writer = new MultipartWriter();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
  });
  mocks.postToSandbox.mockResolvedValueOnce(
    new Response(body, { headers: { "Content-Type": writer.contentType } }),
  );
  controller.enqueue(writer.start());
  return {
    write: (part: Parameters<MultipartWriter["part"]>[0], last = false) =>
      controller.enqueue(Buffer.concat(writer.part(part, { last }))),
    close: () => controller.close(),
  };
}

/** Writes the page's parts, up to (not including) "capturesEnd". */
function writePage(sandbox: ReturnType<typeof sandboxResponds>) {
  sandbox.write(page);
  sandbox.write({ name: "html", contentType: "text/html", data: html });
  sandbox.write({
    name: "screenshot",
    contentType: "image/jpeg",
    data: screenshot,
  });
}

function expectPage(result: CrawlPageResult) {
  expect(result).toMatchObject({
    htmlContent: html,
    statusCode: 200,
    url: "https://example.com/",
    pdf: undefined,
  });
  expect(Buffer.compare(result.screenshot!, screenshot)).toBe(0);
}

describe("remoteCrawler.fetchPage", () => {
  it("returns the page before the parse arrives", async () => {
    const sandbox = sandboxResponds();
    writePage(sandbox);
    sandbox.write(jsonPart("capturesEnd", {}));

    const result = await remoteCrawler.fetchPage(ctx, opts);
    expectPage(result);

    sandbox.write(jsonPart("parsed", parsed), true);
    sandbox.close();
    await expect(result.parsed).resolves.toEqual(parsed);
  });

  it("reads a sandbox that doesn't send capturesEnd", async () => {
    const sandbox = sandboxResponds();
    writePage(sandbox);
    sandbox.write(jsonPart("parsed", parsed), true);
    sandbox.close();

    const result = await remoteCrawler.fetchPage(ctx, opts);
    expectPage(result);
    await expect(result.parsed).resolves.toEqual(parsed);
  });

  it("rejects the parse when another part follows capturesEnd", async () => {
    const sandbox = sandboxResponds();
    writePage(sandbox);
    sandbox.write(jsonPart("capturesEnd", {}));
    sandbox.write({ name: "html", contentType: "text/html", data: html });
    sandbox.write(jsonPart("parsed", parsed), true);
    sandbox.close();

    const result = await remoteCrawler.fetchPage(ctx, opts);
    await expect(result.parsed).rejects.toThrow('Unexpected "html" part');
  });
});

describe("remoteCrawler deadline forwarding", () => {
  /** The params the last sandbox request carried. */
  function lastParams() {
    return mocks.postToSandbox.mock.calls.at(-1)?.[1] as {
      ctx: { remainingJobMs?: number };
    };
  }

  function respondWithPage() {
    const sandbox = sandboxResponds();
    writePage(sandbox);
    sandbox.write(jsonPart("capturesEnd", {}));
    sandbox.write(jsonPart("parsed", parsed), true);
    sandbox.close();
    return sandbox;
  }

  it("forwards the job's remaining time relative to now", async () => {
    respondWithPage();
    const deadline = Date.now() + 30_000;
    const result = await remoteCrawler.fetchPage(
      { ...ctx, jobDeadlineMs: deadline },
      opts,
    );
    const remaining = lastParams().ctx.remainingJobMs;
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(30_000);
    await result.parsed;
  });

  it("sends no remaining time when the job has no deadline", async () => {
    respondWithPage();
    const result = await remoteCrawler.fetchPage(ctx, opts);
    expect(lastParams().ctx.remainingJobMs).toBeUndefined();
    await result.parsed;
  });
});
