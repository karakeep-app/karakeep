// Downloading the page's banner image, shared by the two Crawlers: the local
// one downscales what this returns, and the remote one falls back to it when
// the remote sandbox is too old to do that itself.

import { dataUriToBuffer } from "data-uri-to-buffer";
import type { MimeBuffer } from "data-uri-to-buffer";

import { IMAGE_ASSET_TYPES } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";

import type { Banner, CrawlContext, Crawler } from "./common";
import { normalizeContentType } from "../utils/crawlerUtils";

/**
 * SingleFile / precrawled archives inline images as `data:` URIs, so the image
 * URL metascraper extracts can be a base64 blob rather than something fetchable
 * over the network. Decode it locally instead of failing on the unsupported
 * protocol.
 */
function decodeDataUriImage(ctx: CrawlContext, url: string) {
  const { log } = ctx;
  const maxBytes = serverConfig.maxAssetSizeMb * 1024 * 1024;

  // Guardrail 1: cap the size *before* decoding into memory. base64 encodes 3
  // bytes per 4 chars, so a URI longer than 4/3 the limit (plus header slack)
  // must decode past it; the exact check below handles the rest.
  if (url.length > Math.ceil((maxBytes * 4) / 3) + 1024) {
    log.warn(
      `Skipping data URI image: encoded size (${url.length} chars) exceeds maximum allowed size of ${serverConfig.maxAssetSizeMb}MB`,
    );
    return null;
  }

  let asset: MimeBuffer;
  try {
    asset = dataUriToBuffer(url);
  } catch (e) {
    log.error(`Failed to decode data URI image: ${e}`);
    return null;
  }

  // Guardrail 2: never trust the declared mediatype for anything but the raster
  // image types we actually serve as banners. Rejects svg/html/etc.;
  // saveAsset's SUPPORTED_ASSET_TYPES check is the backstop.
  const contentType = normalizeContentType(asset.type);
  if (!contentType || !IMAGE_ASSET_TYPES.has(contentType)) {
    log.warn(
      `Skipping data URI image with unsupported content type: ${contentType}`,
    );
    return null;
  }

  if (asset.byteLength > maxBytes) {
    log.warn(
      `Skipping data URI image: decoded size (${asset.byteLength} bytes) exceeds maximum allowed size of ${serverConfig.maxAssetSizeMb}MB`,
    );
    return null;
  }

  return { image: asset, contentType };
}

async function fetchImage(
  ctx: CrawlContext,
  url: string,
  fetchAsset: Crawler["fetchAsset"],
) {
  const { contentType, body } = await fetchAsset(ctx, url, "banner image");
  const maxBytes = serverConfig.maxAssetSizeMb * 1024 * 1024;
  // Grows in place as chunks arrive, so the banner is never held twice in memory.
  const buffer = new ArrayBuffer(0, { maxByteLength: maxBytes });
  const bytes = new Uint8Array(buffer);
  for await (const chunk of body) {
    ctx.abortSignal.throwIfAborted();
    const data = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    const offset = buffer.byteLength;
    if (offset + data.length > maxBytes) {
      throw new Error(
        `Content length exceeds maximum allowed size: ${serverConfig.maxAssetSizeMb}MB`,
      );
    }
    buffer.resize(offset + data.length);
    bytes.set(data, offset);
  }
  return { image: Buffer.from(buffer, 0, buffer.byteLength), contentType };
}

/**
 * Decodes the banner's data URI, or downloads it with fetchAsset, into memory
 * (banners are small). Returns null if it isn't a usable image.
 */
export async function downloadBanner(
  ctx: CrawlContext,
  url: string,
  fetchAsset: Crawler["fetchAsset"],
): Promise<Banner | null> {
  return url.startsWith("data:")
    ? decodeDataUriImage(ctx, url)
    : await fetchImage(ctx, url, fetchAsset);
}
