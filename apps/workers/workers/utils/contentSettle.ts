// After networkidle, SPA pages may still show only a loading skeleton.
// waitForContentSettle polls a signature of document.body.innerText and waits
// until the visible text has stopped changing AND meets a minimum length, or
// until a budget expires. The decision logic is a pure function
// (evaluateSettle) so it can be unit-tested without a browser.
import type { Page } from "patchright";

import { setSpanAttributes } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { abortRace, raceWith, timeoutRace } from "../../utils";
import { redactUrlForLogging } from "./crawlerUtils";

// Text must not change for this long before a page with "enough" content is
// considered settled.
const STABLE_FOR_MS = 1_500;
// Minimum innerText length for settle to succeed. Pages below this length
// never settle early — they poll until the budget runs out. This matches
// the issue specification ("stable + minimum 300, bounded budget") and
// avoids the class of bugs where a skeleton with few characters declares
// itself settled the moment it stops mutating.
const MIN_CONTENT_CHARS = 300;
const POLL_INTERVAL_MS = 400;

export interface SettleState {
  /** Length of the most recent successful reading, or undefined if no successful read since the last failure. */
  lastLength: number | undefined;
  /** Content hash of the most recent successful reading (see TextReading.hash). */
  lastHash: number | undefined;
  /** When the current lastLength/lastHash pair first appeared (undefined if no read yet). */
  stableSinceMs: number | undefined;
  /**
   * The most recent length ever observed, kept across read failures so that
   * reporting doesn't claim "0 chars" after the content was actually seen.
   */
  lastKnownLength: number | undefined;
}

/**
 * A fingerprint of the visible text. Computing a hash inside the page keeps
 * each poll cheap: only two numbers cross the page boundary instead of the
 * whole text, yet a same-length content swap (skeleton -> real text) is still
 * visible as a changed signature.
 */
export interface TextReading {
  length: number;
  hash: number;
}

export type SettleOutcome =
  | { status: "settled" }
  | { status: "budget_exhausted" }
  | { status: "continue" };

export interface SettleParams {
  stableForMs: number;
  minChars: number;
}

/** Initial state before any reading has happened. */
export const EMPTY_STATE: SettleState = {
  lastLength: undefined,
  lastHash: undefined,
  stableSinceMs: undefined,
  lastKnownLength: undefined,
};

/**
 * Pure decision function. Given the current state and the time window,
 * returns whether the page has settled, the budget ran out, or polling
 * should continue.
 *
 * A page settles iff:
 *   - it has a successful reading with length >= minChars, AND
 *   - that reading's length AND signature have been unchanged for
 *     stableForMs wall-clock ms (measured from when the current
 *     length/signature pair first appeared, not from the crawl start).
 *
 * Any transient read failure resets stability: the next successful read
 * starts the clock fresh, so a navigation gap never lets stale readings
 * count toward the 1.5s requirement.
 */
export function evaluateSettle(
  state: SettleState,
  nowMs: number,
  deadlineMs: number,
  params: SettleParams,
): SettleOutcome {
  const { stableForMs, minChars } = params;
  if (nowMs >= deadlineMs) {
    return { status: "budget_exhausted" };
  }
  if (
    state.lastLength !== undefined &&
    state.lastLength >= minChars &&
    state.stableSinceMs !== undefined &&
    nowMs - state.stableSinceMs >= stableForMs
  ) {
    return { status: "settled" };
  }
  return { status: "continue" };
}

/**
 * Apply a successful reading. The stability window restarts when either the
 * length or the content signature changes: a skeleton being replaced by real
 * text of the same length is still a change, not a stable page.
 */
export function applyReading(
  state: SettleState,
  readingMs: number,
  reading: TextReading,
): SettleState {
  if (state.lastLength === reading.length && state.lastHash === reading.hash) {
    return state;
  }
  return {
    lastLength: reading.length,
    lastHash: reading.hash,
    stableSinceMs: readingMs,
    lastKnownLength: reading.length,
  };
}

/**
 * Apply a transient read failure: reset the stability window so the next
 * success starts the clock fresh, but keep the last observed length for
 * reporting (a page that showed content before navigating or hitting the
 * budget must not be reported as an empty 0-char shell).
 */
export function applyFailure(state: SettleState): SettleState {
  return {
    lastLength: undefined,
    lastHash: undefined,
    stableSinceMs: undefined,
    lastKnownLength: state.lastKnownLength,
  };
}

/**
 * The settle budget allowed by the remaining job time. Reserves
 * `captureReserveMs` for the capture phase (screenshot/PDF/HTML) so a slow
 * settle can't starve it; the result is clamped to zero (no-op settle) rather
 * than negative. Returns undefined when the job has no absolute deadline
 * (e.g. an old caller that only relies on the abort signal).
 */
