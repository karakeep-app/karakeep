import { describe, expect, it } from "vitest";

import {
  continueList,
  insertLink,
  toggleBold,
  toggleInline,
  toggleItalic,
  toggleLineFormat,
} from "./markdownEditing";

describe("toggleInline", () => {
  it("wraps the selection", () => {
    expect(toggleInline("hello world", { start: 6, end: 11 }, "**")).toEqual({
      text: "hello **world**",
      selection: { start: 8, end: 13 },
    });
  });

  it("inserts markers around an empty selection", () => {
    expect(toggleInline("ab", { start: 1, end: 1 }, "_")).toEqual({
      text: "a__b",
      selection: { start: 2, end: 2 },
    });
  });

  it("unwraps when the markers surround the selection", () => {
    expect(toggleInline("a **b** c", { start: 4, end: 5 }, "**")).toEqual({
      text: "a b c",
      selection: { start: 2, end: 3 },
    });
  });

  it("unwraps when the selection includes the markers", () => {
    expect(toggleInline("a **b** c", { start: 2, end: 7 }, "**")).toEqual({
      text: "a b c",
      selection: { start: 2, end: 3 },
    });
  });
});

describe("toggleBold", () => {
  const bold = (text: string, start: number, end: number) =>
    toggleBold(text, { start, end }).text;

  it("uses stars", () => {
    expect(bold("a word", 2, 6)).toBe("a **word**");
    expect(bold("a **word**", 4, 8)).toBe("a word");
    expect(bold("_word_", 1, 5)).toBe("_**word**_");
  });

  it("removes underscores", () => {
    expect(bold("__word__", 2, 6)).toBe("word");
    expect(bold("__word__", 0, 8)).toBe("word");
    expect(bold("___word___", 3, 7)).toBe("_word_");
  });

  it("keeps literal underscores inside a word", () => {
    expect(bold("a__b__c", 3, 4)).toBe("a__**b**__c");
  });
});

describe("toggleItalic", () => {
  const italic = (text: string, start: number, end: number) =>
    toggleItalic(text, { start, end }).text;

  it("uses underscores around whole words", () => {
    expect(italic("a word", 2, 6)).toBe("a _word_");
    expect(italic("a _word_", 3, 7)).toBe("a word");
  });

  it("uses stars inside a word", () => {
    expect(italic("foobar", 0, 3)).toBe("*foo*bar");
    expect(italic("*foo*bar", 1, 4)).toBe("foobar");
  });

  it("removes stars without touching bold", () => {
    expect(italic("*word*", 1, 5)).toBe("word");
    expect(italic("**word**", 2, 6)).toBe("**_word_**");
    expect(italic("***word***", 3, 7)).toBe("**word**");
  });

  it("removes markers that are part of the selection", () => {
    expect(italic("*word*", 0, 6)).toBe("word");
    expect(italic("_word_", 0, 6)).toBe("word");
    expect(italic("**word**", 0, 8)).toBe("_**word**_");
  });

  it("keeps literal underscores inside a word", () => {
    expect(italic("snake_case_name", 6, 10)).toBe("snake_*case*_name");
    expect(italic("snake_case_name", 5, 11)).toBe("snake*_case_*name");
  });

  it("keeps bold written with underscores", () => {
    expect(italic("__word__", 2, 6)).toBe("__*word*__");
    expect(italic("__word__", 0, 8)).toBe("*__word__*");
    expect(italic("___word___", 3, 7)).toBe("__word__");
  });
});

