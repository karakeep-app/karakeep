import { describe, expect, it } from "vitest";

import {
  continueList,
  insertLink,
  toggleCode,
  toggleLineFormat,
  toggleStyle,
} from "./markdownEditing";

describe("toggleStyle", () => {
  it("wraps the selection", () => {
    expect(toggleStyle("hello world", { start: 6, end: 11 }, "bold")).toEqual({
      text: "hello **world**",
      selection: { start: 8, end: 13 },
    });
  });

  it("inserts markers around an empty selection", () => {
    expect(toggleStyle("ab", { start: 1, end: 1 }, "italic")).toEqual({
      text: "a**b",
      selection: { start: 2, end: 2 },
    });
  });

  it("unwraps when the markers surround the selection", () => {
    expect(toggleStyle("a **b** c", { start: 4, end: 5 }, "bold")).toEqual({
      text: "a b c",
      selection: { start: 2, end: 3 },
    });
  });

  it("unwraps when the selection includes the markers", () => {
    expect(toggleStyle("a **b** c", { start: 2, end: 7 }, "bold")).toEqual({
      text: "a b c",
      selection: { start: 2, end: 3 },
    });
  });
});

describe("toggleStyle bold", () => {
  const bold = (text: string, start: number, end: number) =>
    toggleStyle(text, { start, end }, "bold").text;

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

  it("removes markers that have others inside them", () => {
    expect(bold("**_word_**", 3, 7)).toBe("_word_");
    expect(bold("_**word**_", 0, 10)).toBe("_word_");
    expect(bold("~~**_word_**~~", 5, 9)).toBe("~~_word_~~");
  });

  it("merges styled parts of the selection", () => {
    expect(bold("**one** and **two**", 0, 19)).toBe("**one and two**");
    expect(bold("**one** and two", 0, 15)).toBe("**one and two**");
  });

  it("removes the style from a part of the styled text", () => {
    expect(bold("**one two**", 6, 9)).toBe("**one** two");
    expect(bold("**one two**", 2, 5)).toBe("one **two**");
    expect(toggleStyle("**a b c**", { start: 4, end: 5 }, "bold")).toEqual({
      text: "**a** b **c**",
      selection: { start: 6, end: 7 },
    });
  });

  it("removes the whole style when the selection can't be split off", () => {
    expect(bold("**_one two_**", 7, 10)).toBe("_one two_");
    expect(bold("**word**", 4, 4)).toBe("word");
  });

  it("extends the style when only a part of the selection has it", () => {
    expect(bold("**one two** three", 6, 17)).toBe("**one two three**");
    expect(bold("**one** two **three**", 2, 17)).toBe("**one two three**");
    expect(bold("**one** **two**", 2, 13)).toBe("**one two**");
  });

  it("undoes itself when the markers can't be rendered", () => {
    expect(bold("**one\ntwo**", 2, 9)).toBe("one\ntwo");
    expect(bold("a ****", 4, 4)).toBe("a ");
  });

  it("leaves spaces at the edges of the selection out", () => {
    expect(toggleStyle("a word b", { start: 1, end: 7 }, "bold")).toEqual({
      text: "a **word** b",
      selection: { start: 4, end: 8 },
    });
    expect(bold("**word** ", 0, 9)).toBe("word ");
    expect(bold("word\n", 0, 5)).toBe("**word**\n");
  });

  it("moves a space typed before the closing marker out with the cursor", () => {
    expect(toggleStyle("**word **", { start: 7, end: 7 }, "bold")).toEqual({
      text: "**word** ",
      selection: { start: 9, end: 9 },
    });
  });

  it("moves the cursor out of the styled text and back in", () => {
    const outside = {
      text: "**word**",
      selection: { start: 8, end: 8 },
    };
    const inside = { text: "**word**", selection: { start: 6, end: 6 } };
    expect(toggleStyle(inside.text, inside.selection, "bold")).toEqual(outside);
    expect(toggleStyle(outside.text, outside.selection, "bold")).toEqual(
      inside,
    );
    // Once out, it starts a new one.
    expect(bold("**word** ", 9, 9)).toBe("**word** ****");
  });
});

describe("toggleStyle italic", () => {
  const italic = (text: string, start: number, end: number) =>
    toggleStyle(text, { start, end }, "italic").text;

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

  it("removes markers that have others inside them", () => {
    expect(italic("_**word**_", 3, 7)).toBe("**word**");
  });

  it("removes the style from a part of a word", () => {
    expect(italic("_word_", 3, 5)).toBe("*wo*rd");
  });

  it("uses stars around text with underscores", () => {
    expect(italic("a snake_case b", 0, 14)).toBe("*a snake_case b*");
    expect(italic("*a snake_case b*", 1, 15)).toBe("a snake_case b");
  });

  it("keeps escaped markers", () => {
    expect(italic("\\*word*", 2, 6)).toBe("\\*_word_*");
    expect(italic("\\\\*word*", 3, 7)).toBe("\\\\word");
  });

  it("undoes itself on an empty selection", () => {
    expect(italic("a ", 2, 2)).toBe("a __");
    expect(italic("a __", 3, 3)).toBe("a ");
    expect(italic("a**b", 2, 2)).toBe("ab");
  });
});

describe("toggleCode", () => {
  const code = (text: string, start: number, end: number) =>
    toggleCode(text, { start, end }).text;

  it("wraps and unwraps", () => {
    expect(code("a b", 2, 3)).toBe("a `b`");
    expect(code("a `b`", 3, 4)).toBe("a b");
    expect(code("a `b`", 2, 5)).toBe("a b");
    expect(code("``", 1, 1)).toBe("");
  });

  it("removes the code when a part of it is selected", () => {
    expect(code("`one two`", 5, 8)).toBe("one two");
    expect(code("`word`", 3, 3)).toBe("word");
  });

  it("uses a longer run around backticks", () => {
    expect(code("x = `y`;", 0, 8)).toBe("``x = `y`;``");
    expect(code("``x = `y`;``", 2, 10)).toBe("x = `y`;");
    expect(code("``x = `y`;``", 0, 12)).toBe("x = `y`;");
  });

  it("leaves spaces at the edges of the selection out", () => {
    const text = "before x = `y`; after";
    const wrapped = toggleCode(text, { start: 6, end: 16 });
    expect(wrapped.text).toBe("before ``x = `y`;`` after");
    expect(toggleCode(wrapped.text, wrapped.selection).text).toBe(text);
    expect(code("a `b` c", 1, 6)).toBe("a b c");
  });

  it("adds a space where backticks would touch", () => {
    const wrapped = toggleCode("`a` or `b`", { start: 0, end: 10 });
    expect(wrapped.text).toBe("`` `a` or `b` ``");
    expect(toggleCode(wrapped.text, wrapped.selection).text).toBe("`a` or `b`");
  });

  it("moves the cursor out of the code and back in", () => {
    const outside = { text: "`word`", selection: { start: 6, end: 6 } };
    const inside = { text: "`word`", selection: { start: 5, end: 5 } };
    expect(toggleCode(inside.text, inside.selection)).toEqual(outside);
    expect(toggleCode(outside.text, outside.selection)).toEqual(inside);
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
