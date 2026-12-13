// The sandbox's routes, through the clients that call them. The routes' work
// (yt-dlp, the asset parsing, the feed fetching) is mocked.
//
// How failures cross the sandbox matters most: the work failing on its input
// (which isn't retried, or is a skipped step) must stay distinguishable from
// the sandbox being unable to do the work (which is retried).

import { Readable } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@karakeep/shared/config", () => ({
  default: {
    maxAssetSizeMb: 10,
    sandbox: { url: "http://sandbox:4000", token: "token" },
    crawler: { numWorkers: 1, jobTimeoutSec: 60, downloadVideoTimeout: 60 },
    assetPreprocessing: { jobTimeoutSec: 60 },
  },
}));
vi.mock("../crawler/localCrawler", () => ({
  localCrawler: { fetchAsset: vi.fn(), fetchBanner: vi.fn() },
  loadPage: vi.fn(),
  parsePage: vi.fn(),
}));
vi.mock("../video/localVideoDownloader", () => ({
  localVideoDownloader: { download: vi.fn() },
}));
// The feed route's timeout, short so that it can pass.
vi.mock("../feed/common", () => ({ FEED_JOB_TIMEOUT_SEC: 0.05 }));
vi.mock("../feed/localFeedFetcher", () => ({
  localFeedFetcher: { fetch: vi.fn() },
}));
vi.mock("../assetPreprocessing/localAssetProcessor", () => ({
  localAssetProcessor: {
    processPdf: vi.fn(),
    readImageText: vi.fn(),
  },
}));

import serverConfig from "@karakeep/shared/config";

import type { AssetJob, PdfStepResult } from "../assetPreprocessing/common";
import type { CrawlContext } from "../crawler/common";
import { AssetProcessorUnavailableError } from "../assetPreprocessing/common";
import { localAssetProcessor } from "../assetPreprocessing/localAssetProcessor";
import { localCrawler } from "../crawler/localCrawler";
import { localFeedFetcher } from "../feed/localFeedFetcher";
import { remoteFeedFetcher } from "../feed/remoteFeedFetcher";
import { remoteCrawler } from "../crawler/remoteCrawler";
import { remoteAssetProcessor } from "../assetPreprocessing/remoteAssetProcessor";
import { localVideoDownloader } from "../video/localVideoDownloader";
import { remoteVideoDownloader } from "../video/remoteVideoDownloader";
import { SandboxError } from "./client";
import { encodeRequest, WORK_FAILED_STATUS } from "./protocol";
import { buildSandboxRoutes } from "./server";

const routes = buildSandboxRoutes("token");

