import { describe, expect, it } from "vitest";

import type { FilterQuery, SearchOptions } from "@karakeep/shared/search";

import type { Handler } from "./fakeTurbopuffer";
import { TurbopufferSearchIndexClient } from "..";
import {
  createFakeTurbopuffer,
  notFound,
  queryResponse,
} from "./fakeTurbopuffer";

const PREFIX = "kk";
const USER = "user1";
const NS_PATH = `/v2/namespaces/${PREFIX}-${USER}`;

function setup(
  handler?: Handler,
  consistency: "eventual" | "strong" = "strong",
) {
  const fake = createFakeTurbopuffer(handler);
  const client = new TurbopufferSearchIndexClient(fake.client, {
    namespacePrefix: PREFIX,
    consistency,
  });
  return { ...fake, client };
}

function searchOptions(
  query: string,
  overrides: Partial<SearchOptions> = {},
): SearchOptions {
  return {
    userId: USER,
    query,
    sort: [{ field: "createdAt", order: "desc" }],
    limit: 10,
    ...overrides,
  };
}

const idFilter: FilterQuery = { type: "in", field: "id", values: ["b1", "b2"] };
const filtersOf = (body: unknown) => (body as { filters?: unknown }).filters;

const TEXT = ["_body", "_meta"];
const tokens = (w: string, prefix = false) => [
  "Or",
  TEXT.map((attr) =>
    prefix
      ? [attr, "ContainsAllTokens", w, { last_as_prefix: true }]
      : [attr, "ContainsAllTokens", w],
  ),
];
const word = (w: string) => tokens(w);
const prefixWord = (w: string) => tokens(w, true);
const phrase = (p: string) => [
  "Or",
  TEXT.map((attr) => [attr, "ContainsTokenSequence", p]),
];

