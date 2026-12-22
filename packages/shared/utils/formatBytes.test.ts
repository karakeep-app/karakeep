import { describe, expect, it } from "vitest";

import { formatBytes } from "./formatBytes";

describe("formatBytes", () => {
  it("formats zero and non-positive values safely", () => {
    expect(formatBytes(0)).toBe("0 Bytes");
    expect(formatBytes(-5)).toBe("0 Bytes");
    expect(formatBytes(0, { shortBytesUnit: true })).toBe("0 B");
  });

  it("formats standard units with configurable decimals", () => {
    expect(formatBytes(512)).toBe("512 Bytes");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 * 1024 * 2.556, 2)).toBe("2.56 MB");
    expect(formatBytes(1024 * 1024 * 2.556, 1)).toBe("2.6 MB");
    expect(formatBytes(512, { decimals: 1, shortBytesUnit: true })).toBe(
      "512 B",
    );
    expect(formatBytes(1024 * 1024, { fixedDecimals: true })).toBe("1.00 MB");
    expect(formatBytes(0, { fixedDecimals: true })).toBe("0 Bytes");
  });

  it("supports locale-aware formatting", () => {
    expect(
      formatBytes(1536, { decimals: 1, shortBytesUnit: true, locale: "en-US" }),
    ).toBe("1.5 KB");
    expect(
      formatBytes(1000, { decimals: 1, shortBytesUnit: true, locale: "en-US" }),
    ).toBe("1,000 B");
  });
});
