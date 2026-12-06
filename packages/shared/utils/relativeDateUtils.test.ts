import { afterEach, describe, expect, test, vi } from "vitest";

import { toAbsoluteDate } from "./relativeDateUtils";

describe("toAbsoluteDate", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("subtracting a month clamps to the last day of the target month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 2, 31, 12, 0, 0));

    const result = toAbsoluteDate({
      direction: "newer",
      amount: 1,
      unit: "month",
    });

    expect(result).toEqual(new Date(2025, 1, 28, 12, 0, 0));
  });

  test("subtracting a year from a leap day clamps to February 28", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2024, 1, 29, 12, 0, 0));

    const result = toAbsoluteDate({
      direction: "older",
      amount: 1,
      unit: "year",
    });

    expect(result).toEqual(new Date(2023, 1, 28, 12, 0, 0));
  });
});