function callSandbox(
  endpoint: string,
  params: object,
  attachments?: { file?: Uint8Array },
) {
  const { contentType, body } = encodeRequest(params, attachments);
  return routes.request(`/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": contentType, Authorization: "Bearer token" },
    body,
  });
}

const videoRequest = {
  jobId: "1",
  url: "https://example.com/video",
  runProxy: { httpProxy: undefined, httpsProxy: undefined, noProxy: undefined },
};

describe("the sandbox's error statuses", () => {
  it("answers a yt-dlp failure with WORK_FAILED_STATUS", async () => {
    vi.mocked(localVideoDownloader.download).mockResolvedValueOnce({
      status: "failed",
      reason: "yt-dlp failed",
    });
    const res = await callSandbox("download-video", videoRequest);
    expect(res.status).toBe(WORK_FAILED_STATUS);
  });

  it("answers any other video download error with a 500", async () => {
    vi.mocked(localVideoDownloader.download).mockRejectedValueOnce(
      new Error("ENOSPC"),
    );
    const res = await callSandbox("download-video", videoRequest);
    expect(res.status).toBe(500);
  });

  it("answers an asset that fails to parse with WORK_FAILED_STATUS", async () => {
    vi.mocked(localAssetProcessor.readImageText).mockRejectedValueOnce(
      new Error("Error attempting to read image"),
    );
    const res = await callSandbox(
      "read-image-text",
      { jobId: "1" },
      { file: new Uint8Array([1, 2, 3]) },
    );
    expect(res.status).toBe(WORK_FAILED_STATUS);
  });

  describe("when the sandbox's own timeout passes first", () => {
    const timeouts = {
      crawl: serverConfig.crawler.jobTimeoutSec,
      video: serverConfig.crawler.downloadVideoTimeout,
      assets: serverConfig.assetPreprocessing.jobTimeoutSec,
    };
    beforeEach(() => {
      serverConfig.crawler.jobTimeoutSec = 0.05;
      serverConfig.crawler.downloadVideoTimeout = 0.05;
      serverConfig.assetPreprocessing.jobTimeoutSec = 0.05;
    });
    afterEach(() => {
      serverConfig.crawler.jobTimeoutSec = timeouts.crawl;
      serverConfig.crawler.downloadVideoTimeout = timeouts.video;
      serverConfig.assetPreprocessing.jobTimeoutSec = timeouts.assets;
    });

    /** Rejects like the tools do when their signal fires. */
    const untilAborted = (signal: AbortSignal) =>
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );

    it("answers an OCR that it stopped with a 504", async () => {
      vi.mocked(localAssetProcessor.readImageText).mockImplementationOnce(
        (job) => untilAborted(job.abortSignal),
      );
      const res = await callSandbox(
        "read-image-text",
        { jobId: "1" },
        { file: new Uint8Array([1, 2, 3]) },
      );
      expect(res.status).toBe(504);
    });

    it("answers an asset download that it stopped with a 504", async () => {
      vi.mocked(localCrawler.fetchAsset).mockImplementationOnce((ctx) =>
        untilAborted(ctx.abortSignal),
      );
      const res = await callSandbox("fetch-asset", {
        ctx: {
          jobId: "1",
          bookmarkId: "b",
          userId: "u",
          url: "https://example.com/",
          runProxy: videoRequest.runProxy,
          browserCrawlingEnabled: false,
        },
        url: "https://example.com/image.png",
        fileType: "image",
      });
      expect(res.status).toBe(504);
    });

    it("answers a feed fetch that it stopped with a 504", async () => {
      vi.mocked(localFeedFetcher.fetch).mockImplementationOnce(
        ({ abortSignal }) => untilAborted(abortSignal),
      );
      const res = await callSandbox("fetch-feed", {
        jobId: "1",
        url: "https://example.com/feed.xml",
      });
      expect(res.status).toBe(504);
    });

    it("answers a yt-dlp run that it stopped with a 504", async () => {
      // yt-dlp reports being stopped as a failed download.
      vi.mocked(localVideoDownloader.download).mockImplementationOnce(
        async ({ abortSignal }) => {
          await untilAborted(abortSignal).catch(() => undefined);
          return { status: "failed", reason: "yt-dlp was killed" };
        },
      );
      const res = await callSandbox("download-video", videoRequest);
      expect(res.status).toBe(504);
    });
  });

  it("rejects a /process-pdf request that asks for no steps", async () => {
    const res = await callSandbox(
      "process-pdf",
      { jobId: "1", text: false, screenshot: false },
      { file: new Uint8Array([1, 2, 3]) },
    );
    expect(res.status).toBe(400);
  });
});

describe("the clients' handling of the sandbox's errors", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  const respondWith = (status: number) =>
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "boom" }), { status }),
    );
  const unreachable = () =>
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

  const download = () =>
    remoteVideoDownloader.download({
      ...videoRequest,
      assetId: "asset",
      abortSignal: new AbortController().signal,
    });

  it("doesn't retry a video that yt-dlp failed to download", async () => {
    respondWith(WORK_FAILED_STATUS);
    await expect(download()).resolves.toMatchObject({ status: "failed" });
  });

  it.each([500, 502, 503])(
    "retries a video download answered with %i",
    async (status) => {
      respondWith(status);
      await expect(download()).rejects.toBeInstanceOf(SandboxError);
    },
  );

  it("retries a video download when the sandbox is unreachable", async () => {
    unreachable();
    await expect(download()).rejects.toThrow("fetch failed");
  });

  const job: AssetJob = {
    jobId: "1",
    abortSignal: new AbortController().signal,
  };
  const readImageText = () =>
    remoteAssetProcessor.readImageText(job, Buffer.from([1, 2, 3]));

  it("reports an asset that failed to parse as the asset's failure", async () => {
    respondWith(WORK_FAILED_STATUS);
    const error = await readImageText().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SandboxError);
    expect(error).not.toBeInstanceOf(AssetProcessorUnavailableError);
  });

  it.each([500, 502, 503])(
    "reports a %i as the sandbox being unavailable",
    async (status) => {
      respondWith(status);
      await expect(readImageText()).rejects.toBeInstanceOf(
        AssetProcessorUnavailableError,
      );
    },
  );

  it("reports an unreachable sandbox as unavailable", async () => {
    unreachable();
    await expect(readImageText()).rejects.toBeInstanceOf(
      AssetProcessorUnavailableError,
    );
  });

  it("returns the text on success", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ text: "hello" }));
    await expect(readImageText()).resolves.toBe("hello");
  });
});

describe("/process-pdf", () => {
  const job: AssetJob = {
    jobId: "1",
    abortSignal: new AbortController().signal,
  };
  const pdf = Buffer.from("%PDF-1.4");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const text: PdfStepResult = {
    step: "text",
    result: { ok: true, value: { text: "hello", metadata: { Title: "t" } } },
  };
  const screenshot: PdfStepResult = {
    step: "screenshot",
    result: { ok: true, value: png },
  };
  const both = { text: true, screenshot: true };
  const fetchMock = vi.fn<typeof fetch>();

  /** Has the sandbox's processPdf yield these results. */
  function sandboxYields(...results: PdfStepResult[]) {
    vi.mocked(localAssetProcessor.processPdf).mockImplementationOnce(
      async function* () {
        yield* results;
      },
    );
  }

  async function collect(steps = both) {
    const results: PdfStepResult[] = [];
    for await (const r of remoteAssetProcessor.processPdf(job, pdf, steps)) {
      results.push(r);
    }
    return results;
  }

  beforeEach(() => {
    // The client talks to the real routes.
    fetchMock.mockImplementation((url, init) =>
      Promise.resolve(
        routes.request(String(url).replace(/^.*\/sandbox\/v1/, ""), init),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("uploads the PDF once and gets back both results", async () => {
    sandboxYields(text, screenshot);
    expect(await collect()).toEqual([text, screenshot]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("reports each step's failure on its own", async () => {
    const failed: PdfStepResult = {
      step: "text",
      result: { ok: false, error: "Invalid PDF structure" },
    };
    sandboxYields(failed, screenshot);
    expect(await collect()).toEqual([failed, screenshot]);
  });

  it("only runs the requested steps", async () => {
    const failed: PdfStepResult = {
      step: "screenshot",
      result: { ok: false, error: "gm not found" },
    };
    sandboxYields(failed);
    expect(await collect({ text: false, screenshot: true })).toEqual([failed]);
    expect(vi.mocked(localAssetProcessor.processPdf)).toHaveBeenLastCalledWith(
      expect.anything(),
      pdf,
      expect.objectContaining({ text: false, screenshot: true }),
    );
  });

  it("hands over the text before the screenshot is ready", async () => {
    let renderScreenshot = () => undefined as void;
    const rendered = new Promise<void>((resolve) => {
      renderScreenshot = resolve;
    });
    vi.mocked(localAssetProcessor.processPdf).mockImplementationOnce(
      async function* () {
        yield text;
        await rendered;
        yield screenshot;
      },
    );
    const results = remoteAssetProcessor.processPdf(job, pdf, both);
    expect((await results.next()).value).toEqual(text);
    renderScreenshot();
    expect((await results.next()).value).toEqual(screenshot);
    expect((await results.next()).done).toBe(true);
  });

  it("stops the sandbox when the worker stops reading", async () => {
    let sandboxSignal: AbortSignal | undefined;
    vi.mocked(localAssetProcessor.processPdf).mockImplementationOnce(
      async function* (job) {
        sandboxSignal = job.abortSignal;
        yield text;
        await new Promise(() => undefined); // A screenshot that never renders.
      },
    );
    const results = remoteAssetProcessor.processPdf(job, pdf, both);
    expect((await results.next()).value).toEqual(text);
    await results.return(undefined);
    await vi.waitFor(() => expect(sandboxSignal?.aborted).toBe(true));
  });

  it("treats a response missing a requested step as the sandbox being unavailable", async () => {
    sandboxYields(text);
    await expect(collect()).rejects.toBeInstanceOf(
      AssetProcessorUnavailableError,
    );
  });

  it("treats a step that throws on the sandbox as the sandbox being unavailable", async () => {
    vi.mocked(localAssetProcessor.processPdf).mockImplementationOnce(
      async function* () {
        yield text;
        throw new Error("aborted");
      },
    );
    await expect(collect()).rejects.toBeInstanceOf(
      AssetProcessorUnavailableError,
    );
  });
});

describe("/fetch-feed", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const fetchFeed = () =>
    remoteFeedFetcher.fetch({
      jobId: "1",
      url: "https://example.com/feed.xml",
      abortSignal: new AbortController().signal,
    });

  beforeEach(() => {
    // The client talks to the real routes.
    fetchMock.mockImplementation((url, init) =>
      Promise.resolve(
        routes.request(String(url).replace(/^.*\/sandbox\/v1/, ""), init),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("returns the feed's items", async () => {
    const items = [
      {
        guid: "1",
        link: "https://example.com/1",
        title: "First",
        categories: ["tech"],
      },
      { guid: "2", link: "https://example.com/2" },
    ];
    vi.mocked(localFeedFetcher.fetch).mockResolvedValueOnce({
      status: "fetched",
      items,
      statusCode: 200,
    });
    await expect(fetchFeed()).resolves.toEqual({
      status: "fetched",
      items,
      statusCode: 200,
    });
    expect(vi.mocked(localFeedFetcher.fetch)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        jobId: "1",
        url: "https://example.com/feed.xml",
      }),
    );
  });

  it("reports a feed that failed to fetch without retrying", async () => {
    const failed = {
      status: "failed" as const,
      reason: "The feed returned a non-success status: 404",
      statusCode: 404,
    };
    vi.mocked(localFeedFetcher.fetch).mockResolvedValueOnce(failed);
    await expect(fetchFeed()).resolves.toEqual(failed);
  });

  it("retries when the sandbox fails to do the work", async () => {
    vi.mocked(localFeedFetcher.fetch).mockRejectedValueOnce(
      new Error("ENOMEM"),
    );
    await expect(fetchFeed()).rejects.toBeInstanceOf(SandboxError);
  });

  it("retries when the sandbox is unreachable", async () => {
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(fetchFeed()).rejects.toThrow("fetch failed");
  });
});

describe("/fetch-banner", () => {
  const ctx = {
    jobId: "1",
    bookmarkId: "b",
    userId: "u",
    url: "https://example.com/",
    runProxy: videoRequest.runProxy,
    browserCrawlingEnabled: false,
    abortSignal: new AbortController().signal,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } satisfies CrawlContext;
  const bannerUrl = "https://example.com/banner.png";
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = Buffer.from("RIFF\0\0\0\0WEBP");
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    // The client talks to the real routes.
    fetchMock.mockImplementation((url, init) =>
      Promise.resolve(
        routes.request(String(url).replace(/^.*\/sandbox\/v1/, ""), init),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("returns the banner that the sandbox downloaded and downscaled", async () => {
    vi.mocked(localCrawler.fetchBanner).mockResolvedValueOnce({
      image: webp,
      contentType: "image/webp",
    });
    await expect(remoteCrawler.fetchBanner(ctx, bannerUrl)).resolves.toEqual({
      image: webp,
      contentType: "image/webp",
    });
    expect(vi.mocked(localCrawler.fetchBanner)).toHaveBeenLastCalledWith(
      expect.anything(),
      bannerUrl,
    );
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("returns null when the banner isn't a usable image", async () => {
    vi.mocked(localCrawler.fetchBanner).mockResolvedValueOnce(null);
    await expect(remoteCrawler.fetchBanner(ctx, bannerUrl)).resolves.toBeNull();
  });

  it("fails when the sandbox fails to download the banner", async () => {
    vi.mocked(localCrawler.fetchBanner).mockRejectedValueOnce(
      new Error("Failed to fetch: 403"),
    );
    await expect(remoteCrawler.fetchBanner(ctx, bannerUrl)).rejects.toThrow(
      "Failed to fetch: 403",
    );
  });

  describe("with a lower MAX_ASSET_SIZE_MB than the sandbox's", () => {
    const config = serverConfig as { maxAssetSizeMb: number };
    const maxAssetSizeMb = config.maxAssetSizeMb;
    beforeEach(() => {
      // 4 bytes.
      config.maxAssetSizeMb = 4 / 1024 / 1024;
    });
    afterEach(() => {
      config.maxAssetSizeMb = maxAssetSizeMb;
    });

    it("rejects a larger banner from the sandbox", async () => {
      vi.mocked(localCrawler.fetchBanner).mockResolvedValueOnce({
        image: png,
        contentType: "image/png",
      });
      await expect(remoteCrawler.fetchBanner(ctx, bannerUrl)).rejects.toThrow(
        "exceeds maximum allowed size",
      );
    });

    it("doesn't send a data URI that's too large", async () => {
      const dataUri = `data:image/png;base64,${Buffer.alloc(2048).toString("base64")}`;
      await expect(remoteCrawler.fetchBanner(ctx, dataUri)).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("with a sandbox that predates the endpoint", () => {
    beforeEach(() => {
      fetchMock.mockResolvedValueOnce(
        new Response("404 Not Found", { status: 404 }),
      );
    });

    it("downloads the banner through /fetch-asset and keeps it as is", async () => {
      vi.mocked(localCrawler.fetchAsset).mockResolvedValueOnce({
        contentType: "image/png",
        body: Readable.from([png]),
      });
      await expect(remoteCrawler.fetchBanner(ctx, bannerUrl)).resolves.toEqual({
        image: png,
        contentType: "image/png",
      });
      expect(vi.mocked(localCrawler.fetchAsset)).toHaveBeenLastCalledWith(
        expect.anything(),
        bannerUrl,
        "banner image",
      );
    });

    it("decodes a data URI itself", async () => {
      const dataUri = `data:image/png;base64,${png.toString("base64")}`;
      const banner = await remoteCrawler.fetchBanner(ctx, dataUri);
      expect(banner?.contentType).toBe("image/png");
      expect(Buffer.compare(banner!.image, png)).toBe(0);
      expect(fetchMock).toHaveBeenCalledOnce();
    });
  });
});
