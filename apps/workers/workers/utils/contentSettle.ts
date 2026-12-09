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

import { abortRace, raceWith, timeoutRace } from "../../utils";

// Text must not change for this long before a page with "enough" content is
// considered settled.
const STABLE_FOR_MS = 1_500;
// A short page (below MIN_CONTENT_CHARS) that has not changed at all since
// the first reading is considered settled after this longer window. This
// keeps legitimately short pages (error pages, media-only, repo fixtures)
// from paying the full budget on every crawl.
const LONG_STABLE_FOR_MS = 3_000;
// Minimum innerText length for the "content-rich" settle path. Pages below
// this must rely on the long-stable shortcut instead.
const MIN_CONTENT_CHARS = 300;
const POLL_INTERVAL_MS = 400;

export interface SettleState {
  /** Length of the most recent reading. */
  lastLength: number;
  /** When the current lastLength first appeared. */
  stableSinceMs: number;
  /** When the very first reading was taken. */
  firstReadingMs: number;
  /** True if any reading ever differed from the first. */
  everChanged: boolean;
  /** Number of readings taken so far. */
  readingsCount: number;
}

export type SettleOutcome =
  | { status: "settled" }
  | { status: "budget_exhausted" }
  | { status: "continue" };

export interface SettleParams {
  stableForMs: number;
  minChars: number;
  longStableForMs: number;
}

/**
 * Pure decision function. Given the current state and the time window,
 * returns whether the page has settled, the budget ran out, or polling
 * should continue.
 *
 * A page settles when either:
 *   - its text is at least minChars long AND has been unchanged for
 *     stableForMs, or
 *   - its text has never changed since the first reading, at least two
 *     readings have been taken, and longStableForMs has elapsed.
 *
 * The stable window always starts at the first reading that carried the
 * current length; it never falls back to the crawl's startedAtMs, so a
 * mid-crawl navigation gap resets the clock instead of backdating
 * stability.
 */
export function evaluateSettle(
  state: SettleState,
  nowMs: number,
  deadlineMs: number,
  params: SettleParams,
): SettleOutcome {
  const { stableForMs, minChars, longStableForMs } = params;
  if (nowMs >= deadlineMs) {
    return { status: "budget_exhausted" };
  }
  if (
    state.lastLength >= minChars &&
    nowMs - state.stableSinceMs >= stableForMs
  ) {
    return { status: "settled" };
  }
  // Short but truly unchanging page: no point waiting longer.
  if (
    !state.everChanged &&
    state.readingsCount >= 2 &&
    nowMs - state.firstReadingMs >= longStableForMs
  ) {
    return { status: "settled" };
  }
  return { status: "continue" };
}

/** Initialise state from the very first reading. */
export function initialState(
  firstReadingMs: number,
  firstLength: number,
): SettleState {
  return {
    lastLength: firstLength,
    stableSinceMs: firstReadingMs,
    firstReadingMs,
    everChanged: false,
    readingsCount: 1,
  };
}

/** Apply a new reading to the state; returns a new state object. */
export function applyReading(
  state: SettleState,
  readingMs: number,
  length: number,
): SettleState {
  if (length === state.lastLength) {
    return { ...state, readingsCount: state.readingsCount + 1 };
  }
  return {
    lastLength: length,
    stableSinceMs: readingMs,
    firstReadingMs: state.firstReadingMs,
    everChanged: true,
    readingsCount: state.readingsCount + 1,
  };
}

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
 * Takes a text-length reading, raced against the remaining settle budget
 * and the job's abort signal.
 *
 * - Returns the length on success.
 * - Returns `undefined` when the settle budget expired during the read
 *   (timeout wins the race).
 * - Throws when the job is aborted (abort wins the race) so the caller
 *   propagates the abort promptly.
 */
