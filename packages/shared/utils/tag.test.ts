import { describe, expect, it } from "vitest";

import type { TagPlaceholderTag } from "./tag";
import { expandTagPlaceholders } from "./tag";

const tags: TagPlaceholderTag[] = [
  { name: "ai-only", numBookmarksByAttachedType: { ai: 4, human: 0 } },
  { name: "manual", numBookmarksByAttachedType: { ai: 0, human: 2 } },
  { name: "both", numBookmarksByAttachedType: { ai: 1, human: 1 } },
  { name: "unused", numBookmarksByAttachedType: { ai: 0, human: 0 } },
];

describe("expandTagPlaceholders", () => {
  it("lists every tag for $tags", () => {
    expect(expandTagPlaceholders("$tags", tags)).toBe(
      "[ai-only, manual, both, unused]",
    );
  });

  it("only lists the tags the AI attached for $aiTags", () => {
    expect(expandTagPlaceholders("$aiTags", tags)).toBe("[ai-only]");
  });

  it("only lists the tags a human attached for $userTags", () => {
    expect(expandTagPlaceholders("$userTags", tags)).toBe("[manual, both]");
  });

  it("expands every placeholder in a prompt", () => {
    expect(
      expandTagPlaceholders(
        "Existing: $tags\nReuse AI: $aiTags\nMine: $userTags",
        tags,
      ),
    ).toBe(
      "Existing: [ai-only, manual, both, unused]\nReuse AI: [ai-only]\nMine: [manual, both]",
    );
  });
});
