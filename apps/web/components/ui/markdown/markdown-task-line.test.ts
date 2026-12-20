import { describe, expect, it } from "vitest";
import { toggleTaskAtLine } from "./markdown-task-line";

describe("toggleTaskAtLine", () => {
  it("flips unchecked and checked markers on the exact line", () => {
    const markdown = ["- [ ] first", "- [x] second", "- [X] third"].join("\n");

    expect(toggleTaskAtLine(markdown, 1)).toBe(
      ["- [x] first", "- [x] second", "- [X] third"].join("\n"),
    );
    expect(toggleTaskAtLine(markdown, 2)).toBe(
      ["- [ ] first", "- [ ] second", "- [X] third"].join("\n"),
    );
    expect(toggleTaskAtLine(markdown, 3)).toBe(
      ["- [ ] first", "- [x] second", "- [ ] third"].join("\n"),
    );
  });

  it("supports unordered, ordered, indented and quoted task markers", () => {
    const markdown = [
      "* [ ] star",
      "+ [ ] plus",
      "  - [ ] indented",
      "> - [ ] quoted",
      "1. [ ] dot",
      "2) [ ] paren",
    ].join("\n");

    expect(toggleTaskAtLine(markdown, 1)).toContain("* [x] star");
    expect(toggleTaskAtLine(markdown, 2)).toContain("+ [x] plus");
    expect(toggleTaskAtLine(markdown, 3)).toContain("  - [x] indented");
    expect(toggleTaskAtLine(markdown, 4)).toContain("> - [x] quoted");
    expect(toggleTaskAtLine(markdown, 5)).toContain("1. [x] dot");
    expect(toggleTaskAtLine(markdown, 6)).toContain("2) [x] paren");
  });

  it("keeps CRLF line endings intact", () => {
    expect(toggleTaskAtLine("- [ ] first\r\n- [ ] second", 2)).toBe(
      "- [ ] first\r\n- [x] second",
    );
  });

  it("returns the original markdown for invalid or non-task lines", () => {
    const markdown = ["# Heading", "plain text", "- [ ] task"].join("\n");

    expect(toggleTaskAtLine(markdown, 0)).toBe(markdown);
    expect(toggleTaskAtLine(markdown, 1.5)).toBe(markdown);
    expect(toggleTaskAtLine(markdown, 4)).toBe(markdown);
    expect(toggleTaskAtLine(markdown, 1)).toBe(markdown);
    expect(toggleTaskAtLine(markdown, 2)).toBe(markdown);
  });
});
