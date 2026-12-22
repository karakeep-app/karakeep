import { describe, expect, it } from "vitest";

import { parseMarkdown } from "./markdownParser";

// Renders ranges as "type:text" pairs so expectations stay readable.
function parse(input: string) {
  return parseMarkdown(input).map(
    (r) =>
      `${r.type}${r.depth ? `(${r.depth})` : ""}:${input.slice(r.start, r.start + r.length)}`,
  );
}

describe("parseMarkdown", () => {
  it("parses headings of every level", () => {
    expect(parse("# Title")).toEqual(["syntax:# ", "h1:Title"]);
    expect(parse("### Sub *it*")).toEqual([
      "syntax:### ",
      "h1:Sub *it*",
      "syntax:*",
      "italic:it",
      "syntax:*",
    ]);
    expect(parse("#hashtag")).toEqual([]);
  });

  it("parses emphasis", () => {
    expect(parse("**b** *i* ~~s~~")).toEqual([
      "syntax:**",
      "bold:b",
      "syntax:**",
      "syntax:*",
      "italic:i",
      "syntax:*",
      "syntax:~~",
      "strikethrough:s",
      "syntax:~~",
    ]);
    expect(parse("***both***")).toEqual([
      "syntax:***",
      "bold:both",
      "italic:both",
      "syntax:***",
    ]);
    expect(parse("**bold *nested* bold**")).toContain("italic:nested");
  });

  it("doesn't treat intraword underscores or spaced stars as emphasis", () => {
    expect(parse("snake_case_name")).toEqual([]);
    expect(parse("2 * 3 * 4")).toEqual([]);
  });

  it("doesn't parse inside code spans or URLs", () => {
    expect(parse("`a_b_ **c**`")).toEqual([
      "syntax:`",
      "code:a_b_ **c**",
      "syntax:`",
    ]);
    expect(parse("https://x.com/a_b_c.")).toEqual(["link:https://x.com/a_b_c"]);
  });

  it("matches code spans by whole runs of backticks", () => {
    expect(parse("``a ` b``")).toEqual([
      "syntax:``",
      "code:a ` b",
      "syntax:``",
    ]);
    expect(parse("``a`")).toEqual([]);
  });

  it("parses links", () => {
    expect(parse("[docs](https://karakeep.app) after")).toEqual([
      "syntax:[",
      "link:docs",
      "syntax:](https://karakeep.app)",
    ]);
    expect(parse("[a [b](c)")).toEqual(["syntax:[", "link:b", "syntax:](c)"]);
  });

  it("parses list and task markers", () => {
    expect(parse("- [ ] **todo**\n1. one")).toEqual([
      "syntax:- [ ] ",
      "syntax:**",
      "bold:todo",
      "syntax:**",
      "syntax:1. ",
    ]);
  });

  it("parses nested blockquotes", () => {
    expect(parse("> > quote")).toEqual([
      "blockquote(2):> > quote",
      "syntax:> ",
      "syntax:> ",
    ]);
  });

  it("parses fenced code blocks without inline styles", () => {
    expect(parse("```js\nconst a = **b**;\n```\n*after*")).toEqual([
      "syntax:```js",
      "pre:const a = **b**;",
      "syntax:```",
      "syntax:*",
      "italic:after",
      "syntax:*",
    ]);
  });

  it("runs an unclosed fence to the end", () => {
    expect(parse("```\ncode")).toEqual(["syntax:```", "pre:code"]);
  });

  it("parses thematic breaks", () => {
    expect(parse("---\n* * *")).toEqual(["syntax:---", "syntax:* * *"]);
  });
});
