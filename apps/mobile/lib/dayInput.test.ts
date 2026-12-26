import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDay, parseDay } from "./dayInput";

describe("parseDay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 14, 9, 30));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads back the day it was given", () => {
    for (const day of ["1900-01-01", "2024-02-29", "2026-03-14"]) {
      expect(formatDay(parseDay(day)!)).toBe(day);
    }
  });

  it("is noon on past days and never later than now", () => {
    expect(parseDay("2024-01-05")).toEqual(new Date(2024, 0, 5, 12));
    expect(parseDay("2026-03-14")).toEqual(new Date(2026, 2, 14, 9, 30));
  });

  it("rejects text that isn't a day between 1900 and today", () => {
    for (const text of [
      "",
      "yesterday",
      "2024-1",
      "2023-02-29",
      "24-01-05",
      "2026-03-15",
    ]) {
      expect(parseDay(text)).toBeNull();
    }
  });
});
