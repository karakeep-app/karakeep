import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Page } from "patchright";
import type { TextReading } from "./contentSettle";

const logCalls = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@karakeep/shared/logger", () => ({
  default: logCalls,
}));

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
  settleBudgetFromJobDeadline,
  waitForContentSettle,
} from "./contentSettle";

const DEFAULT_PARAMS = { stableForMs: 1_500, minChars: 300 };
const JOB_ID = "test-job";

/**
 * Builds a reading with the given length. Without an explicit hash the hash is
 * derived from the length, so equal lengths read as identical content by
 * default; pass a distinct hash to model a same-length content swap.
 */
function reading(length: number, hash = length): TextReading {
  return { length, hash };
}

/**
 * A page whose evaluate() returns these readings in order, repeating the last
 * one forever. Records each reading it returned so tests can assert on the
 * sampling order instead of wall-clock call counts.
 */
function mockPage(
  readings: (TextReading | undefined)[],
  url = "https://example.com/page",
) {
  const samples: (TextReading | undefined)[] = [];
  return {
    samples,
    page: {
      evaluate: vi.fn(async () => {
        const value = readings[Math.min(samples.length, readings.length - 1)];
        samples.push(value);
        return value;
      }),
      url: vi.fn(() => url),
    } as unknown as Page,
  };
}

/**
 * Like mockPage but some reads reject (a page navigating away), exercising the
 * catch branch in readPageSignature rather than a resolved undefined.
 */
function mockPageWithSteps(steps: (TextReading | "reject")[]) {
  const samples: (TextReading | "reject")[] = [];
  return {
    samples,
    page: {
      evaluate: vi.fn(async () => {
        const step = steps[Math.min(samples.length, steps.length - 1)];
        samples.push(step);
        if (step === "reject") {
          throw new Error("page is navigating");
        }
        return step;
      }),
      url: vi.fn(() => "https://example.com/page"),
    } as unknown as Page,
  };
}

function setSettleSec(seconds: number) {
  serverConfig.crawler.contentSettleSec = seconds;
}

/**
 * Runs the settle loop under the fake clock until its promise settles. Avoids
 * one giant tick (which makes timer/microtask ordering hard to reason about)
 * and has a hard bound so a regression hangs the test instead of looping.
 */
async function drive<T>(promise: Promise<T>, stepMs = 100): Promise<T> {
  let done = false;
  promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  for (let elapsed = 0; !done; elapsed += stepMs) {
    if (elapsed > 120_000) {
      throw new Error(
        "waitForContentSettle did not finish within the test clock",
      );
    }
    await vi.advanceTimersByTimeAsync(stepMs);
  }
  return promise;
}

