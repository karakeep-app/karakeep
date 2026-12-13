import { Context } from "hono";
import { stream } from "hono/streaming";
import { getExtension } from "hono/utils/mime";

import type { assets } from "@karakeep/db/schema";
import { AssetTypes } from "@karakeep/db/schema";
import {
  ASSET_TYPES,
  createAssetReadStream,
  getAssetSize,
  getPresignedAssetUrl,
  readAssetMetadata,
  SUPPORTED_ASSET_TYPES,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  VIDEO_ASSET_TYPES,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { getAlignedExpiry } from "@karakeep/shared/signedTokens";
import {
  humanFriendlyNameForAssertType,
  mapDBAssetTypeToUserType,
} from "@karakeep/trpc/lib/attachments";

import { toWebReadableStream } from "./upload";

type AssetRecord = Pick<
  typeof assets.$inferSelect,
  "id" | "userId" | "assetType" | "contentType" | "fileName"
>;

const ASSET_CACHE_CONTROL = "private, max-age=31536000, immutable";
const URL_INTERVAL_SECONDS = 3600;
const URL_GRACE_SECONDS = 900;
const MEDIA_SESSION_SECONDS = 6 * 3600;
const REDIRECT_MARGIN_SECONDS = 60;

// Browsers ignore the download attribute after a cross-origin redirect.
function attachmentDisposition(asset: AssetRecord) {
  let fileName = asset.fileName;
  if (!fileName) {
    fileName = humanFriendlyNameForAssertType(
      mapDBAssetTypeToUserType(asset.assetType),
    );
    const extension = asset.contentType && getExtension(asset.contentType);
    if (extension) fileName += `.${extension}`;
  }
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
  const defaultExpiry = Math.min(
    alignedExpiry,
    tokenExpiresAt ?? alignedExpiry,
  );
  // HTML needs the sandbox CSP below. Treat legacy rows without a type the same way.
  if (
    !serverConfig.assetStore.s3.presignedUrls ||
    !asset.contentType ||
    asset.contentType === ASSET_TYPES.TEXT_HTML ||
    !SUPPORTED_ASSET_TYPES.has(asset.contentType) ||
    (asset.assetType === AssetTypes.USER_UPLOADED &&
      !SUPPORTED_UPLOAD_ASSET_TYPES.has(asset.contentType)) ||
    defaultExpiry - Date.now() <= REDIRECT_MARGIN_SECONDS * 1000
  ) {
    return { url: undefined, expiresAt: defaultExpiry };
  }

  // Players and PDF viewers reuse the redirect target for later range requests.
  // Rotate it hourly, leaving at least six hours for the current session.
  const longSession =
    tokenExpiresAt === undefined &&
    (VIDEO_ASSET_TYPES.has(asset.contentType) ||
      asset.contentType === ASSET_TYPES.APPLICATION_PDF);
  const windowEnd = longSession
    ? getAlignedExpiry(URL_INTERVAL_SECONDS, 0)
    : alignedExpiry - URL_GRACE_SECONDS * 1000;
  const expiresAt = longSession
    ? windowEnd + MEDIA_SESSION_SECONDS * 1000
    : defaultExpiry;
  // SigV4 includes the signing time in the URL. Keep it stable for the whole hour.
  const start = windowEnd - URL_INTERVAL_SECONDS * 1000;
  const url = await getPresignedAssetUrl({
    userId: asset.userId,
    assetId: asset.id,
    signingDate: new Date(start),
    expiresIn: Math.floor((expiresAt - start) / 1000),
    cacheControl: ASSET_CACHE_CONTROL,
    contentDisposition: download ? attachmentDisposition(asset) : undefined,
  });
  if (!url) return { url: undefined, expiresAt: defaultExpiry };
  const redirectExpiresAt = longSession
    ? windowEnd
    : expiresAt - REDIRECT_MARGIN_SECONDS * 1000;
  return { url, expiresAt, redirectExpiresAt };
}

export async function serveAsset(
  c: Context,
  asset: AssetRecord,
  tokenExpiresAt?: number,
) {
  const { id: assetId, userId } = asset;
  const download = c.req.query("download") === "1";
  if (c.req.method === "GET") {
    const { url, redirectExpiresAt } = await getAssetDownloadUrl(asset, {
      tokenExpiresAt,
      download,
    });
    if (url) {
      const maxAge = Math.floor((redirectExpiresAt - Date.now()) / 1000);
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
  if (download) {
    c.header("Content-Disposition", attachmentDisposition(asset));
  }
  c.header("X-Content-Type-Options", "nosniff");
  if (
    metadata.downloadOnly ||
    // Legacy uploads allow HTML page archives without purpose=attachment.
    // If attached as a user file, they must download rather than render inline.
    (asset.assetType === AssetTypes.USER_UPLOADED &&
      (!SUPPORTED_UPLOAD_ASSET_TYPES.has(metadata.contentType) ||
        metadata.contentType === ASSET_TYPES.TEXT_HTML))
  ) {
    // RFC 5987 encoding keeps names out of HTTP syntax, including CR/LF.
    const name = encodeURIComponent(metadata.fileName ?? "attachment").replace(
      /['()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    c.header(
      "Content-Disposition",
      `attachment; filename="attachment"; filename*=UTF-8''${name}`,
    );
  }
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
