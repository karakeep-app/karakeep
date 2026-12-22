import { beforeAll, describe, expect, it } from "vitest";

import type { SearchOptions } from "@karakeep/shared/search";
import { getInMemoryDB } from "@karakeep/db/drizzle";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarkTags,
  bookmarkTexts,
  tagsOnBookmarks,
  users,
} from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  DatabaseSearchIndexClient,
  MAX_TERM_LENGTH,
  MAX_TERMS,
  parseTerms,
} from "../client";

const USER = "user1";
const OTHER_USER = "user2";

// Ordered oldest to newest.
const SEED = [
  {
    id: "link-rust",
    userId: USER,
    type: BookmarkTypes.LINK,
    link: { url: "https://example.com/rust-guide", title: "Learning Rust" },
  },
  {
    id: "text-note",
    userId: USER,
    type: BookmarkTypes.TEXT,
    title: "Grocery list",
    note: "remember the oat milk",
  },
  {
    id: "text-summary",
    userId: USER,
    type: BookmarkTypes.TEXT,
    title: "Meeting",
    summary: "Quarterly planning with Finance",
  },
  {
    id: "text-percent",
    userId: USER,
    type: BookmarkTypes.TEXT,
    title: "Growth 100% guaranteed",
  },
  {
    id: "text-underscore",
    userId: USER,
    type: BookmarkTypes.TEXT,
    title: "snake_case naming",
  },
  {
    id: "text-body",
    userId: USER,
    type: BookmarkTypes.TEXT,
    text: "Untitled thoughts about sourdough baking",
  },
  {
    id: "asset-pdf",
    userId: USER,
    type: BookmarkTypes.ASSET,
    asset: { assetType: "pdf", assetId: "asset1", fileName: "tax-return.pdf" },
  },
  {
    id: "link-described",
    userId: USER,
    type: BookmarkTypes.LINK,
    link: {
      url: "https://example.com/birds",
      title: "Birdwatching",
      description: "A field guide to warblers",
    },
  },
  {
    id: "text-tagged",
    userId: USER,
    type: BookmarkTypes.TEXT,
    title: "Weekend plans",
    tags: ["hiking", "outdoors"],
  },
  {
    id: "text-mentions-birdwatching",
    userId: USER,
    type: BookmarkTypes.TEXT,
    title: "Saturday",
    note: "birdwatching at the lake",
  },
  {
    id: "other-rust",
    userId: OTHER_USER,
    type: BookmarkTypes.TEXT,
    title: "Rust for others",
  },
] as const;

const USER_IDS_NEWEST_FIRST = SEED.filter((b) => b.userId === USER)
  .map((b) => b.id)
  .reverse();

let client: DatabaseSearchIndexClient;

beforeAll(async () => {
  const db = getInMemoryDB(true);
  await db.insert(users).values(
    [USER, OTHER_USER].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
    })),
  );
  for (const [i, b] of SEED.entries()) {
    await db.insert(bookmarks).values({
      id: b.id,
      userId: b.userId,
      type: b.type,
      title: "title" in b ? b.title : null,
      note: "note" in b ? b.note : null,
      summary: "summary" in b ? b.summary : null,
      createdAt: new Date(Date.UTC(2026, 0, i + 1)),
    });
    if ("link" in b) {
      await db.insert(bookmarkLinks).values({ id: b.id, ...b.link });
    }
    if ("text" in b) {
      await db.insert(bookmarkTexts).values({ id: b.id, text: b.text });
    }
    if ("asset" in b) {
      await db.insert(bookmarkAssets).values({ id: b.id, ...b.asset });
    }
    if ("tags" in b) {
      for (const name of b.tags) {
        const [tag] = await db
          .insert(bookmarkTags)
          .values({ name, userId: b.userId })
          .returning();
        await db.insert(tagsOnBookmarks).values({
          bookmarkId: b.id,
          tagId: tag!.id,
          attachedBy: "human",
        });
      }
    }
  }
  client = new DatabaseSearchIndexClient(db);
});

