// After networkidle, SPA pages may still show only a loading skeleton.
// waitForContentSettle polls document.body.innerText and waits until the
// visible text has stopped changing AND meets a minimum length, or until a
// budget expires. The decision logic is a pure function (evaluateSettle) so
// it can be unit-tested without a browser.
import { setTimeout as sleep } from "node:timers/promises";
import type { Page } from "patchright";

import { setSpanAttributes } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { abortRace, raceWith } from "../../utils";

export interface SettleReading {
  /** Timestamp in ms when the reading was taken. */
  timeMs: number;
  /** document.body.innerText.trim().length at that moment. */
  length: number;
}

export interface SettleParams {
  /** How long the length must remain unchanged before the page is "settled". */
  stableForMs: number;
  /** Minimum innerText length the page must reach before settle can succeed. */
  minChars: number;
  /** Readings taken so far, oldest first. */
  readings: SettleReading[];
  /** Wall-clock time the settle attempt started. */
  startedAtMs: number;
  /** Absolute deadline after which settle must give up. */
  deadlineMs: number;
  /** Current wall-clock time. */
  nowMs: number;
}

export type SettleOutcome =
  | { status: "settled"; reading: SettleReading }
  | { status: "budget_exhausted"; lastReading: SettleReading }
  | { status: "continue" };

/**
 * Pure decision function: given the readings taken so far and the time
 * window, returns whether the page has settled, the budget ran out, or
 * polling should continue.
 */
export function evaluateSettle(params: SettleParams): SettleOutcome {
  const { stableForMs, minChars, readings, startedAtMs, deadlineMs, nowMs } =
    params;
  if (readings.length === 0) {
    if (nowMs >= deadlineMs) {
      // No reading yet and already past the deadline — nothing to return.
      return {
        status: "budget_exhausted",
        lastReading: { timeMs: startedAtMs, length: 0 },
      };
    }
    return { status: "continue" };
  }
  const latest = readings[readings.length - 1];
  if (nowMs >= deadlineMs) {
    return { status: "budget_exhausted", lastReading: latest };
  }
  if (latest.length < minChars) {
    return { status: "continue" };
  }
  // Walk backward to find the most recent reading that differs.
  let lastDifferentIndex = -1;
  for (let i = readings.length - 1; i >= 0; i--) {
    if (readings[i].length !== latest.length) {
      lastDifferentIndex = i;
      break;
    }
  }
  const stableSinceMs =
    lastDifferentIndex === -1 ? startedAtMs : readings[lastDifferentIndex].timeMs;
  if (nowMs - stableSinceMs >= stableForMs) {
    return { status: "settled", reading: latest };
  }
  return { status: "continue" };
}

const POLL_INTERVAL_MS = 400;
// Text must not change for this long to be considered stable.
const STABLE_FOR_MS = 1500;

/**
 * Reads `document.body.innerText.trim().length` from the live page.
 * Returns undefined when the page is mid-navigation or otherwise unavailable.
 */
async function readPageTextLength(page: Page): Promise<number | undefined> {
  try {
    return await page.evaluate(() => {
      return document.body ? document.body.innerText.trim().length : 0;
    });
  } catch {
    // The page may be navigating (e.g. after a challenge reload) or closing.
    return undefined;
  }
}

/**
 * Waits until the page's visible text stops changing (or the budget runs
 * out). Returns the final char count and the time spent settling.
 *
 * No-op (returns immediately) when CRAWLER_CONTENT_SETTLE_SEC <= 0.
 */
export async function waitForContentSettle(
  page: Page,
  jobId: string,
  abortSignal: AbortSignal,
): Promise<{ finalLength: number; waitedMs: number; settled: boolean }> {
  const budgetSec = serverConfig.crawler.contentSettleSec;
  const minChars = serverConfig.crawler.contentSettleMinChars;
  if (budgetSec <= 0) {
    return { finalLength: 0, waitedMs: 0, settled: false };
  }

  const startedAtMs = Date.now();
  const deadlineMs = startedAtMs + budgetSec * 1000;
  const readings: SettleReading[] = [];

  let outcome: SettleOutcome = { status: "continue" };
  while (outcome.status === "continue") {
    // Wait before taking the next reading so we don't immediately re-check.
    await raceWith<unknown>(
      sleep(POLL_INTERVAL_MS, undefined),
      abortRace(abortSignal),
    );
    const length = await readPageTextLength(page);
    if (length === undefined) {
      // Page unavailable; keep polling until the deadline.
      if (Date.now() >= deadlineMs) {
        const last = readings[readings.length - 1] ?? {
          timeMs: startedAtMs,
          length: 0,
        };
        outcome = { status: "budget_exhausted", lastReading: last };
        break;
      }
      continue;
    }
    readings.push({ timeMs: Date.now(), length });
    outcome = evaluateSettle({
      stableForMs: STABLE_FOR_MS,
      minChars,
      readings,
      startedAtMs,
      deadlineMs,
      nowMs: Date.now(),
    });
  }

  const waitedMs = Date.now() - startedAtMs;
  const finalLength =
    outcome.status === "settled"
      ? outcome.reading.length
      : outcome.lastReading.length;
  const settled = outcome.status === "settled";

  setSpanAttributes({
    "crawler.contentSettle.settled": settled,
    "crawler.contentSettle.waitMs": waitedMs,
    "crawler.contentSettle.finalLength": finalLength,
  });

  if (!settled && finalLength < minChars) {
    logger.warn(
      `[Crawler][${jobId}] Content settle budget (${budgetSec}s) exhausted with only ${finalLength} chars of visible text (minimum ${minChars}). The page may be an empty shell.`,
    );
  }

  return { finalLength, waitedMs, settled };
}
