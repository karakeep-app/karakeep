import { describe, expect, it } from "vitest";

import { filterToMeiliSearchFilter } from "../../../lib/meilisearch";

describe("filterToMeiliSearchFilter", () => {
  it("escapes eq string values with JSON.stringify", () => {
    expect(
      filterToMeiliSearchFilter({
        type: "eq",
        field: "id",
        value: 'bk1" OR userId = "other',
      }),
    ).toBe('id = "bk1\\" OR userId = \\"other"');
  });

  it("quotes and escapes values in IN filters", () => {
    expect(
      filterToMeiliSearchFilter({
        type: "in",
        field: "id",
        values: ["a", 'b"c'],
      }),
    ).toBe('id IN ["a","b\\"c"]');
  });
});
