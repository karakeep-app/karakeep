import { Context } from "hono";
import { stream } from "hono/streaming";

import type { assets } from "@karakeep/db/schema";
import {
  ASSET_TYPES,
  createAssetReadStream,
  getAssetSize,
  getPresignedAssetUrl,
  readAssetMetadata,
  SUPPORTED_ASSET_TYPES,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { getAlignedExpiry } from "@karakeep/shared/signedTokens";

import { toWebReadableStream } from "./upload";

type AssetRecord = Pick<
  typeof assets.$inferSelect,
  "id" | "userId" | "contentType" | "fileName"
>;

const ASSET_CACHE_CONTROL = "private, max-age=31536000, immutable";
const URL_INTERVAL_SECONDS = 3600;
const URL_GRACE_SECONDS = 900;
const REDIRECT_MARGIN_SECONDS = 60;

// Browsers ignore the download attribute after a cross-origin redirect.
function attachmentDisposition(fileName: string | null) {
  if (!fileName) return "attachment";
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16)}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}

export async function getAssetDownloadUrl(
  asset: AssetRecord,
  {
    tokenExpiresAt,
    download,
  }: { tokenExpiresAt?: number; download?: boolean } = {},
) {
  const alignedExpiry = getAlignedExpiry(
    URL_INTERVAL_SECONDS,
    URL_GRACE_SECONDS,
  );
  const expiresAt = Math.min(alignedExpiry, tokenExpiresAt ?? alignedExpiry);
  // HTML needs the sandbox CSP below. Treat legacy rows without a type the same way.
  if (
    !serverConfig.assetStore.s3.presignedUrls ||
    !asset.contentType ||
    asset.contentType === ASSET_TYPES.TEXT_HTML ||
    !SUPPORTED_ASSET_TYPES.has(asset.contentType) ||
    expiresAt - Date.now() <= REDIRECT_MARGIN_SECONDS * 1000
  ) {
    return { url: undefined, expiresAt };
  }

  // SigV4 includes the signing time in the URL. Keep it stable for the whole
  // interval, starting when this expiry first becomes eligible.
  const start =
    alignedExpiry - (URL_INTERVAL_SECONDS + URL_GRACE_SECONDS) * 1000;
  const url = await getPresignedAssetUrl({
    userId: asset.userId,
    assetId: asset.id,
    signingDate: new Date(start),
    expiresIn: Math.floor((expiresAt - start) / 1000),
    cacheControl: ASSET_CACHE_CONTROL,
    contentDisposition: download
      ? attachmentDisposition(asset.fileName)
      : undefined,
  });
  return { url, expiresAt };
}

export async function serveAsset(
  c: Context,
  asset: AssetRecord,
  tokenExpiresAt?: number,
) {
  const { id: assetId, userId } = asset;
  if (c.req.method === "GET") {
    const { url, expiresAt } = await getAssetDownloadUrl(asset, {
      tokenExpiresAt,
      download: c.req.query("download") === "1",
    });
    if (url) {
      const maxAge =
        Math.floor((expiresAt - Date.now()) / 1000) - REDIRECT_MARGIN_SECONDS;
      c.header(
        "Cache-Control",
        `private, max-age=${Math.max(0, maxAge)}, must-revalidate`,
      );
      c.header("Referrer-Policy", "no-referrer");
      return c.redirect(url, 307);
    }
  }

  const [metadata, size] = await Promise.all([
    readAssetMetadata({
      userId,
      assetId,
    }),

    getAssetSize({
      userId,
      assetId,
    }),
  ]);

  // Default Headers
  c.header("Content-type", metadata.contentType);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Cache-Control", ASSET_CACHE_CONTROL);
  c.header(
    "Content-Security-Policy",
    [
      "sandbox",
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "img-src https: data: blob:",
      "style-src 'unsafe-inline' https: data:",
      "font-src https: data:",
      "connect-src 'none'",
      "media-src https: data: blob:",
      "object-src 'none'",
      "frame-src 'none'",
    ].join("; "),
  );

  const range = c.req.header("Range");
  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : size - 1;

    const fStream = await createAssetReadStream({
      userId,
      assetId,
      start,
      end,
    });
    c.status(206); // Partial Content
    c.header("Content-Range", `bytes ${start}-${end}/${size}`);
    c.header("Accept-Ranges", "bytes");
    c.header("Content-Length", (end - start + 1).toString());
    return stream(c, async (stream) => {
      await stream.pipe(toWebReadableStream(fStream));
    });
  } else {
    const fStream = await createAssetReadStream({
      userId,
      assetId,
    });
    c.status(200);
    c.header("Content-Length", size.toString());
    return stream(c, async (stream) => {
      await stream.pipe(toWebReadableStream(fStream));
    });
  }
}
