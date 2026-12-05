import { describe, expect, it } from "vitest";

import { openAIExtraBodySchema } from "./config";

describe("OPENAI_EXTRA_BODY config parsing", () => {
  it("returns undefined for unset, empty, and whitespace-only values", () => {
    expect(openAIExtraBodySchema.parse(undefined)).toBeUndefined();
    expect(openAIExtraBodySchema.parse("")).toBeUndefined();
    expect(openAIExtraBodySchema.parse("   \t\n  ")).toBeUndefined();
  });

  it("parses valid nested JSON objects", () => {
    expect(
      openAIExtraBodySchema.parse('{"thinking":{"type":"disabled"},"seed":42}'),
    ).toEqual({
      thinking: { type: "disabled" },
      seed: 42,
    });
  });

  it("rejects malformed JSON", () => {
    const result = openAIExtraBodySchema.safeParse("{bad json");
    expect(result.success).toBe(false);
  });

  it.each(["null", "[]", "[1,2]", '"string"', "123", "true"])(
    "rejects non-object JSON value %s",
    (input) => {
      const result = openAIExtraBodySchema.safeParse(input);
      expect(result.success).toBe(false);
    },
  );

  it.each([
    '{"__proto__":{"polluted":true}}',
    '{"nested":{"constructor":{"x":1}}}',
    '{"items":[{"prototype":{}}]}',
  ])("rejects dangerous prototype key in %s", (input) => {
    const result = openAIExtraBodySchema.safeParse(input);
    expect(result.success).toBe(false);
  });

  it.each([
    "model",
    "messages",
    "max_tokens",
    "max_completion_tokens",
    "response_format",
    "service_tier",
    "reasoning_effort",
    "stream",
  ])("rejects reserved request key %s", (reservedKey) => {
    const result = openAIExtraBodySchema.safeParse(
      JSON.stringify({ [reservedKey]: "override" }),
    );
    expect(result.success).toBe(false);
  });
});
