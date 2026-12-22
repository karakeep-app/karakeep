import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { optimizeBannerImage } from "./bannerImages";

const image = sharp({
  create: { width: 1600, height: 900, channels: 3, background: "#3366cc" },
});

describe("optimizeBannerImage", () => {
  it("converts AVIFs to webp even when that makes them larger", async () => {
    const avif = await image.clone().avif({ quality: 1 }).toBuffer();

    const banner = await optimizeBannerImage(avif, "image/avif");

    expect(banner?.contentType).toBe("image/webp");
    expect(banner!.image.byteLength).toBeGreaterThan(avif.byteLength);
    const { format, width } = await sharp(banner!.image).metadata();
    expect({ format, width }).toEqual({ format: "webp", width: 1200 });
  });

  it("returns null for a broken AVIF", async () => {
    await expect(
      optimizeBannerImage(Buffer.from("not an image"), "image/avif"),
    ).resolves.toBeNull();
  });
});