export function settleBudgetFromJobDeadline(
  jobDeadlineMs: number | undefined,
  nowMs: number,
  captureReserveMs: number,
): number | undefined {
  if (jobDeadlineMs === undefined) {
    return undefined;
  }
  return Math.max(0, jobDeadlineMs - nowMs - captureReserveMs);
}

async function readPageSignature(page: Page): Promise<TextReading | undefined> {
  try {
    return await page.evaluate(() => {
      const text = document.body ? document.body.innerText.trim() : "";
      // FNV-1a 32-bit over the visible text. Computed in the page so each
      // poll transfers two numbers, not the text itself.
      let hash = 0x811c9dc5;
      for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
      }
      return { length: text.length, hash: hash >>> 0 };
    });
  } catch {
    // The page may be navigating (e.g. after a challenge reload) or closing.
    return undefined;
  }
}

/**
 * Takes a text-signature reading, raced against the remaining settle budget
 * and the job's abort signal.
 *
 * - Returns the signature on success.
 * - Returns `undefined` when the settle budget expired during the read.
 * - Throws when the job is aborted so the caller propagates the abort.
 */
async function boundedRead(
  page: Page,
  deadlineMs: number,
  abortSignal: AbortSignal,
): Promise<TextReading | undefined> {
  const remainingMs = Math.max(0, deadlineMs - Date.now());
  if (remainingMs <= 0) {
    return undefined;
  }
  return await raceWith<TextReading | undefined>(
    readPageSignature(page),
    timeoutRace<TextReading | undefined>(remainingMs, () => undefined),
    abortRace(abortSignal),
  );
}

/**
 * Waits until the page's visible text stops changing (or the budget runs
 * out). No-op when the settle budget is <= 0, when the page returned a
 * non-2xx status, or when the remaining job time leaves no room for a
 * settle pass.
 *
 * The DOM read and the inter-reading sleep are both raced against the
 * settle deadline and the job's abort signal so a slow page.evaluate or a
 * mid-settle abort cannot push the crawl past its overall budget. Abort
 * propagates to the caller immediately.
 *
 * Transient read failures do not short-circuit to capture — the loop
 * retries until the settle budget expires. Each failure also resets the
 * stability window so a navigation gap cannot be confused with a stable
 * skeleton.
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

  let state: SettleState = EMPTY_STATE;
  let settled = false;

  while (true) {
    if (Date.now() >= deadlineMs) break;

    const reading = await boundedRead(page, deadlineMs, abortSignal);
    if (reading === undefined) {
      // Transient failure (read timed out or page unavailable): reset
      // stability so the next success starts the clock fresh.
      state = applyFailure(state);
    } else {
      state = applyReading(state, Date.now(), reading);
      const outcome = evaluateSettle(state, Date.now(), deadlineMs, {
        stableForMs: STABLE_FOR_MS,
        minChars: MIN_CONTENT_CHARS,
      });
      if (outcome.status === "settled") {
        settled = true;
        break;
      }
      if (outcome.status === "budget_exhausted") break;
    }

    // Sleep before the next poll (after both success and failure) so we
    // don't busy-loop on a page that keeps failing or a skeleton that
    // never reaches minChars.
    const sleepMs = Math.min(POLL_INTERVAL_MS, deadlineMs - Date.now());
    if (sleepMs <= 0) break;
    await raceWith(
      new Promise<void>((resolve) => setTimeout(resolve, sleepMs)),
      abortRace(abortSignal),
    );
  }

  const waitedMs = Date.now() - startedAtMs;
  const finalLength = state.lastKnownLength ?? 0;
  setSpanAttributes({
    "crawler.contentSettle.settled": settled,
    "crawler.contentSettle.waitMs": waitedMs,
    "crawler.contentSettle.finalLength": finalLength,
  });

  if (!settled && finalLength < MIN_CONTENT_CHARS) {
    let pageUrl: string;
    try {
      // page.url() can carry redirect parameters (tokens, credentials) that
      // must not end up in the logs.
      pageUrl = redactUrlForLogging(page.url());
    } catch {
      pageUrl = "<unknown>";
    }
    const effectiveBudgetSec = Math.round(hardBudgetMs / 1000);
    logger.warn(
      `[Crawler][${jobId}] Content settle budget (${effectiveBudgetSec}s) exhausted with only ${finalLength} chars of visible text on ${pageUrl} (minimum ${MIN_CONTENT_CHARS}). The page may be an empty shell.`,
    );
  }
}
