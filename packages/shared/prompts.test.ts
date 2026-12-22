import { describe, expect, it } from "vitest";

import { expandTagPlaceholders, hasTagPlaceholder } from "./prompts";

describe("tag prompt placeholders", () => {
  it("detects $tags, $aiTags, and $userTags placeholders", () => {
    expect(hasTagPlaceholder(["no placeholders"])).toBe(false);
    expect(hasTagPlaceholder(["use $tags"])).toBe(true);
    expect(hasTagPlaceholder(["use $aiTags"])).toBe(true);
    expect(hasTagPlaceholder(["use $userTags"])).toBe(true);
  });

  it("expands placeholders according to human/ai attachment counts", () => {
    const tags = [
      { name: "ai-only", numBookmarksByAttachedType: { ai: 3, human: 0 } },
      { name: "human-tag", numBookmarksByAttachedType: { human: 2 } },
      { name: "both", numBookmarksByAttachedType: { ai: 1, human: 1 } },
    ];

    expect(
      expandTagPlaceholders(
        ["all=$tags ai=$aiTags user=$userTags", "plain"],
        tags,
      ),
    ).toEqual([
      "all=[ai-only, human-tag, both] ai=[ai-only] user=[human-tag, both]",
      "plain",
    ]);
  });
});
