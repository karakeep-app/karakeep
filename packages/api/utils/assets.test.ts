import { Readable } from "node:stream";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AssetTypes } from "@karakeep/db/schema";
import * as assetStore from "@karakeep/shared-server";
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
  assetType: AssetTypes.LINK_BANNER_IMAGE,
  contentType: "image/png",
  fileName: "my image (1).png",
};

describe("presigned asset delivery", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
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

  it.each(["image/png", "video/mp4", "application/pdf"])(
    "caps %s access at the public token's expiry",
    async (contentType) => {
      const publicAsset = { ...asset, contentType };
      vi.setSystemTime(new Date("2026-01-01T12:10:00Z"));
      const tokenExpiresAt = Date.parse("2026-01-01T12:15:00.500Z");
      const { url } = await getAssetDownloadUrl(publicAsset, {
        tokenExpiresAt,
      });
      const params = new URL(url!).searchParams;
      expect(params.get("X-Amz-Date")).toBe("20260101T114500Z");
      expect(params.get("X-Amz-Expires")).toBe("1800");
      vi.setSystemTime(new Date("2026-01-01T12:14:30Z"));
      expect(
        (await getAssetDownloadUrl(publicAsset, { tokenExpiresAt })).url,
      ).toBeUndefined();
    },
  );

  it("requests an attachment only for explicit downloads", async () => {
    const app = new Hono().get("/", (c) => serveAsset(c, asset));
    const response = await app.request("/?download=1");
    const url = new URL(response.headers.get("Location")!);
    expect(url.searchParams.get("response-content-disposition")).toBe(
      "attachment; filename*=UTF-8''my%20image%20%281%29.png",
    );
  });

  it("gives unnamed banner downloads a readable name and extension", async () => {
    const { url } = await getAssetDownloadUrl(
      { ...asset, fileName: null, contentType: "image/webp" },
      { download: true },
    );
    expect(new URL(url!).searchParams.get("response-content-disposition")).toBe(
      "attachment; filename*=UTF-8''Banner%20Image.webp",
    );
  });

  it("also honors explicit downloads when streaming through Karakeep", async () => {
    const html = { ...asset, contentType: "text/html", fileName: "page.html" };
    vi.spyOn(assetStore, "readAssetMetadata").mockResolvedValue(html);
    vi.spyOn(assetStore, "getAssetSize").mockResolvedValue(4);
    vi.spyOn(assetStore, "createAssetReadStream").mockImplementation(async () =>
      Readable.from([Buffer.from("page")]),
    );
    const app = new Hono().get("/", (c) => serveAsset(c, html));
    const response = await app.request("/?download=1");
    expect(response.headers.get("Content-Disposition")).toBe(
      "attachment; filename*=UTF-8''page.html",
    );
    expect(await response.text()).toBe("page");
    const inline = await app.request("/");
    expect(inline.headers.has("Content-Disposition")).toBe(false);
    expect(await inline.text()).toBe("page");
  });

  it.each(["video/mp4", "video/webm", "video/x-matroska", "application/pdf"])(
    "signs authenticated %s reads for 6–7 hours and refreshes redirects on the hour",
    async (contentType) => {
      const media = { ...asset, contentType };
      const app = new Hono().get("/", (c) => serveAsset(c, media));
      vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
      const { url, expiresAt } = await getAssetDownloadUrl(media);
      const params = new URL(url!).searchParams;
      expect(params.get("X-Amz-Date")).toBe("20260101T120000Z");
      expect(params.get("X-Amz-Expires")).toBe("25200");
      expect(expiresAt).toBe(Date.parse("2026-01-01T19:00:00Z"));

      vi.setSystemTime(new Date("2026-01-01T12:59:50Z"));
      const response = await app.request("/", {
        headers: { Range: "bytes=6-9" },
      });
      expect(response.status).toBe(307);
      expect(response.headers.get("Location")).toBe(url);
      expect(response.headers.get("Cache-Control")).toBe(
        "private, max-age=10, must-revalidate",
      );
      expect((await app.request("/?download=1")).status).toBe(307);

      vi.setSystemTime(new Date("2026-01-01T13:00:00Z"));
      const refreshed = await getAssetDownloadUrl(media);
      expect(refreshed.url).not.toBe(url);
      expect(refreshed.expiresAt).toBe(Date.parse("2026-01-01T20:00:00Z"));
    },
  );

  it.each(["text/html", null, "image/svg+xml"])(
    "keeps %s on the sandboxed route",
    async (contentType) => {
      expect(
        (await getAssetDownloadUrl({ ...asset, contentType })).url,
      ).toBeUndefined();
    },
  );

  it.each([
    "application/zip",
    "model/stl",
    "model/3mf",
    "application/octet-stream",
    "text/html",
    "image/svg+xml",
  ])(
    "keeps generic %s attachments on the protected download route",
    async (contentType) => {
      vi.setSystemTime(new Date("2026-01-01T12:10:00Z"));
      expect(
        (
          await getAssetDownloadUrl({
            ...asset,
            assetType: AssetTypes.USER_UPLOADED,
            contentType,
          })
        ).url,
      ).toBeUndefined();
    },
  );

  it("keeps the existing route when presigning is disabled", async () => {
    serverConfig.assetStore.s3.presignedUrls = false;
    try {
      vi.setSystemTime(new Date("2026-01-01T12:10:00Z"));
      expect(
        await getAssetDownloadUrl({ ...asset, contentType: "application/pdf" }),
      ).toEqual({
        url: undefined,
        expiresAt: Date.parse("2026-01-01T13:00:00Z"),
      });
    } finally {
      serverConfig.assetStore.s3.presignedUrls = true;
    }
  });
});
