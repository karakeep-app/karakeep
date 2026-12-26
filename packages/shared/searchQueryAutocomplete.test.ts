import { describe, expect, test } from "vitest";

import {
  applySearchSuggestion,
  formatSearchValue,
  getActiveSearchToken,
  isIncompleteFilter,
} from "./searchQueryAutocomplete";
import { parseSearchQuery } from "./searchQueryParser";

describe("getActiveSearchToken", () => {
  test.each([
    ["", ""],
    ["hello #wor", "#wor"],
    ["is:fav ", ""],
    ["-List:Rea", "-List:Rea"],
    ['foo list:"to rea', 'list:"to rea'],
    ['foo -list:"to rea', '-list:"to rea'],
    ['foo !list:"to rea', '!list:"to rea'],
    ['list:"to read" #a', "#a"],
    ["(#a or #b", "#b"],
    ["(#a", "#a"],
    ['#"a (b', '#"a (b'],
    // A quote inside a word doesn't start a quoted value.
    ['#5"screen is:f', "is:f"],
    ['foo-"bar is:f', "is:f"],
    ['list:foo:"bar is:f', "is:f"],
  ])("%s", (text, token) => {
    expect(getActiveSearchToken(text)).toEqual({
      token,
      start: text.length - token.length,
    });
  });
});

test.each([
  ["#", true],
  ["-list:", true],
  ["URL:", true],
  ["list:a", false],
  ["is:fav", false],
  ["note:", false],
  ["", false],
])("isIncompleteFilter %s: %s", (token, expected) => {
  expect(isIncompleteFilter(token)).toBe(expected);
});

describe("formatSearchValue", () => {
  test.each([
    ["reading", "reading"],
    ["to read", '"to read"'],
    ["c#", "c#"],
    ["foo(bar)", '"foo(bar)"'],
    ["-draft", '"-draft"'],
    ["#1", '"#1"'],
    ["is:fav", '"is:fav"'],
    ['5"screen', '5"screen'],
    ["日本 語", '"日本 語"'],
  ])("%s", (name, expected) => {
    expect(formatSearchValue(name)).toBe(expected);
    expect(parseSearchQuery(`foo #${expected} is:fav`)).toMatchObject({
      result: "full",
      text: "foo",
      matcher: { matchers: [{ type: "tagName", tagName: name }, {}] },
    });
  });

  test("rejects names that need quoting and contain a quote", () => {
    expect(formatSearchValue('5" screen')).toBeNull();
    expect(formatSearchValue('"quoted"')).toBeNull();
  });
});

describe("applySearchSuggestion", () => {
  const work = { insertText: "#work", appendSpace: true };

  test("replaces the token and appends a space", () => {
    expect(applySearchSuggestion("hello #wo", work)).toEqual({
      query: "hello #work ",
      cursor: 12,
    });
  });

  test("leaves no space after a filter that needs a value", () => {
    expect(
      applySearchSuggestion("li", { insertText: "list:", appendSpace: false }),
    ).toEqual({ query: "list:", cursor: 5 });
  });

  test("keeps the text after the cursor", () => {
    expect(applySearchSuggestion("#wo foo", work, 3)).toEqual({
      query: "#work foo",
      cursor: 5,
    });
    expect(applySearchSuggestion("#wofoo", work, 3)).toEqual({
      query: "#work foo",
      cursor: 6,
    });
  });
});
