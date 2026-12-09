import { describe, expect, it, vi } from "vitest";

vi.mock("@karakeep/shared/config", () => ({
  default: {
    crawler: {
      contentSettleSec: 12,
      contentSettleMinChars: 300,
    },
  },
}));

import serverConfig from "@karakeep/shared/config";

import {
  applyReading,
  evaluateSettle,
  initialState,
  waitForContentSettle,
} from "./contentSettle";

const DEFAULT_PARAMS = {
  stableForMs: 1_500,
  minChars: 300,
  longStableForMs: 3_000,
};

describe("evaluateSettle", () => {
  it("settles when long-enough text has been stable for the required window", () => {
    // first reading at t=0 with 500 chars
    const state = initialState(0, 500);
    // at t=1000, only 1000ms have passed (less than 1500ms required)
    const state2 = applyReading(state, 1_000, 500);
    expect(evaluateSettle(state2, 1_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );

    // at t=2000, 2000ms have passed (>= 1500ms required) → settled
    const state3 = applyReading(state2, 2_000, 500);
    expect(evaluateSettle(state3, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("does not settle when long-enough text just changed", () => {
    // 100 → 500 at t=1000, still 500 at t=1500 (only 500ms stable)
    let state = initialState(0, 100);
    state = applyReading(state, 1_000, 500);
    state = applyReading(state, 1_500, 500);
    // stableSince = 1000, nowMs=1500, 1500-1000=500 < 1500
    expect(evaluateSettle(state, 1_500, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });

  it("resets the stable window after a length change", () => {
    // 500 stable for 2s, then drops to 100
    let state = initialState(0, 500);
    state = applyReading(state, 2_000, 500);
    // At t=2000: stable 2000ms but we started at 0 with 500, so stableSince=0
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );

    // Now page changes to 100 chars — stability resets to t=3000
    state = applyReading(state, 3_000, 100);
    // 100 < 300 (minChars), so no settle via content-rich path
    expect(evaluateSettle(state, 3_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });

  it("settles a short page that never changes after the long-stable window", () => {
    // 80 chars, unchanged — legitimate short page (e.g. error page, fixture)
    let state = initialState(0, 80);
    state = applyReading(state, 1_000, 80);
    state = applyReading(state, 2_000, 80);
    // 2 readings, everChanged=false, nowMs-firstReadingMs = 2000 < 3000
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );

    state = applyReading(state, 3_000, 80);
    // nowMs=3000, firstReadingMs=0, 3000-0=3000 >= 3000 → settled via longStable
    expect(evaluateSettle(state, 3_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("does not use longStable when the page ever changed", () => {
    // 65 → 65 (no change) — wait, let me set up: first 65, then 200, then back
    // Actually: skeleton (65) then grows. everChanged=true.
    let state = initialState(0, 65);
    state = applyReading(state, 1_000, 200);
    state = applyReading(state, 2_000, 200);
    state = applyReading(state, 3_000, 200);
    // everChanged=true, 200 < 300, so no settle at all until it grows more
    expect(evaluateSettle(state, 3_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });

  it("returns budget_exhausted when nowMs >= deadlineMs", () => {
    const state = initialState(0, 500);
    const atDeadline = evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS);
    expect(atDeadline.status).toBe("budget_exhausted");

    const pastDeadline = evaluateSettle(state, 12_001, 12_000, DEFAULT_PARAMS);
    expect(pastDeadline.status).toBe("budget_exhausted");
  });

  it("returns budget_exhausted even when text would otherwise be settled", () => {
    // 500 chars, stable since t=0, nowMs=12_000 exactly equals deadline
    const state = initialState(0, 500);
    const settledState = applyReading(state, 1_500, 500);
    expect(
      evaluateSettle(settledState, 12_000, 12_000, DEFAULT_PARAMS).status,
    ).toBe("budget_exhausted");
  });

  it("returns continue when below minChars and still within longStable window", () => {
    const state = initialState(0, 100);
    const state2 = applyReading(state, 1_000, 100);
    // nowMs=2000, firstReadingMs=0, 2000-0=2000 < 3000
    expect(evaluateSettle(state2, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });
});

describe("applyReading", () => {
  it("keeps stableSinceMs when length is unchanged", () => {
    const state = initialState(1_000, 500);
    const updated = applyReading(state, 2_000, 500);
    expect(updated.stableSinceMs).toBe(1_000);
    expect(updated.readingsCount).toBe(2);
    expect(updated.everChanged).toBe(false);
  });

  it("updates stableSinceMs and sets everChanged when length changes", () => {
    const state = initialState(1_000, 100);
    const updated = applyReading(state, 2_000, 500);
    expect(updated.stableSinceMs).toBe(2_000);
    expect(updated.lastLength).toBe(500);
    expect(updated.everChanged).toBe(true);
    expect(updated.firstReadingMs).toBe(1_000);
  });

  it("preserves firstReadingMs across changes", () => {
    let state = initialState(1_000, 100);
    state = applyReading(state, 2_000, 500);
    state = applyReading(state, 3_000, 200);
    expect(state.firstReadingMs).toBe(1_000);
    expect(state.everChanged).toBe(true);
  });
});

describe("waitForContentSettle", () => {
  const jobId = "test-job";

  function mockPage(readings: (number | undefined)[]) {
    let callIndex = 0;
    return {
      evaluate: vi.fn(async () => {
        if (callIndex < readings.length) {
          return readings[callIndex++];
        }
        return readings[readings.length - 1];
      }),
      url: vi.fn(() => "https://example.com/page"),
    } as unknown as import("patchright").Page;
  }

  function setSettleSec(seconds: number) {
    serverConfig.crawler.contentSettleSec = seconds;
  }

  it("returns immediately when budgetSec <= 0", async () => {
    setSettleSec(0);
    const page = mockPage([500]);
    const controller = new AbortController();
    await waitForContentSettle(page, jobId, controller.signal, {
      statusCode: 200,
    });
    expect((page.evaluate as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(
      0,
    );
  });

  it("skips settle for non-2xx status codes", async () => {
    setSettleSec(12);
    const page = mockPage([500]);
    const controller = new AbortController();
    await waitForContentSettle(page, jobId, controller.signal, {
      statusCode: 404,
    });
    expect((page.evaluate as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(
      0,
    );
  });

  it("settles a long stable page quickly (no 12s wait)", async () => {
    setSettleSec(12);
    // Page returns 500 chars every time — stable from first read.
    // settle requires 1.5s of stability at >= 300 chars.
    const page = mockPage([500, 500, 500, 500, 500, 500]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, jobId, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    // Should settle after ~1.5-2s (first read immediate, then polls until stable)
    expect(elapsed).toBeLessThan(5_000);
  });

  it("settles a short unchanged page via longStable path", async () => {
    setSettleSec(12);
    // Page always returns 80 chars — short but never changes.
    // longStableForMs = 3s, so should settle after ~3s.
    const page = mockPage([80, 80, 80, 80, 80, 80, 80, 80, 80, 80]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, jobId, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    // Should settle around 3s (longStable), not 12s
    expect(elapsed).toBeGreaterThanOrEqual(2_500);
    expect(elapsed).toBeLessThan(6_000);
  });

  it("respects maxBudgetMs clamp", async () => {
    setSettleSec(12);
    // Page always 80 chars, would normally settle at ~3s via longStable.
    // With maxBudgetMs=500, should give up after ~500ms.
    const page = mockPage([80, 80, 80, 80, 80, 80, 80, 80]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, jobId, controller.signal, {
      statusCode: 200,
      maxBudgetMs: 500,
    });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(2_000);
  });

  it("returns immediately when maxBudgetMs <= 0", async () => {
    setSettleSec(12);
    const page = mockPage([500]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, jobId, controller.signal, {
      statusCode: 200,
      maxBudgetMs: 0,
    });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(100);
    expect((page.evaluate as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(
      0,
    );
  });

  it("propagates abort immediately", async () => {
    setSettleSec(12);
    // A slow page that never settles — but abort should cut it short.
    const page = mockPage([50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50]);
    const controller = new AbortController();
    // Abort after 600ms — during the first sleep.
    setTimeout(() => controller.abort(), 600);
    const start = Date.now();
    await expect(
      waitForContentSettle(page, jobId, controller.signal, {
        statusCode: 200,
      }),
    ).rejects.toThrow();
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(3_000);
  });
});
