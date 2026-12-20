// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkdownReadonly } from "./markdown-readonly";

afterEach(cleanup);

describe("MarkdownReadonly task checkboxes", () => {
  it("toggles the clicked task and never edits a task-like line in a code block", () => {
    const markdown = [
      "```md",
      "- [ ] not a real task",
      "```",
      "- [ ] first task",
      "- [x] second task",
    ].join("\n");
    const onSave = vi.fn();

    render(<MarkdownReadonly onSave={onSave}>{markdown}</MarkdownReadonly>);

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);

    fireEvent.click(checkboxes[0]);

    expect(onSave).toHaveBeenCalledWith(
      [
        "```md",
        "- [ ] not a real task",
        "```",
        "- [x] first task",
        "- [x] second task",
      ].join("\n"),
    );
  });

  it("maps ordered tasks to their own source line", () => {
    const markdown = ["- [ ] first", "1. [ ] second", "2) [x] third"].join(
      "\n",
    );
    const onSave = vi.fn();

    render(<MarkdownReadonly onSave={onSave}>{markdown}</MarkdownReadonly>);

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);

    fireEvent.click(checkboxes[1]);

    expect(onSave).toHaveBeenCalledWith(
      ["- [ ] first", "1. [x] second", "2) [x] third"].join("\n"),
    );
  });

  it("toggles a nested task without changing its parent", () => {
    const markdown = ["- [ ] parent", "  - [ ] child", "  - [x] sibling"].join(
      "\n",
    );
    const onSave = vi.fn();

    render(<MarkdownReadonly onSave={onSave}>{markdown}</MarkdownReadonly>);

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);

    fireEvent.click(checkboxes[1]);

    expect(onSave).toHaveBeenCalledWith(
      ["- [ ] parent", "  - [x] child", "  - [x] sibling"].join("\n"),
    );
  });
});
