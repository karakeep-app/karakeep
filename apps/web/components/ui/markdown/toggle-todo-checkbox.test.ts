import { describe, expect, it } from "vitest";

import { toggleTodoCheckbox } from "./toggle-todo-checkbox";

describe("toggleTodoCheckbox", () => {
  it("toggles the checkbox of the list item at the given offset", () => {
    const markdown = "- [ ] Milk\n- [ ] Bread";

    expect(toggleTodoCheckbox(markdown, 0)).toBe("- [x] Milk\n- [ ] Bread");
    expect(toggleTodoCheckbox(markdown, markdown.indexOf("- [ ] Bread"))).toBe(
      "- [ ] Milk\n- [x] Bread",
    );
  });

  it("toggles completed items back to unchecked", () => {
    expect(toggleTodoCheckbox("- [x] Done", 0)).toBe("- [ ] Done");
    expect(toggleTodoCheckbox("- [X] Done", 0)).toBe("- [ ] Done");
  });

  it("finds the checkbox on the line after the list marker", () => {
    expect(toggleTodoCheckbox("-\n  [ ] foo", 0)).toBe("-\n  [x] foo");
  });

  it("leaves the markdown unchanged when the list item has no checkbox", () => {
    expect(toggleTodoCheckbox("plain text", 0)).toBe("plain text");
  });
});