describe("toggleLineFormat", () => {
  it("adds a bullet to the current line and keeps the cursor in place", () => {
    expect(
      toggleLineFormat("one\ntwo", { start: 6, end: 6 }, "bullet"),
    ).toEqual({
      text: "one\n- two",
      selection: { start: 8, end: 8 },
    });
  });

  it("removes the format when every line already has it", () => {
    expect(
      toggleLineFormat("- one\n- two", { start: 2, end: 9 }, "bullet"),
    ).toEqual({
      text: "one\ntwo",
      selection: { start: 0, end: 5 },
    });
  });

  it("numbers each selected line", () => {
    expect(
      toggleLineFormat("a\nb\nc", { start: 0, end: 5 }, "numbered").text,
    ).toBe("1. a\n2. b\n3. c");
  });

  it("replaces another block prefix", () => {
    expect(
      toggleLineFormat("- [ ] todo", { start: 10, end: 10 }, "heading"),
    ).toEqual({
      text: "## todo",
      selection: { start: 7, end: 7 },
    });
  });

  it("keeps indentation", () => {
    expect(
      toggleLineFormat("  - nested", { start: 10, end: 10 }, "task").text,
    ).toBe("  - [ ] nested");
  });

  it("formats an empty first line", () => {
    expect(toggleLineFormat("\nhello", { start: 0, end: 0 }, "bullet")).toEqual(
      {
        text: "- \nhello",
        selection: { start: 2, end: 2 },
      },
    );
  });

  it("leaves out a line the selection only reaches the start of", () => {
    expect(
      toggleLineFormat("one\ntwo", { start: 0, end: 4 }, "bullet"),
    ).toEqual({
      text: "- one\ntwo",
      selection: { start: 2, end: 6 },
    });
  });

  it("keeps quotes around the other formats", () => {
    const toggle = (text: string, format: "bullet" | "heading" | "quote") =>
      toggleLineFormat(text, { start: text.length, end: text.length }, format)
        .text;
    expect(toggle("> - item", "bullet")).toBe("> item");
    expect(toggle("> - item", "heading")).toBe("> ## item");
    expect(toggle("- item", "quote")).toBe("> - item");
    expect(toggle("> - item", "quote")).toBe("- item");
  });
});

describe("insertLink", () => {
  it("uses the selection as the label and puts the cursor in the URL", () => {
    expect(insertLink("see docs", { start: 4, end: 8 })).toEqual({
      text: "see [docs]()",
      selection: { start: 11, end: 11 },
    });
  });

  it("puts the cursor in the label when nothing is selected", () => {
    expect(insertLink("", { start: 0, end: 0 })).toEqual({
      text: "[]()",
      selection: { start: 1, end: 1 },
    });
  });
});

describe("continueList", () => {
  const end = (pos: number) => ({ start: pos, end: pos });

  it("continues a bullet list", () => {
    expect(continueList("- one", "- one\n", end(5))).toEqual({
      text: "- one\n- ",
      selection: { start: 8, end: 8 },
    });
  });

  it("increments numbered lists", () => {
    expect(continueList("9) nine", "9) nine\n", end(7))?.text).toBe(
      "9) nine\n10) ",
    );
  });

  it("continues tasks unchecked, inside quotes, with indentation", () => {
    expect(continueList("> - [x] done", "> - [x] done\n", end(12))?.text).toBe(
      "> - [x] done\n> - [ ] ",
    );
    expect(continueList("  * a", "  * a\n", end(5))?.text).toBe("  * a\n  * ");
  });

  it("continues from the middle of the document", () => {
    expect(continueList("- a\nafter", "- a\n\nafter", end(3))).toEqual({
      text: "- a\n- \nafter",
      selection: { start: 6, end: 6 },
    });
  });

  it("ends the list on an empty item", () => {
    expect(continueList("- a\n- ", "- a\n- \n", end(6))).toEqual({
      text: "- a\n",
      selection: { start: 4, end: 4 },
    });
  });

  it("keeps the item when Enter is pressed right after its marker", () => {
    expect(continueList("- one", "- \none", end(2))).toEqual({
      text: "- \n- one",
      selection: { start: 5, end: 5 },
    });
  });

  it("leaves code blocks alone", () => {
    expect(
      continueList("```\n- old\n```", "```\n- old\n\n```", end(9)),
    ).toBeNull();
    expect(continueList("```\n- ", "```\n- \n", end(6))).toBeNull();
    expect(
      continueList("```\na\n```\n- b", "```\na\n```\n- b\n", end(13))?.text,
    ).toBe("```\na\n```\n- b\n- ");
  });

  it("ignores edits that aren't a newline after a list item", () => {
    expect(continueList("plain", "plain\n", end(5))).toBeNull();
    expect(continueList("- a", "- ab", end(3))).toBeNull();
    expect(continueList("- a", "", end(3))).toBeNull();
    // Enter at the start of the line after a list item.
    expect(continueList("- a\nb", "- a\n\nb", end(4))).toBeNull();
    // Replacing a selection with a newline.
    expect(continueList("- ab", "- a\n", { start: 3, end: 4 })).toBeNull();
  });
});