describe("DatabaseSearchIndexClient.search", () => {
  const cases: {
    name: string;
    options: Omit<SearchOptions, "userId">;
    expected: string[];
  }[] = [
    {
      name: "matches link title",
      options: { query: "learning" },
      expected: ["link-rust"],
    },
    {
      name: "matches URL",
      options: { query: "rust-guide" },
      expected: ["link-rust"],
    },
    {
      name: "matches bookmark title",
      options: { query: "grocery" },
      expected: ["text-note"],
    },
    {
      name: "matches note",
      options: { query: "oat" },
      expected: ["text-note"],
    },
    {
      name: "matches summary",
      options: { query: "quarterly" },
      expected: ["text-summary"],
    },
    {
      name: "matches text bookmark body",
      options: { query: "sourdough" },
      expected: ["text-body"],
    },
    {
      name: "matches asset file name",
      options: { query: "tax-return" },
      expected: ["asset-pdf"],
    },
    {
      name: "matches link description",
      options: { query: "warblers" },
      expected: ["link-described"],
    },
    {
      name: "matches tag name",
      options: { query: "hiking" },
      expected: ["text-tagged"],
    },
    {
      name: "excludes by tag name",
      options: { query: "-outdoors" },
      expected: USER_IDS_NEWEST_FIRST.filter((id) => id !== "text-tagged"),
    },
    {
      name: "matches quoted phrase",
      options: { query: '"learning rust"' },
      expected: ["link-rust"],
    },
    {
      name: "quoted phrase requires adjacent words",
      options: { query: '"rust learning"' },
      expected: [],
    },
    {
      name: "unterminated quote is a phrase to the end",
      options: { query: '"sourdough baking' },
      expected: ["text-body"],
    },
    {
      name: "excludes -term, including rows with NULL columns",
      options: { query: "-rust" },
      expected: USER_IDS_NEWEST_FIRST.filter((id) => id !== "link-rust"),
    },
    {
      name: "combines include and excluded phrase",
      options: { query: 'oat -"grocery list"' },
      expected: [],
    },
    {
      name: "is case-insensitive",
      options: { query: "FINANCE" },
      expected: ["text-summary"],
    },
    {
      name: "ANDs multiple terms across columns",
      options: { query: "grocery  milk" },
      expected: ["text-note"],
    },
    {
      name: "returns nothing when one term misses",
      options: { query: "grocery rust" },
      expected: [],
    },
    {
      name: "treats % literally",
      options: { query: "%" },
      expected: ["text-percent"],
    },
    {
      name: "treats _ literally",
      options: { query: "_" },
      expected: ["text-underscore"],
    },
    {
      name: "never returns other users' bookmarks",
      options: { query: "rust" },
      expected: ["link-rust"],
    },
    {
      name: "empty query returns everything newest first",
      options: { query: "  " },
      expected: USER_IDS_NEWEST_FIRST,
    },
    {
      name: "sorts ascending",
      options: { query: "", sort: [{ field: "createdAt", order: "asc" }] },
      expected: [...USER_IDS_NEWEST_FIRST].reverse(),
    },
    {
      name: "applies limit and offset",
      options: { query: "", limit: 2, offset: 1 },
      expected: USER_IDS_NEWEST_FIRST.slice(1, 3),
    },
    {
      name: "applies eq filter",
      options: {
        query: "",
        filter: [{ type: "eq", field: "id", value: "text-note" }],
      },
      expected: ["text-note"],
    },
    {
      name: "applies in filter",
      options: {
        query: "",
        filter: [
          { type: "in", field: "id", values: ["link-rust", "other-rust"] },
        ],
      },
      expected: ["link-rust"],
    },
    {
      name: "empty in filter matches nothing",
      options: { query: "", filter: [{ type: "in", field: "id", values: [] }] },
      expected: [],
    },
  ];

  it.each(cases)("$name", async ({ options, expected }) => {
    const res = await client.search({ userId: USER, ...options });
    expect(res.hits.map((h) => h.id)).toEqual(expected);
  });
});

describe("DatabaseSearchIndexClient relevance", () => {
  it("ranks title matches before pagination and preserves explicit date sorting", async () => {
    const options: SearchOptions = {
      userId: USER,
      query: "birdwatching",
      sort: [{ field: "createdAt", order: "desc" }],
      rankByRelevance: true,
    };
    const { hits } = await client.search(options);
    expect(hits).toEqual([
      { id: "link-described", score: 1 },
      { id: "text-mentions-birdwatching", score: 0 },
    ]);
    const first = await client.search({ ...options, limit: 1 });
    const second = await client.search({ ...options, limit: 1, offset: 1 });
    expect([...first.hits, ...second.hits]).toEqual(hits);
    const newest = await client.search({ ...options, rankByRelevance: false });
    expect(newest.hits).toEqual([...hits].reverse());
  });

  it("counts each included term found in a title", async () => {
    const res = await client.search({
      userId: USER,
      query: "learning rust -grocery",
    });
    expect(res.hits).toEqual([{ id: "link-rust", score: 2 }]);
  });

  it("scores exclusion-only queries as zero", async () => {
    const res = await client.search({ userId: USER, query: "-rust" });
    expect(res.hits.every((hit) => hit.score === 0)).toBe(true);
  });
});

describe("parseTerms", () => {
  it("parses words, phrases and exclusions", () => {
    expect(parseTerms(' foo -bar "a b" -"c d" - ""')).toEqual([
      { text: "foo", exclude: false },
      { text: "bar", exclude: true },
      { text: "a b", exclude: false },
      { text: "c d", exclude: true },
      { text: "-", exclude: false },
    ]);
  });

  it("truncates long terms", () => {
    const [term] = parseTerms("x".repeat(MAX_TERM_LENGTH * 2));
    expect(term?.text.length).toBe(MAX_TERM_LENGTH);
  });
});

describe("DatabaseSearchIndexClient limits", () => {
  it("ignores terms beyond the limit instead of failing", async () => {
    const query = ["grocery", ...Array(MAX_TERMS * 100).fill("zzz")].join(" ");
    const res = await client.search({ userId: USER, query });
    expect(res.hits).toEqual([]);
  });

  it("serves a very long single term", async () => {
    const res = await client.search({
      userId: USER,
      query: "%".repeat(100000),
    });
    expect(res.hits).toEqual([]);
  });
});
