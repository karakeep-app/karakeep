import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  MAX_RESOURCE_BYTES,
  filterFetchHeaders,
  handleFetchResourceMessage,
  isNonPublicHost,
} from "../src/background/fetchResource.ts";
import type { FetchResourceRequest } from "../src/background/protocol.ts";

function request(url: string, headers?: Record<string, string>) {
  return { type: 2, url, headers } as unknown as FetchResourceRequest;
}

describe("isNonPublicHost", () => {
  const blocked = [
    "localhost",
    "localhost.",
    "app.localhost",
    "printer.local",
    "db.internal",
    "0.1.2.3",
    "10.0.0.5",
    "127.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "198.19.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "198.51.100.1",
    "203.0.113.1",
    "100.64.0.1",
    "100.100.100.200",
    "100.127.255.255",
    "169.254.169.254",
    "224.0.0.1",
    "239.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "fec0::1",
    "ff02::1",
    "2002:0808:0808::1",
    "2001::1",
    "2001:2::1",
    "2001:3::1",
    "2001:10::1",
    "2001:1ff::1",
    "2001:db8::1",
    "100::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:0:a9fe:a9fe",
    "::ffff:192.0.2.1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::169.254.169.254",
    "64:ff9b::c000:201", // NAT64 -> 192.0.2.1 (reserved)
  ];
  for (const host of blocked) {
    it(`blocks ${host}`, () => {
      assert.equal(isNonPublicHost(host), true);
      assert.equal(isNonPublicHost(`[${host}]`), true);
    });
  }

  const allowed = [
    "example.com",
    "cdn.example.com.",
    "8.8.8.8",
    "172.32.0.1",
    "192.169.0.1",
    "198.20.0.1",
    "100.128.0.1",
    "192.0.1.1",
    "192.88.100.1",
    "198.51.101.1",
    "11.0.0.1",
    "2001:200::1", // just outside reserved 2001::/23
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "::ffff:808:808",
    "64:ff9b::808:808",
  ];
  for (const host of allowed) {
    it(`allows ${host}`, () => {
      assert.equal(isNonPublicHost(host), false);
    });
  }
});

describe("filterFetchHeaders", () => {
  it("keeps only Accept, case-insensitively", () => {
    assert.deepEqual(
      filterFetchHeaders({
        Accept: "image/*",
        Authorization: "Bearer secret",
        Cookie: "a=b",
      }),
      { accept: "image/*" },
    );
  });

  it("returns undefined when nothing allowed", () => {
    assert.equal(filterFetchHeaders({ Cookie: "a=b" }), undefined);
    assert.equal(filterFetchHeaders(undefined), undefined);
  });
});

describe("handleFetchResourceMessage", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects non-http and non-public URLs without fetching", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      throw new Error("must not be called");
    }) as typeof fetch;
    assert.equal(
      (await handleFetchResourceMessage(request("file:///etc/passwd"))).success,
      false,
    );
    assert.equal(
      (await handleFetchResourceMessage(request("http://127.0.0.1/x.png")))
        .success,
      false,
    );
    assert.equal(calls, 0);
  });

  it("returns body, strips transfer headers, sends no credentials", async () => {
    let seenInit: RequestInit | undefined;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      seenInit = init;
      return new Response("abcd", {
        headers: { "content-type": "image/png", "content-length": "4" },
      });
    }) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/a.png", {
        Accept: "image/png",
        Cookie: "secret=1",
      }),
    );
    assert.equal(res.success, true);
    assert.equal(res.body, "YWJjZA==");
    assert.equal(res.url, "https://cdn.example.com/a.png");
    assert.equal(res.headers?.["content-length"], undefined);
    assert.equal(seenInit?.credentials, "omit");
    assert.equal(seenInit?.redirect, "follow");
    assert.deepEqual(seenInit?.headers, { accept: "image/png" });
  });

  it("rejects when the final redirect destination is non-public", async () => {
    globalThis.fetch = (async () =>
      ({
        url: "http://169.254.169.254/latest/meta-data",
        status: 200,
        statusText: "OK",
        headers: new Headers(),
        body: null,
        arrayBuffer: async () => new TextEncoder().encode("secret").buffer,
      }) as unknown as Response) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/redir"),
    );
    assert.equal(res.success, false);
    assert.match(res.error ?? "", /Redirect to unsupported destination/);
  });

  it("accepts a redirect to a public final URL", async () => {
    globalThis.fetch = (async () =>
      ({
        url: "https://cdn.example.com/final.png",
        status: 200,
        statusText: "OK",
        headers: new Headers({ "content-type": "image/png" }),
        body: null,
        arrayBuffer: async () => new TextEncoder().encode("xy").buffer,
      }) as unknown as Response) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/redir"),
    );
    assert.equal(res.success, true);
    assert.equal(res.url, "https://cdn.example.com/final.png");
    assert.equal(res.body, "eHk=");
  });

  it("cancels and rejects bodies over the size limit", async () => {
    let cancelled = false;
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < MAX_RESOURCE_BYTES / chunk.byteLength + 2; i++) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    globalThis.fetch = (async () => new Response(stream)) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/huge.png"),
    );
    assert.equal(res.success, false);
    assert.match(res.error ?? "", /too large/);
    assert.equal(cancelled, true);
  });

  it("fails closed when a redirected response has no verifiable final URL", async () => {
    globalThis.fetch = (async () =>
      ({
        url: "",
        redirected: true,
        type: "cors",
        status: 200,
        statusText: "OK",
        headers: new Headers(),
        body: null,
        arrayBuffer: async () => new TextEncoder().encode("secret").buffer,
      }) as unknown as Response) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/redir"),
    );
    assert.equal(res.success, false);
    assert.match(res.error ?? "", /Redirect to unsupported destination/);
  });

  it("allows a streamed body exactly at the size limit", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < MAX_RESOURCE_BYTES / chunk.byteLength; i++) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });
    globalThis.fetch = (async () => new Response(stream)) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/exact.png"),
    );
    assert.equal(res.success, true);
  });

  it("rejects a streamed body one byte over the size limit", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < MAX_RESOURCE_BYTES / chunk.byteLength; i++) {
          controller.enqueue(chunk);
        }
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    globalThis.fetch = (async () => new Response(stream)) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/over.png"),
    );
    assert.equal(res.success, false);
    assert.match(res.error ?? "", /too large/);
  });

  it("rejects an oversize body on the arrayBuffer fallback path", async () => {
    globalThis.fetch = (async () =>
      ({
        url: "https://cdn.example.com/huge.png",
        status: 200,
        statusText: "OK",
        headers: new Headers(),
        body: null,
        arrayBuffer: async () => new Uint8Array(MAX_RESOURCE_BYTES + 1).buffer,
      }) as unknown as Response) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/huge.png"),
    );
    assert.equal(res.success, false);
    assert.match(res.error ?? "", /too large/);
  });

  it("allows an empty body", async () => {
    globalThis.fetch = (async () => new Response("")) as typeof fetch;
    const res = await handleFetchResourceMessage(
      request("https://cdn.example.com/empty.png"),
    );
    assert.equal(res.success, true);
    assert.equal(res.body, "");
  });
});
