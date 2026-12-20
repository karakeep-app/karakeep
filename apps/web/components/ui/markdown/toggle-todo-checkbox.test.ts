import { describe, expect, it } from "vitest";

import { toggleTodoCheckbox } from "./toggle-todo-checkbox";

describe("toggleTodoCheckbox", () => {
  it("ignores task-like lines inside fenced code blocks", () => {
    const markdown = [
      "How to write a task:",
      "",
      "```",
      "- [ ] example task",
      "```",
      "",
      "- [ ] Milk",
      "- [ ] Bread",
    ].join("\n");

    expect(toggleTodoCheckbox(markdown, 0)).toBe(
      [
        "How to write a task:",
        "",
        "```",
        "- [ ] example task",
        "```",
        "",
        "- [x] Milk",
        "- [ ] Bread",
      ].join("\n"),
    );
  });

  it("counts numbered task list items", () => {
    const markdown = [
      "Before the trip",
      "",
      "1. [ ] Renew passport",
      "2. [ ] Book hotel",
      "",
      "- [ ] Pack charger",
      "- [ ] Water the plants",
    ].join("\n");

    expect(toggleTodoCheckbox(markdown, 0)).toBe(
      [
        "Before the trip",
        "",
        "1. [x] Renew passport",
        "2. [ ] Book hotel",
        "",
        "- [ ] Pack charger",
        "- [ ] Water the plants",
      ].join("\n"),
    );
  });

  it("toggles completed items back to unchecked", () => {
    const markdown = "- [x] Done\n- [ ] Todo";

    expect(toggleTodoCheckbox(markdown, 0)).toBe("- [ ] Done\n- [ ] Todo");
    expect(toggleTodoCheckbox(markdown, 1)).toBe("- [x] Done\n- [x] Todo");
  });

  it("ignores tilde fences and toggles quoted tasks", () => {
    const markdown = "~~~\n- [ ] fake\n~~~\n> - [ ] quoted";

    expect(toggleTodoCheckbox(markdown, 0)).toBe(
      "~~~\n- [ ] fake\n~~~\n> - [x] quoted",
    );
  });
});
