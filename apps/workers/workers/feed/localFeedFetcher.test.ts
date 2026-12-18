import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";

// The feed timeout is 5s in production, and the DNS lookup takes 700ms in
// this test. Shrinking the timeout lets us assert the same ordering without
// making the test wait for the real 5s budget.
const REQUEST_TIMEOUT_MS = 300;
const DNS_DELAY_MS = 700;

vi.mock("@karakeep/shared/config", () => ({
  default: {
    allowedInternalHostnames: ["127.0.0.1"],
    maxAssetSizeMb: 10,
    crawler: { ipValidation: { dnsResolverTimeoutSec: 1 } },
    proxy: {
      httpProxy: undefined,
      httpsProxy: undefined,
      noProxy: undefined,
    },
  },
}));

vi.mock("node:dns/promises", () => ({
  default: {
    Resolver: class {
      resolve4() {
        return new Promise<string[]>((resolve) =>
          setTimeout(() => resolve(["127.0.0.1"]), DNS_DELAY_MS),
        );
      }
      resolve6() {
        return Promise.reject(new Error("queryAaaa ENODATA"));
      }
    },
  },
}));

// The test server only listens on loopback, which the DNS validation would
// normally refuse to connect to. Let the mocked resolved address pass the
// validation while keeping hostname vs. IP detection intact.
vi.mock("ipaddr.js", () => ({
  default: {
    isValid: (address: string) =>
      /^[0-9.]+$/.test(address) || address.includes(":"),
    parse: (address: string) => ({
      kind: () => (address.includes(":") ? "ipv6" : "ipv4"),
      range: () => "unicast",
      toByteArray: () => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    }),
  },
}));

import { fetchWithProxy } from "../../network";
import { localFeedFetcher } from "./localFeedFetcher";

const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Test feed</title>
  <link>http://feed.example/</link>
  <description>Test feed</description>
  <item>
    <title>An item</title>
    <link>http://feed.example/1</link>
    <guid>1</guid>
  </item>
</channel></rss>`;

describe("localFeedFetcher", () => {
  let baseUrl = "";
  let feedHostUrl = "";
  const server = http.createServer((req, res) => {
    if (req.url === "/slow") {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/plain" }).end("slow");
      }, 300);
      return;
    }
    res.writeHead(200, { "content-type": "application/rss+xml" }).end(rss);
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    feedHostUrl = `http://feed.example:${port}/feed.xml`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("does not count DNS validation against the feed request timeout", async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) =>
      realTimeout(Math.min(ms, REQUEST_TIMEOUT_MS)),
    );

    const result = await localFeedFetcher.fetch({
      jobId: "test",
      url: feedHostUrl,
      abortSignal: new AbortController().signal,
    });

    expect(result).toMatchObject({
      status: "fetched",
      statusCode: 200,
      items: [{ title: "An item", link: "http://feed.example/1", guid: "1" }],
    });
  });

  test("aborts a request that exceeds its timeout", async () => {
    await expect(
      fetchWithProxy(`${baseUrl}/slow`, { requestTimeoutMs: 50 }),
    ).rejects.toThrow("The operation was aborted");
  });
});
