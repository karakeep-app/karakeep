import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import serverConfig from "@karakeep/shared/config";

import { getAssetDownloadUrl, serveAsset } from "./assets";

// An unreachable endpoint ensures signing never needs an S3 round trip.
vi.hoisted(() => {
  vi.stubEnv("ASSET_STORE_S3_ENDPOINT", "https://s3.invalid");
  vi.stubEnv("ASSET_STORE_S3_REGION", "us-east-1");
  vi.stubEnv("ASSET_STORE_S3_BUCKET", "assets");
  vi.stubEnv("ASSET_STORE_S3_ACCESS_KEY_ID", "test");
  vi.stubEnv("ASSET_STORE_S3_SECRET_ACCESS_KEY", "secret");
  vi.stubEnv("ASSET_STORE_S3_FORCE_PATH_STYLE", "true");
  vi.stubEnv("ASSET_STORE_S3_PRESIGNED_URLS", "true");
});

const asset = {
  id: "asset",
  userId: "owner",
  contentType: "image/png",
  fileName: "my image (1).png",
};

describe("presigned asset delivery", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the URL stable and caches redirects only within its lifetime", async () => {
    vi.setSystemTime(new Date("2026-01-01T12:10:00Z"));
    const { url, expiresAt } = await getAssetDownloadUrl(asset);
    const signed = new URL(url!);
    expect(signed.pathname).toBe("/assets/owner/asset");
    expect(signed.searchParams.has("response-content-disposition")).toBe(false);
    expect(signed.searchParams.get("X-Amz-Date")).toBe("20260101T114500Z");
    expect(signed.searchParams.get("X-Amz-Expires")).toBe("4500");
    expect(expiresAt).toBe(Date.parse("2026-01-01T13:00:00Z"));
    expect(signed.searchParams.get("response-cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );

    vi.setSystemTime(new Date("2026-01-01T12:30:00Z"));
    const app = new Hono().get("/", (c) => serveAsset(c, asset));
    const response = await app.request("/", {
      headers: { Range: "bytes=2-5" },
    });
    expect(response.status).toBe(307);
    expect(response.headers.get("Location")).toBe(url);
    expect(response.headers.get("Cache-Control")).toBe(
      "private, max-age=1740, must-revalidate",
    );
    vi.setSystemTime(new Date("2026-01-01T12:46:00Z"));
    expect((await getAssetDownloadUrl(asset)).url).not.toBe(url);
  });

  it("caps S3 access at the public token's expiry", async () => {
    vi.setSystemTime(new Date("2026-01-01T12:10:00Z"));
    const tokenExpiresAt = Date.parse("2026-01-01T12:15:00.500Z");
    const { url } = await getAssetDownloadUrl(asset, { tokenExpiresAt });
    const params = new URL(url!).searchParams;
    expect(params.get("X-Amz-Date")).toBe("20260101T114500Z");
    expect(params.get("X-Amz-Expires")).toBe("1800");
    vi.setSystemTime(new Date("2026-01-01T12:14:30Z"));
    expect(
      (await getAssetDownloadUrl(asset, { tokenExpiresAt })).url,
    ).toBeUndefined();
  });

  it("requests an attachment only for explicit downloads", async () => {
    const app = new Hono().get("/", (c) => serveAsset(c, asset));
    const response = await app.request("/?download=1");
    const url = new URL(response.headers.get("Location")!);
    expect(url.searchParams.get("response-content-disposition")).toBe(
      "attachment; filename*=UTF-8''my%20image%20%281%29.png",
    );
  });

  it.each(["text/html", null, "image/svg+xml"])(
    "keeps %s on the sandboxed route",
    async (contentType) => {
      expect(
        (await getAssetDownloadUrl({ ...asset, contentType })).url,
      ).toBeUndefined();
    },
  );

  it("keeps the existing route when presigning is disabled", async () => {
    serverConfig.assetStore.s3.presignedUrls = false;
    try {
      expect((await getAssetDownloadUrl(asset)).url).toBeUndefined();
    } finally {
      serverConfig.assetStore.s3.presignedUrls = true;
    }
  });
});