async function boundedRead(
  page: Page,
  deadlineMs: number,
  abortSignal: AbortSignal,
): Promise<number | undefined> {
  const remainingMs = Math.max(0, deadlineMs - Date.now());
  if (remainingMs <= 0) {
    return undefined;
  }
  return await raceWith<number | undefined>(
    readPageTextLength(page),
    timeoutRace<number | undefined>(remainingMs, () => undefined),
    abortRace(abortSignal),
  );
}

/**
 * Waits until the page's visible text stops changing (or the budget runs
 * out). No-op (returns immediately) when the settle budget is <= 0, when
 * the page returned a non-2xx status, or when the remaining job time
 * leaves no room for a settle pass.
 *
 * The DOM read and the inter-reading sleep are both raced against the
 * settle deadline and the job's abort signal so a slow page.evaluate or a
 * mid-settle abort cannot push the crawl past its overall budget. Abort
 * propagates to the caller immediately.
 */
export async function waitForContentSettle(
  page: Page,
  jobId: string,
  abortSignal: AbortSignal,
  options: {
    statusCode: number;
    /** Hard cap on how long settle may wait, regardless of config. */
    maxBudgetMs?: number;
  },
): Promise<void> {
  const budgetSec = serverConfig.crawler.contentSettleSec;
  if (budgetSec <= 0) {
    return;
  }
  // Don't bother settling error pages — they're short by definition.
  if (options.statusCode < 200 || options.statusCode >= 300) {
    return;
  }

  const startedAtMs = Date.now();
  const configuredBudgetMs = budgetSec * 1000;
  const hardBudgetMs =
    options.maxBudgetMs !== undefined
      ? Math.max(0, Math.min(configuredBudgetMs, options.maxBudgetMs))
      : configuredBudgetMs;
  if (hardBudgetMs <= 0) {
    return;
  }
  const deadlineMs = startedAtMs + hardBudgetMs;

  // First reading is taken immediately — no leading sleep.
  let length = await boundedRead(page, deadlineMs, abortSignal);
  if (length === undefined) {
    setSpanAttributes({
      "crawler.contentSettle.settled": false,
      "crawler.contentSettle.waitMs": Date.now() - startedAtMs,
      "crawler.contentSettle.finalLength": 0,
    });
    return;
  }

  let state = initialState(startedAtMs, length);
  let settled = false;
  let finalLength = length;

  while (true) {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) break;

    const sleepMs = Math.min(POLL_INTERVAL_MS, remaining);
    // Abort during the sleep propagates to the caller.
    await raceWith<unknown>(sleep(sleepMs, undefined), abortRace(abortSignal));

    length = await boundedRead(page, deadlineMs, abortSignal);
    if (length === undefined) {
      // Read timed out or page unavailable; loop will re-check the deadline.
      continue;
    }

    state = applyReading(state, Date.now(), length);
    finalLength = state.lastLength;
    const outcome = evaluateSettle(state, Date.now(), deadlineMs, {
      stableForMs: STABLE_FOR_MS,
      minChars: MIN_CONTENT_CHARS,
      longStableForMs: LONG_STABLE_FOR_MS,
    });
    if (outcome.status === "settled") {
      settled = true;
      break;
    }
    if (outcome.status === "budget_exhausted") {
      break;
    }
  }

  const waitedMs = Date.now() - startedAtMs;
  setSpanAttributes({
    "crawler.contentSettle.settled": settled,
    "crawler.contentSettle.waitMs": waitedMs,
    "crawler.contentSettle.finalLength": finalLength,
  });

  if (!settled && finalLength < MIN_CONTENT_CHARS) {
    let pageUrl: string;
    try {
      pageUrl = page.url();
    } catch {
      pageUrl = "<unknown>";
    }
    logger.warn(
      `[Crawler][${jobId}] Content settle budget (${budgetSec}s) exhausted with only ${finalLength} chars of visible text on ${pageUrl} (minimum ${MIN_CONTENT_CHARS}). The page may be an empty shell.`,
    );
  }
}
