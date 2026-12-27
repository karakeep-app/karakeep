import { afterEach, describe, expect, test, vi } from "vitest";

import { isSameTtsServer } from "./services/ttsProviderConfigService";
import {
  assertTtsUrlAllowed,
  readResponseBytesWithLimit,
  ttsErrorBody,
  ttsFetch,
  TtsResponseTooLargeError,
  TtsUrlNotAllowedError,
} from "./ttsFetch";

describe("assertTtsUrlAllowed", () => {
  test.each([
    "http://169.254.169.254/latest/meta-data",
    "http://169.254.170.2/v2/credentials",
    "http://[::ffff:169.254.169.254]/",
    "http://[::ffff:a9fe:a9fe]/",
    "http://[fd00:ec2::254]/",
    "file:///etc/passwd",
  ])("rejects %s", async (url) => {
    await expect(assertTtsUrlAllowed(url)).rejects.toBeInstanceOf(
      TtsUrlNotAllowedError,
    );
  });

  test.each([
    "http://127.0.0.1:8880/v1",
    "http://192.168.1.10:8880/v1",
    "http://[::1]:8880/v1",
    "http://localhost:8880/v1",
  ])("allows self-hosted address %s", async (url) => {
    await expect(assertTtsUrlAllowed(url)).resolves.toBeUndefined();
  });
});

describe("ttsFetch", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("refuses to follow redirects", async () => {
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    await ttsFetch("http://127.0.0.1:8880/v1/audio/speech", { method: "POST" });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8880/v1/audio/speech",
      expect.objectContaining({ method: "POST", redirect: "error" }),
    );
  });

  test("doesn't fetch blocked hosts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(ttsFetch("http://169.254.169.254/")).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("readResponseBytesWithLimit", () => {
  test("returns body when within limit", async () => {
    const res = new Response("hello world");
    const buf = await readResponseBytesWithLimit(res, 11);
    expect(buf.toString("utf8")).toBe("hello world");
  });

  test("rejects immediately when Content-Length exceeds limit", async () => {
    let pulled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        pulled = true;
      },
    });
    const res = new Response(stream, {
      headers: { "content-length": "100" },
    });
    await expect(readResponseBytesWithLimit(res, 10)).rejects.toBeInstanceOf(
      TtsResponseTooLargeError,
    );
    expect(pulled).toBe(false);
  });

  test("aborts streaming response when accumulated bytes exceed limit", async () => {
    let cancelled = false;
    let count = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        count++;
        controller.enqueue(new Uint8Array(6));
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream);
    await expect(readResponseBytesWithLimit(res, 10)).rejects.toBeInstanceOf(
      TtsResponseTooLargeError,
    );
    expect(cancelled).toBe(true);
    expect(count).toBe(2);
  });

  test("ttsErrorBody bounds huge error bodies without throwing", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(2048)));
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream, { status: 500 });
    const msg = await ttsErrorBody(res);
    expect(cancelled).toBe(true);
    expect(msg.length).toBe(301);
    expect(msg.endsWith("…")).toBe(true);
  });
});

describe("isSameTtsServer", () => {
  test("matches identical origin and path ignoring trailing slashes", () => {
    expect(
      isSameTtsServer("http://localhost:8880/v1", "http://localhost:8880/v1/"),
    ).toBe(true);
    expect(
      isSameTtsServer(
        "https://TTS.Example.com/v1",
        "https://tts.example.com/v1",
      ),
    ).toBe(true);
  });

  test("rejects different host, port, scheme, or path", () => {
    expect(
      isSameTtsServer("http://localhost:8880/v1", "http://evil.example/v1"),
    ).toBe(false);
    expect(
      isSameTtsServer("http://localhost:8880/v1", "http://localhost:9999/v1"),
    ).toBe(false);
    expect(
      isSameTtsServer(
        "https://tts.example.com/v1",
        "http://tts.example.com/v1",
      ),
    ).toBe(false);
    expect(
      isSameTtsServer(
        "http://localhost:8880/v1",
        "http://localhost:8880/other",
      ),
    ).toBe(false);
  });
});
