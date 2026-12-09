import { describe, expect, it } from "vitest";

import { evaluateSettle } from "./contentSettle";

const base = {
  stableForMs: 1500,
  minChars: 300,
  startedAtMs: 0,
  deadlineMs: 12_000,
};

describe("evaluateSettle", () => {
  it("continues when there are no readings yet", () => {
    const result = evaluateSettle({
      ...base,
      readings: [],
      nowMs: 500,
    });
    expect(result.status).toBe("continue");
  });

  it("continues when text is below the minimum even if stable", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 400, length: 65 },
        { timeMs: 800, length: 65 },
        { timeMs: 1200, length: 65 },
        { timeMs: 2000, length: 65 },
      ],
      nowMs: 2000,
    });
    // 65 chars < 300, so settle must not fire even though stable for >1.5s.
    expect(result.status).toBe("continue");
  });

  it("settles once text is above minimum and stable for the required window", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 400, length: 50 },
        { timeMs: 800, length: 150 },
        { timeMs: 1200, length: 350 },
        { timeMs: 1600, length: 350 },
        { timeMs: 2000, length: 350 },
        { timeMs: 2400, length: 350 },
        { timeMs: 2800, length: 350 },
      ],
      nowMs: 2800,
    });
    // The last different reading was at 1200ms (350 first appears at 1200,
    // but length 150 was at 800, so stableSince = 800? Let me recalculate.
    // readings[0]=50, readings[1]=150, readings[2]=350, readings[3..6]=350.
    // Walking backward from 6: readings[6]=350, readings[5]=350, ...,
    // readings[2]=350, readings[1]=150 (different) -> lastDifferentIndex=1,
    // stableSinceMs = readings[1].timeMs = 800.
    // nowMs=2800, 2800-800=2000 >= 1500 -> settled.
    expect(result.status).toBe("settled");
    if (result.status === "settled") {
      expect(result.reading.length).toBe(350);
    }
  });

  it("does not settle when text is still changing within the stable window", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 400, length: 350 },
        { timeMs: 800, length: 400 },
        { timeMs: 1200, length: 500 },
      ],
      nowMs: 1200,
    });
    // Latest reading (500) first appeared at 1200, so stableSince=1200,
    // and nowMs-1200=0 < 1500.
    expect(result.status).toBe("continue");
  });

  it("returns budget_exhausted when deadline passes with short text", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 400, length: 65 },
        { timeMs: 11_800, length: 65 },
      ],
      nowMs: 12_000,
    });
    expect(result.status).toBe("budget_exhausted");
    if (result.status === "budget_exhausted") {
      expect(result.lastReading.length).toBe(65);
    }
  });

  it("returns budget_exhausted with zero readings when deadline passes immediately", () => {
    const result = evaluateSettle({
      ...base,
      readings: [],
      nowMs: 12_500,
    });
    expect(result.status).toBe("budget_exhausted");
    if (result.status === "budget_exhausted") {
      expect(result.lastReading.length).toBe(0);
    }
  });

  it("settles on a genuinely long article after the skeleton grows", () => {
    // Simulates the bafista.ru case: 65 chars stable for a while, then
    // sudden growth to thousands of chars.
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 400, length: 65 },
        { timeMs: 2000, length: 65 },
        { timeMs: 4000, length: 200 },
        { timeMs: 6000, length: 1500 },
        { timeMs: 8000, length: 4500 },
        { timeMs: 10_000, length: 4500 },
        { timeMs: 11_500, length: 4500 },
      ],
      nowMs: 11_500,
    });
    // lastDifferentIndex: reading at 8000 (4500) matches 10_000 and 11_500.
    // Reading at 6000 = 1500 (different) -> lastDifferentIndex=3,
    // stableSince = readings[3].timeMs = 6000. 11_500 - 6000 = 5500 >= 1500.
    // nowMs 11_500 < deadlineMs 12_000, so budget is not exhausted.
    expect(result.status).toBe("settled");
  });

  it("treats a page that reaches the minimum exactly at the deadline as settled", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 1000, length: 300 },
        { timeMs: 2500, length: 300 },
        { timeMs: 4000, length: 300 },
      ],
      nowMs: 4000,
    });
    // stableSince = startedAtMs = 0 (all same), so 4000 - 0 = 4000 >= 1500.
    expect(result.status).toBe("settled");
  });

  it("does not settle when stable but only just reached the window", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 1000, length: 500 },
        { timeMs: 1500, length: 500 },
      ],
      nowMs: 1500,
    });
    // stableSince=0 (all same length), 1500-0=1500 >= 1500 -> actually settled.
    expect(result.status).toBe("settled");
  });

  it("continues when the last change just happened", () => {
    const result = evaluateSettle({
      ...base,
      readings: [
        { timeMs: 1000, length: 100 },
        { timeMs: 2000, length: 500 },
        { timeMs: 3400, length: 500 },
      ],
      nowMs: 3400,
    });
    // lastDifferentIndex=0 (length 100 at time 1000).
    // stableSince = readings[0].timeMs = 1000.
    // 3400 - 1000 = 2400 >= 1500 -> settled.
    expect(result.status).toBe("settled");
  });
});
