import fs from "node:fs";

import { ASSET_TYPES } from "@karakeep/shared/assetdb";
import logger from "@karakeep/shared/logger";

// Banners are displayed at most ~768px wide (the bookmark preview), so this
// leaves enough room for high density screens.
const BANNER_MAX_WIDTH = 1200;

// Banners come from untrusted pages, and a small compressed image can decode
// into a huge number of pixels. Larger images are stored as is instead.
const BANNER_MAX_INPUT_PIXELS = 50_000_000;

// Prebuilt Linux x64 binaries for sharp/libvips target x86-64-v2 (-march=nehalem).
// Importing sharp on an older CPU traps with SIGILL during dlopen before JS can
// catch anything, so inspect /proc/cpuinfo before loading it.
const X86_64_V2_FLAGS = [
  "cx16",
  "lahf_lm",
  "popcnt",
  "ssse3",
  "sse4_1",
  "sse4_2",
] as const;

let sharpCpuSupported: boolean | undefined;
let sharpConfigured = false;

function isSharpCpuSupported(): boolean {
  if (sharpCpuSupported !== undefined) {
    return sharpCpuSupported;
  }
  if (process.platform !== "linux" || process.arch !== "x64") {
    sharpCpuSupported = true;
    return true;
  }
  try {
    const cpuinfo = fs.readFileSync("/proc/cpuinfo", "utf8");
    const match = /^flags\s*:\s*(.*)$/m.exec(cpuinfo);
    if (!match) {
      sharpCpuSupported = true;
    } else {
      const flags = new Set(match[1].trim().split(/\s+/));
      sharpCpuSupported = X86_64_V2_FLAGS.every((flag) => flags.has(flag));
    }
  } catch {
    sharpCpuSupported = true;
  }
  if (!sharpCpuSupported) {
    logger.warn(
      "Disabling banner image optimization: CPU lacks x86-64-v2 (SSE4.2) support required by sharp/libvips. Original banner images will be stored as-is.",
    );
  }
  return sharpCpuSupported;
}

/**
 * Banners are only ever displayed, so we store a downscaled webp version of
 * them instead of the original. Returns null if the banner should be stored
 * as is (gifs, already webp, animated, not any smaller as webp, unsupported
 * CPU, or if the conversion failed).
 */
export async function optimizeBannerImage(
  image: Buffer,
  contentType: string,
): Promise<{ image: Buffer; contentType: string } | null> {
  if (
    contentType !== ASSET_TYPES.IMAGE_JPEG &&
    contentType !== ASSET_TYPES.IMAGE_PNG
  ) {
    return null;
  }
  if (!isSharpCpuSupported()) {
    return null;
  }
  try {
    // Lazily loaded as it's a native module that most users of this package don't need.
    const { default: sharp } = await import("sharp");
    if (!sharpConfigured) {
      // Disable libvips's internal pixel/op cache and cap its threadpool to 1
      // thread per image so long-running workers don't accumulate native RSS
      // across per-thread glibc malloc arenas.
      sharp.cache(false);
      sharp.concurrency(1);
      sharpConfigured = true;
    }
    const pipeline = sharp(image, {
      limitInputPixels: BANNER_MAX_INPUT_PIXELS,
    });
    const metadata = await pipeline.metadata();
    if ((metadata.pages ?? 1) > 1) {
      return null;
    }
    const optimized = await pipeline
      .rotate() // Apply the EXIF orientation
      .resize({ width: BANNER_MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    // webp isn't always smaller (e.g. small or heavily compressed pngs).
    if (optimized.byteLength >= image.byteLength) {
      return null;
    }
    return { image: optimized, contentType: ASSET_TYPES.IMAGE_WEBP };
  } catch (e) {
    // Optimizing is best effort, the original gets stored instead.
    logger.warn(`Failed to optimize the banner image: ${e}`);
    return null;
  }
}
