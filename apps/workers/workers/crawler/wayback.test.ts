import dns from "node:dns/promises";
import { Response } from "node-fetch";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CrawlContext } from "./common";
import { fetchWithProxy } from "../../network";
import { runParseSubprocess } from "../utils/html/parseSubprocess";
import { fetchWayback } from "./wayback";

vi.mock("@karakeep/shared/config", () => ({
  default: {
    allowedInternalHostnames: [".corp.example"],
    crawler: { ipValidation: { dnsResolverTimeoutSec: 1 } },
    maxAssetSizeMb: 1,
  },
}));
vi.mock("../../network", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../network")>()),
  fetchWithProxy: vi.fn(),
}));
vi.mock("../utils/html/parseSubprocess", () => ({
  runParseSubprocess: vi.fn(),
}));

const ctx: CrawlContext = {
  jobId: "1",
  bookmarkId: "b",
  userId: "u",
  url: "https://93.184.216.34/story?a=1&b=2#private",
  runProxy: { httpProxy: undefined, httpsProxy: undefined, noProxy: undefined },
  browserCrawlingEnabled: true,
  abortSignal: new AbortController().signal,
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
};
const saved = new Date("2020-01-01T12:34:56Z");
const timestamp = "20191231235959";
const closest = {
  available: true,
  status: "200",
  timestamp,
  url: `http://web.archive.org/web/${timestamp}/https://93.184.216.34/story?a=1&b=2`,
};
const headers = {
  "memento-datetime": "Tue, 31 Dec 2019 23:59:59 GMT",
  "content-type": "text/html; charset=windows-1252",
};
const fetch = vi.mocked(fetchWithProxy);
function lookup(snapshot: typeof closest | undefined) {
  fetch.mockResolvedValueOnce(
    new Response(JSON.stringify({ archived_snapshots: { closest: snapshot } })),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("Wayback", () => {
  it.each([
    "file:///tmp/document",
    "https://user:secret@public.example/",
    "http://printer/",
    "http://server.local./",
    "https://intranet.internal/",
    "http://127.0.0.1/",
    "http://10.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "https://calendar.corp.example/",
    "https://web.archive.org/web/20200101/https://example.com/",
  ])("never sends %s to Wayback", async (url) => {
    await expect(fetchWayback({ ...ctx, url }, saved)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a mixed public and private DNS result", async () => {
    vi.spyOn(dns.Resolver.prototype, "resolve4").mockResolvedValue([
      "93.184.216.34",
    ]);
    vi.spyOn(dns.Resolver.prototype, "resolve6").mockResolvedValue(["fd00::1"]);
    await expect(
      fetchWayback({ ...ctx, url: "https://mixed.example/" }, saved),
    ).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not share a name when the DNS resolver times out", async () => {
    const timeout = Object.assign(new Error("DNS timeout"), {
      code: "ETIMEOUT",
    });
    vi.spyOn(dns.Resolver.prototype, "resolve4").mockRejectedValue(timeout);
    vi.spyOn(dns.Resolver.prototype, "resolve6").mockRejectedValue(timeout);
    await expect(
      fetchWayback({ ...ctx, url: "https://timeout.example/" }, saved),
    ).rejects.toThrow("DNS timeout");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the save date and parses raw HTML against the bookmark URL", async () => {
    lookup(closest);
    fetch.mockResolvedValueOnce(
      new Response(Buffer.from("<p>Café</p>", "latin1"), { headers }),
    );
    const parsed = {
      metadata: { title: "Café" },
      readableContent: { content: "<p>Café</p>" },
      readerViewAssessment: null,
    };
    vi.mocked(runParseSubprocess).mockResolvedValueOnce(parsed);
    expect(await fetchWayback(ctx, saved)).toEqual(parsed);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(
      "https://archive.org/wayback/available",
    );
    expect(url.searchParams.get("timestamp")).toBe("20200101123456");
    expect(url.searchParams.get("url")).toBe(
      "https://93.184.216.34/story?a=1&b=2",
    );
    expect(fetch.mock.calls[1][0]).toBe(
      "https://web.archive.org/web/20191231235959id_/https://93.184.216.34/story?a=1&b=2",
    );
    expect(fetch.mock.calls[1][1]).toMatchObject({
      maxRedirects: 0,
      size: 1024 * 1024,
    });
    expect(runParseSubprocess).toHaveBeenCalledWith(
      "<p>Café</p>",
      ctx.url,
      ctx.jobId,
      ctx.abortSignal,
      ctx.runProxy,
      { offline: true },
    );
  });

  it.each([
    undefined,
    { ...closest, status: "404" },
    {
      ...closest,
      url: closest.url.replace("web.archive.org", "other.example"),
    },
  ])("ignores missing or invalid captures", async (snapshot) => {
    lookup(snapshot);
    await expect(fetchWayback(ctx, saved)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    new Response("Outage", { headers: { "content-type": "text/html" } }),
    new Response("PDF", {
      headers: { ...headers, "content-type": "application/pdf" },
    }),
    new Response("<title>Just a moment...</title>", { headers }),
    new Response("Not found", { status: 404, headers }),
  ])("rejects unusable replay responses", async (response) => {
    lookup(closest);
    fetch.mockResolvedValueOnce(response);
    await expect(fetchWayback(ctx, saved)).resolves.toBeNull();
    expect(runParseSubprocess).not.toHaveBeenCalled();
  });

  it("pauses subsequent lookups for five minutes after a 429", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    fetch.mockResolvedValueOnce(new Response("", { status: 429 }));
    await fetchWayback(ctx, saved);
    await fetchWayback(ctx, saved);
    expect(fetch).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 300_000);
    lookup(undefined);
    await fetchWayback(ctx, saved);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
