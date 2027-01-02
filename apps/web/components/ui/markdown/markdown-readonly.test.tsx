// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MarkdownReadonly } from "./markdown-readonly";

afterEach(cleanup);

function renderNote(markdown: string) {
  const onSave = vi.fn();
  const { container } = render(
    <MarkdownReadonly onSave={onSave}>{markdown}</MarkdownReadonly>,
  );
  const checkboxes = Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  );
  return { onSave, checkboxes };
}

describe("MarkdownReadonly task checkboxes", () => {
  it("toggles the clicked task and ignores task-like lines in code blocks", () => {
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

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(2);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith(
      markdown.replace("- [ ] Milk", "- [x] Milk"),
    );
  });

  it("counts ordered task list items", () => {
    const markdown = [
      "Before the trip",
      "",
      "1. [ ] Renew passport",
      "2. [ ] Book hotel",
      "",
      "- [ ] Pack charger",
      "- [ ] Water the plants",
    ].join("\n");

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(4);
    fireEvent.click(checkboxes[1]);
    expect(onSave).toHaveBeenCalledWith(
      markdown.replace("2. [ ] Book hotel", "2. [x] Book hotel"),
    );
  });

  it("toggles completed items back to unchecked", () => {
    const markdown = "- [x] Done\n- [ ] Todo";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(2);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith("- [ ] Done\n- [ ] Todo");
  });

  it("ignores tilde fences and toggles quoted tasks", () => {
    const markdown = "~~~\n- [ ] fake\n~~~\n> - [ ] quoted";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith("~~~\n- [ ] fake\n~~~\n> - [x] quoted");
  });

  it("ignores a fence that is indented code", () => {
    const markdown = "    ```\n\n- [ ] Milk";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith("    ```\n\n- [x] Milk");
  });

  it("ends a fenced code block when its blockquote ends", () => {
    const markdown = "> ```\n> code\n\n- [ ] Milk";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith("> ```\n> code\n\n- [x] Milk");
  });

  it("ignores a fence that starts inside a list item", () => {
    const markdown = "- item\n  ```\n  - [ ] fake\n  ```\n- [ ] real";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith(
      "- item\n  ```\n  - [ ] fake\n  ```\n- [x] real",
    );
  });

  it("ignores a numbered line that markdown does not treat as a list item", () => {
    const markdown = "Intro\n2. [ ] example\n\n- [ ] Milk";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith("Intro\n2. [ ] example\n\n- [x] Milk");
  });

  it("ignores four-space indented code lines", () => {
    const markdown = "    - [ ] code example\n- [ ] Real task";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith(
      "    - [ ] code example\n- [x] Real task",
    );
  });

  it("ignores task-like lines inside an HTML block", () => {
    const markdown = "<div>\n- [ ] not a task\n</div>\n\n- [ ] Real task";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith(
      "<div>\n- [ ] not a task\n</div>\n\n- [x] Real task",
    );
  });

  it("ignores lines that only look like task items", () => {
    const markdown = "- [ ]not a task\n- [ ]\n-     [ ] foo\n- [ ] Real task";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith(
      "- [ ]not a task\n- [ ]\n-     [ ] foo\n- [x] Real task",
    );
  });

  it("toggles a checkbox that sits on the line after the list marker", () => {
    const markdown = "-\n  [ ] foo";

    const { onSave, checkboxes } = renderNote(markdown);
    expect(checkboxes.length).toBe(1);
    fireEvent.click(checkboxes[0]);
    expect(onSave).toHaveBeenCalledWith("-\n  [x] foo");
  });
});