describe("evaluateSettle", () => {
  it("settles when long-enough text has been stable for the required window", () => {
    let state = applyReading(EMPTY_STATE, 0, reading(500));
    expect(evaluateSettle(state, 0, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyReading(state, 1_000, reading(500));
    expect(evaluateSettle(state, 1_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyReading(state, 2_000, reading(500));
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("does not settle when long-enough text just changed", () => {
    let state = applyReading(EMPTY_STATE, 0, reading(100));
    state = applyReading(state, 1_000, reading(500));
    state = applyReading(state, 1_500, reading(500));
    expect(evaluateSettle(state, 1_500, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });

  it("does not settle when the text changes at the same length", () => {
    // A skeleton swapped for real content of the exact same length: the
    // length alone would look stable, the signature must reset the window.
    let state = applyReading(EMPTY_STATE, 0, reading(500, 1));
    state = applyReading(state, 1_000, reading(500, 2));
    state = applyReading(state, 2_000, reading(500, 2));
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyReading(state, 3_000, reading(500, 2));
    expect(evaluateSettle(state, 3_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("resets the stable window after a read failure", () => {
    let state = applyReading(EMPTY_STATE, 0, reading(500));
    state = applyReading(state, 1_000, reading(500));
    expect(evaluateSettle(state, 1_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    state = applyFailure(state);
    expect(state.lastLength).toBeUndefined();
    state = applyReading(state, 1_500, reading(500));
    expect(state.stableSinceMs).toBe(1_500);
    expect(evaluateSettle(state, 2_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    expect(evaluateSettle(state, 3_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "settled",
    );
  });

  it("never settles a short page before the budget expires", () => {
    let state = applyReading(EMPTY_STATE, 0, reading(80));
    state = applyReading(state, 1_000, reading(80));
    state = applyReading(state, 2_000, reading(80));
    state = applyReading(state, 3_000, reading(80));
    state = applyReading(state, 5_000, reading(80));
    expect(evaluateSettle(state, 5_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
    expect(evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "budget_exhausted",
    );
  });

  it("returns budget_exhausted when nowMs >= deadlineMs", () => {
    const state = applyReading(EMPTY_STATE, 0, reading(500));
    expect(evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "budget_exhausted",
    );
    expect(evaluateSettle(state, 12_001, 12_000, DEFAULT_PARAMS).status).toBe(
      "budget_exhausted",
    );
  });

  it("returns budget_exhausted even when text would otherwise be settled", () => {
    const state = applyReading(EMPTY_STATE, 0, reading(500));
    expect(evaluateSettle(state, 12_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "budget_exhausted",
    );
  });

  it("returns continue when no successful read has happened yet", () => {
    expect(
      evaluateSettle(EMPTY_STATE, 1_000, 12_000, DEFAULT_PARAMS).status,
    ).toBe("continue");
  });

  it("returns continue when below minChars regardless of stability", () => {
    let state = applyReading(EMPTY_STATE, 0, reading(100));
    state = applyReading(state, 10_000, reading(100));
    expect(evaluateSettle(state, 10_000, 12_000, DEFAULT_PARAMS).status).toBe(
      "continue",
    );
  });
});

describe("applyReading / applyFailure", () => {
  it("sets stableSinceMs on the first reading", () => {
    const state = applyReading(EMPTY_STATE, 1_000, reading(500));
    expect(state.lastLength).toBe(500);
    expect(state.stableSinceMs).toBe(1_000);
    expect(state.lastKnownLength).toBe(500);
  });

  it("keeps stableSinceMs when length is unchanged", () => {
    const state = applyReading(EMPTY_STATE, 1_000, reading(500));
    const updated = applyReading(state, 2_000, reading(500));
    expect(updated).toBe(state);
  });

  it("updates stableSinceMs when length changes", () => {
    const state = applyReading(EMPTY_STATE, 1_000, reading(100));
    const updated = applyReading(state, 2_000, reading(500));
    expect(updated.stableSinceMs).toBe(2_000);
    expect(updated.lastLength).toBe(500);
    expect(updated.lastKnownLength).toBe(500);
  });

  it("updates stableSinceMs when only the signature changes", () => {
    const state = applyReading(EMPTY_STATE, 1_000, reading(500, 1));
    const updated = applyReading(state, 2_000, reading(500, 2));
    expect(updated).not.toBe(state);
    expect(updated.stableSinceMs).toBe(2_000);
    expect(updated.lastLength).toBe(500);
    expect(updated.lastHash).toBe(2);
    expect(updated.lastKnownLength).toBe(500);
  });

  it("resets stability on failure but remembers the last observed length", () => {
    const state = applyReading(EMPTY_STATE, 1_000, reading(500));
    const reset = applyFailure(state);
    expect(reset.lastLength).toBeUndefined();
    expect(reset.stableSinceMs).toBeUndefined();
    // Reporting must not claim 0 chars when content was seen earlier.
    expect(reset.lastKnownLength).toBe(500);
  });

  it("has no known length when the very first reads fail", () => {
    const reset = applyFailure(EMPTY_STATE);
    expect(reset.lastKnownLength).toBeUndefined();
  });

  it("starts the clock fresh after a failure without losing the report length", () => {
    let state = applyReading(EMPTY_STATE, 0, reading(500));
    state = applyFailure(state);
    state = applyReading(state, 1_000, reading(700));
    expect(state.lastKnownLength).toBe(700);
    expect(state.stableSinceMs).toBe(1_000);
  });
});

describe("settleBudgetFromJobDeadline", () => {
  const now = 1_000_000;
  const captureReserveMs = 35_000;

  it("returns undefined when the job has no deadline", () => {
    expect(
      settleBudgetFromJobDeadline(undefined, now, captureReserveMs),
    ).toBeUndefined();
  });

  it("clamps to zero when less than the capture reserve remains (local path)", () => {
    // e.g. a remote sandbox got 1s of the job left, but capture needs 35s.
    expect(
      settleBudgetFromJobDeadline(now + 1_000, now, captureReserveMs),
    ).toBe(0);
    // And it never goes negative, so the settle passes no-op instead of
    // failing.
    expect(
      settleBudgetFromJobDeadline(now - 5_000, now, captureReserveMs),
    ).toBe(0);
  });

  it("keeps the time left beyond the capture reserve", () => {
    expect(
      settleBudgetFromJobDeadline(now + 40_000, now, captureReserveMs),
    ).toBe(5_000);
  });
});

describe("waitForContentSettle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    logCalls.warn.mockReset();
    setSettleSec(12);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns immediately when budgetSec <= 0", async () => {
    setSettleSec(0);
    const { page } = mockPage([reading(500)]);
    const controller = new AbortController();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
    });
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it("skips settle for non-2xx status codes", async () => {
    const { page } = mockPage([reading(500)]);
    const controller = new AbortController();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 404,
    });
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it("returns immediately when maxBudgetMs <= 0", async () => {
    const { page } = mockPage([reading(500)]);
    const controller = new AbortController();
    await waitForContentSettle(page, JOB_ID, controller.signal, {
      statusCode: 200,
      maxBudgetMs: 0,
    });
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it("settles when long-enough text stays stable for >= 1.5s", async () => {
    const { page, samples } = mockPage([reading(500)]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    // Sampled repeatedly, and every sample was the same long text.
    expect(samples.length).toBeGreaterThanOrEqual(2);
    expect(
      samples.every(
        (s) => s !== undefined && s.length === 500 && s.hash === 500,
      ),
    ).toBe(true);
    // Stops polling once settled instead of burning the whole budget.
    const sampledAtSettle = samples.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(samples.length).toBe(sampledAtSettle);
  });

  it("keeps polling a short page until the budget expires (no early settle)", async () => {
    setSettleSec(0.5);
    const { page, samples } = mockPage([reading(80)]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    expect(samples.length).toBeGreaterThanOrEqual(2);
    expect(
      samples.every((s) => s !== undefined && s.length === 80 && s.hash === 80),
    ).toBe(true);
    // Exhausted the budget: no more polling after it ran out.
    const sampledAtEnd = samples.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(samples.length).toBe(sampledAtEnd);
  });

  it("respects maxBudgetMs clamp", async () => {
    const { page, samples } = mockPage([reading(500)]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
        maxBudgetMs: 300,
      }),
    );
    // Short budget: a single sample before the deadline, no settle.
    expect(samples).toEqual([reading(500)]);
  });

  it("recovers from a transient first-read failure and then settles", async () => {
    const { page, samples } = mockPage([undefined, undefined, reading(500)]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    // First two reads failed; the rest saw the stable long text.
    expect(samples.slice(0, 2)).toEqual([undefined, undefined]);
    expect(
      samples
        .slice(2)
        .every((s) => s !== undefined && s.length === 500 && s.hash === 500),
    ).toBe(true);
    expect(samples.length).toBeGreaterThan(2);
  });

  it("recovers when page.evaluate rejects while the page is navigating", async () => {
    const { page, samples } = mockPageWithSteps([
      "reject",
      "reject",
      reading(500),
    ]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    // The rejections reach readPageSignature's catch branch, which counts
    // as a failed read and resets stability.
    expect(samples.slice(0, 2)).toEqual(["reject", "reject"]);
    expect(
      samples
        .slice(2)
        .every((s) => s !== "reject" && s.length === 500 && s.hash === 500),
    ).toBe(true);
  });

  it("captures skeleton-then-content: settles once content stabilises", async () => {
    const { page, samples } = mockPage([
      reading(65),
      reading(65),
      reading(200),
      reading(500),
    ]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    // Skeletons first, then the long content repeatedly.
    expect(samples.slice(0, 4)).toEqual([
      reading(65),
      reading(65),
      reading(200),
      reading(500),
    ]);
    expect(
      samples
        .slice(4)
        .every((s) => s !== undefined && s.length === 500 && s.hash === 500),
    ).toBe(true);
  });

  it("does not settle while the text changes at a constant length", async () => {
    // Four different contents, all exactly 500 chars (the skeleton -> real
    // text swap can preserve the length). A length-only settle would stop at
    // 1.6s; the signature must keep resetting the window until it is stable.
    const { page, samples } = mockPage([
      reading(500, 1),
      reading(500, 2),
      reading(500, 3),
      reading(500, 4),
    ]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    // Stability starts at the 4th read (t=1.2s), so the earliest settle is
    // t=2.8s: 8 polls at a 400ms cadence, well past the 5 a length-only
    // implementation would need.
    expect(samples.length).toBeGreaterThanOrEqual(8);
    expect(samples.slice(-4)).toEqual([
      reading(500, 4),
      reading(500, 4),
      reading(500, 4),
      reading(500, 4),
    ]);
    // The final content is still detected and reported, and polling stops.
    const sampledAtSettle = samples.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(samples.length).toBe(sampledAtSettle);
    expect(logCalls.warn).not.toHaveBeenCalled();
  });

  it("gives up when page.evaluate hangs past the settle budget", async () => {
    setSettleSec(0.3);
    const hanging = new Promise<number>(() => {
      // Intentionally never-resolving promise to simulate hung evaluate
    });
    const evaluate = vi.fn(() => hanging);
    const page = {
      evaluate,
      url: vi.fn(() => "https://example.com"),
    } as unknown as Page;
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    // The bounded read timed out and the loop hit the budget instead of
    // hanging forever.
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(logCalls.warn).toHaveBeenCalled();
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
    const settlePromise = waitForContentSettle(
      page,
      JOB_ID,
      controller.signal,
      {
        statusCode: 200,
      },
    );
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    await expect(settlePromise).rejects.toThrow();
  });

  it("never reports 0 chars when content was seen before a read failure", async () => {
    setSettleSec(0.5);
    const { page, samples } = mockPage([reading(200), undefined]);
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    expect(samples).toContainEqual(reading(200));
    const message = logCalls.warn.mock.calls
      .map((c) => String(c[0]))
      .find((m) => m.includes("Content settle budget"));
    // The page showed 200 chars at some point (then a read failed), so even
    // though it never settled the warning must not claim 0 chars.
    expect(message).toBeDefined();
    expect(message).toContain("200 chars");
    expect(message).not.toContain("only 0 chars");
  });

  it("redacts credentials and query parameters from the logged page URL", async () => {
    setSettleSec(0.5);
    const { page } = mockPage(
      [reading(10)],
      "https://user:secret@example.com/page?token=abc123&next=//evil",
    );
    const controller = new AbortController();
    await drive(
      waitForContentSettle(page, JOB_ID, controller.signal, {
        statusCode: 200,
      }),
    );
    const message = logCalls.warn.mock.calls
      .map((c) => String(c[0]))
      .find((m) => m.includes("Content settle budget"));
    expect(message).toContain("https://example.com/page");
    expect(message).not.toContain("abc123");
    expect(message).not.toContain("secret");
    expect(message).not.toContain("next=");
  });
});
