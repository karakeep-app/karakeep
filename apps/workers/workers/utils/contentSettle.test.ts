import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Page } from "patchright";

vi.mock("@karakeep/shared/config", () => ({
  default: {
    crawler: {
      contentSettleSec: 12,
    },
  },
}));

import serverConfig from "@karakeep/shared/config";

import {
  EMPTY_STATE,
  applyFailure,
  applyReading,
  evaluateSettle,
  waitForContentSettle,
} from "./contentSettle";

const DEFAULT_PARAMS = { stableForMs: 1_500, minChars: 300 };
const JOB_ID = "test-job";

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
  } as unknown as Page;
}

function setSettleSec(seconds: number) {
  serverConfig.crawler.contentSettleSec = seconds;
}

beforeEach(() => {
  setSettleSec(12);
});

describe("evaluateSettle", () => {
  it("settles when long-enough text has been stable for the required window", () => {
    let state = applyReading(EMPTY_STATE, 0, 500);
    expect(evaluateSettle(state, 0, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyReading(state, 1_000, 500);
    expect(evaluateSettle(state, 1_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyReading(state, 2_000, 500);
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("does not settle when long-enough text just changed", () => {
    let state = applyReading(EMPTY_STATE, 0, 100);
    state = applyReading(state, 1_000, 500);
    state = applyReading(state, 1_500, 500);
    expect(evaluateSettle(state, 1_500, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });

  it("resets the stable window after a read failure", () => {
    let state = applyReading(EMPTY_STATE, 0, 500);
    state = applyReading(state, 1_000, 500);
    expect(evaluateSettle(state, 1_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyFailure(state);
    expect(state.lastLength).toBeUndefined();
    state = applyReading(state, 1_500, 500);
    expect(state.stableSinceMs).toBe(1_500);
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    expect(evaluateSettle(state, 3_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("never settles a short page before the budget expires", () => {
    let state = applyReading(EMPTY_STATE, 0, 80);
    state = applyReading(state, 1_000, 80);
    state = applyReading(state, 2_000, 80);
    state = applyReading(state, 3_000, 80);
    state = applyReading(state, 5_000, 80);
    expect(evaluateSettle(state, 5_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    expect(evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "budget_exhausted",
    );
  });

  it("returns budget_exhausted when nowMs >= deadlineMs", () => {
    const state = applyReading(EMPTY_STATE, 0, 500);
    expect(
      evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS).status,
    ).toBe("budget_exhausted");
    expect(
      evaluateSettle(state, 12_001, 12_000, DEFAULT_PARAMS).status,
    ).toBe("budget_exhausted");
  });

  it("returns budget_exhausted even when text would otherwise be settled", () => {
    const state = applyReading(EMPTY_STATE, 0, 500);
    expect(
      evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS).status,
    ).toBe("budget_exhausted");
  });

  it("returns continue when no successful read has happened yet", () => {
    expect(
      evaluateSettle(EMPTY_STATE, 1_000, 12_000, DEFAULT_PARAMS).status,
    ).toBe("continue");
  });

  it("returns continue when below minChars regardless of stability", () => {
    let state = applyReading(EMPTY_STATE, 0, 100);
    state = applyReading(state, 10_000, 100);
    expect(evaluateSettle(state, 10_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });
});

describe("applyReading / applyFailure", () => {
  it("sets stableSinceMs on the first reading", () => {
    const state = applyReading(EMPTY_STATE, 1_000, 500);
    expect(state.lastLength).toBe(500);
    expect(state.stableSinceMs).toBe(1_000);
  });

  it("keeps stableSinceMs when length is unchanged", () => {
    const state = applyReading(EMPTY_STATE, 1_000, 500);
    const updated = applyReading(state, 2_000, 500);
    expect(updated).toBe(state);
  });

  it("updates stableSinceMs when length changes", () => {
    const state = applyReading(EMPTY_STATE, 1_000, 100);
    const updated = applyReading(state, 2_000, 500);
    expect(updated.stableSinceMs).toBe(2_000);
    expect(updated.lastLength).toBe(500);
  });

  it("resets state on failure so next success starts the clock", () => {
    const state = applyReading(EMPTY_STATE, 1_000, 500);
    const reset = applyFailure(state);
    expect(reset).toBe(EMPTY_STATE);
  });
});

describe("waitForContentSettle", () => {
  it("returns immediately when budgetSec <= 0", async () => {
    setSettleSec(0);
    const page = mockPage([500]);
    const controller = new AbortController();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it("skips settle for non-2xx status codes", async () => {
    const page = mockPage([500]);
    const controller = new AbortController();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 404,
    });
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it("returns immediately when maxBudgetMs <= 0", async () => {
    const page = mockPage([500]);
    const controller = new AbortController();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
      maxBudgetMs: 0,
    });
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it("settles when long-enough text stays stable for >= 1.5s", async () => {
    const page = mockPage([500]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    expect(page.evaluate).toHaveBeenCalledTimes(5);
    expect(elapsed).toBeGreaterThanOrEqual(1_500);
    expect(elapsed).toBeLessThan(3_000);
  });

  it("keeps polling a short page until budget expires (no early settle)", async () => {
    setSettleSec(0.5);
    const page = mockPage([80]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    expect(page.evaluate).toHaveBeenCalledTimes(2);
    expect(elapsed).toBeGreaterThanOrEqual(400);
    expect(elapsed).toBeLessThan(1_000);
  });

  it("respects maxBudgetMs clamp", async () => {
    const page = mockPage([500]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
      maxBudgetMs: 300,
    });
    const elapsed = Date.now() - start;
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(600);
  });

  it("recovers from a transient first-read failure and then settles", async () => {
    const page = mockPage([undefined, undefined, 500]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    expect(page.evaluate).toHaveBeenCalledTimes(7);
    expect(elapsed).toBeGreaterThanOrEqual(2_000);
    expect(elapsed).toBeLessThan(4_000);
  });

  it("captures skeleton-then-content: settles once content stabilises", async () => {
    const page = mockPage([65, 65, 200, 500]);
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    expect(page.evaluate).toHaveBeenCalledTimes(8);
    expect(elapsed).toBeGreaterThanOrEqual(2_500);
    expect(elapsed).toBeLessThan(4_000);
  });

  it("gives up when page.evaluate hangs past the settle budget", async () => {
    setSettleSec(0.3);
    const hanging = new Promise<number>(() => {
      // Intentionally never-resolving promise to simulate hung evaluate
    });
    const page = {
      evaluate: vi.fn(() => hanging),
      url: vi.fn(() => "https://example.com"),
    } as unknown as Page;
    const controller = new AbortController();
    const start = Date.now();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    const elapsed = Date.now() - start;
    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(800);
  });

  it("propagates abort even during a pending page.evaluate", async () => {
    const hanging = new Promise<number>(() => {
      // Intentionally never-resolving promise to simulate hung evaluate
    });
    const page = {
      evaluate: vi.fn(() => hanging),
      url: vi.fn(() => "https://example.com"),
    } as unknown as Page;
    const controller = new AbortController();
    const settlePromise = waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    setTimeout(() => controller.abort(), 100);
    const start = Date.now();
    await expect(settlePromise).rejects.toThrow();
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(500);
  });
});