describe("search", () => {
  it("sends the exact query body and returns the scores", async () => {
    const { client, requests } = setup(
      () =>
        queryResponse([
          { id: "b1", score: 1.5 },
          { id: "b2", score: 3 },
        ]),
      "eventual",
    );
    const resp = await client.search(
      searchOptions('"big data" hello', {
        sort: [{ field: "createdAt", order: "asc" }],
        limit: 25,
        offset: 50,
      }),
    );
    const bm25 = (attr: string, weight: number) => [
      ["Product", weight, [attr, "BM25", "big data hello"]],
      ["Product", weight, [attr, "BM25", "hello", { last_as_prefix: true }]],
    ];
    expect(requests).toEqual([
      {
        method: "POST",
        path: `${NS_PATH}/query`,
        query: {},
        body: {
          rank_by: ["createdAt", "asc"],
          top_k: 25,
          offset: 50,
          compute_attributes: {
            score: ["Sum", [...bm25("_body", 1), ...bm25("_meta", 2)]],
          },
          filters: ["And", [prefixWord("hello"), phrase("big data")]],
          include_attributes: false,
          consistency: { level: "eventual" },
        },
      },
    ]);
    expect(resp.hits).toEqual([
      { id: "b1", score: 1.5 },
      { id: "b2", score: 3 },
    ]);
  });

  it("doesn't score queries without text", async () => {
    const { client, requests } = setup(() => queryResponse(["b2", "b1"]));
    const resp = await client.search(searchOptions("", { filter: [idFilter] }));
    expect(requests[0].body).not.toHaveProperty("compute_attributes");
    expect(resp.hits).toEqual([{ id: "b2" }, { id: "b1" }]);
  });

  it.each<[string, unknown, SearchOptions["filter"]?]>([
    ["hello", prefixWord("hello")],
    ["hello ", word("hello")],
    [
      "quick brown fo",
      ["And", [word("quick"), word("brown"), prefixWord("fo")]],
    ],
    ['fox "quick brown"', ["And", [word("fox"), phrase("quick brown")]]],
    // Unbalanced quotes and punctuation-only tokens are ignored.
    ['"quick - brown', ["And", [word("quick"), prefixWord("brown")]]],
    ["", undefined],
    [
      "hello ",
      ["And", [word("hello"), ["id", "In", ["b1", "b2"]]]],
      [idFilter],
    ],
    ["", ["id", "In", ["b1", "b2"]], [idFilter]],
  ])("translates %j", async (query, expected, filter) => {
    const { client, requests } = setup(() => queryResponse([]));
    await client.search(searchOptions(query, { filter }));
    expect(requests).toHaveLength(1);
    expect(filtersOf(requests[0].body)).toEqual(expected);
  });

  it.each<[string, SearchOptions]>([
    [
      "an empty id filter",
      searchOptions("hello", {
        filter: [{ type: "in", field: "id", values: [] }],
      }),
    ],
    ["symbol-only text", searchOptions("🍕 ")],
  ])("returns nothing without a request for %s", async (_, options) => {
    const { client, requests } = setup();
    const resp = await client.search(options);
    expect(resp.hits).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("routes queries to the user's namespace", async () => {
    const { client, requests } = setup(() => queryResponse([]));
    await client.search(searchOptions("x", { userId: "other" }));
    expect(requests[0].path).toBe(`/v2/namespaces/${PREFIX}-other/query`);
  });

  it("rejects user ids that don't make valid namespaces", async () => {
    const { client, requests } = setup();
    await expect(
      client.search(searchOptions("x", { userId: "a/b" })),
    ).rejects.toThrow(/Unsupported user id/);
    expect(requests).toHaveLength(0);
  });

  it("returns no hits for a user without a namespace", async () => {
    const { client } = setup(() => notFound);
    const resp = await client.search(searchOptions("hello"));
    expect(resp.hits).toEqual([]);
  });
});

describe("writes", () => {
  it("upserts slim rows into each user's namespace", async () => {
    const { client, requests } = setup();
    await client.addDocuments([
      {
        id: "b1",
        userId: USER,
        url: "https://example.com",
        title: "Title",
        linkTitle: "Link title",
        description: "Description",
        content: "Content",
        publisher: "Publisher",
        author: "Author",
        metadata: "Metadata",
        note: "Note",
        summary: "Summary",
        fileName: "file.pdf",
        tags: ["tag1", "tag2"],
        createdAt: "2026-01-02T03:04:05.000Z",
        datePublished: new Date(),
      },
      { id: "b2", userId: "other", tags: [], createdAt: null },
    ]);
    expect(requests).toHaveLength(2);
    expect(requests).toContainEqual({
      method: "POST",
      path: NS_PATH,
      query: {},
      body: {
        upsert_rows: [
          {
            id: "b1",
            createdAt: Date.parse("2026-01-02T03:04:05.000Z"),
            _body: "Content",
            _meta: [
              "https://example.com",
              "Link title",
              "Description",
              "Publisher",
              "Author",
              "Metadata",
              "Note",
              "Summary",
              "Title",
              "file.pdf",
              "tag1",
              "tag2",
            ].join("\n"),
          },
        ],
        schema: {
          _body: { type: "string", full_text_search: true },
          _meta: { type: "string", full_text_search: true },
          createdAt: { type: "int" },
        },
      },
    });
    expect(requests).toContainEqual(
      expect.objectContaining({
        path: `/v2/namespaces/${PREFIX}-other`,
        body: expect.objectContaining({
          upsert_rows: [{ id: "b2", createdAt: 0, _body: "", _meta: "" }],
        }),
      }),
    );
  });

  it("routes deletes by user id and skips legacy jobs without one", async () => {
    const { client, requests } = setup();
    await client.deleteDocuments(["b1", "b2"], { userId: USER, batch: true });
    await client.deleteDocuments(["b3"]);
    expect(requests).toEqual([
      {
        method: "POST",
        path: NS_PATH,
        query: {},
        body: { deletes: ["b1", "b2"] },
      },
    ]);

    const missing = setup(() => notFound);
    await expect(
      missing.client.deleteDocuments(["b1"], { userId: USER }),
    ).resolves.toBeUndefined();
  });

  it("deletes both namespaces of a user", async () => {
    const { client, requests } = setup((req) =>
      req.path.includes("-vec-") ? notFound : undefined,
    );
    await client.deleteUserDocuments(USER);
    expect(requests.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      `DELETE /v2/namespaces/${PREFIX}-${USER}`,
      `DELETE /v2/namespaces/${PREFIX}-vec-${USER}`,
    ]);
  });

  it("clears only this deployment's full-text namespaces, across pages", async () => {
    const { client, requests } = setup((req) => {
      if (req.method !== "GET") {
        return undefined;
      }
      return req.query.cursor
        ? { body: { namespaces: [{ id: `${PREFIX}-u3` }] } }
        : {
            body: {
              namespaces: [
                { id: `${PREFIX}-u1` },
                { id: `${PREFIX}-vec-u1` },
                // Another deployment whose prefix starts with ours.
                { id: `${PREFIX}-staging-u1` },
                { id: `${PREFIX}-u2` },
              ],
              next_cursor: "page2",
            },
          };
    });
    await client.clearIndex();
    expect(
      requests.filter((r) => r.method === "GET").map((r) => r.query.cursor),
    ).toEqual([undefined, "page2"]);
    expect(
      requests
        .filter((r) => r.method === "DELETE")
        .map((r) => r.path)
        .sort(),
    ).toEqual([
      `/v2/namespaces/${PREFIX}-u1`,
      `/v2/namespaces/${PREFIX}-u2`,
      `/v2/namespaces/${PREFIX}-u3`,
    ]);
  });
});
