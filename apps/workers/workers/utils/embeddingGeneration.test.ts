import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookmarks, users } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  claimEmbeddingGeneration,
  claimVectorWrite,
} from "./embeddingGeneration";

const mocks = await vi.hoisted(async () => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return { db: getInMemoryDB(true) };
});

vi.mock("@karakeep/db", async (original) => ({
  ...(await original<typeof import("@karakeep/db")>()),
  db: mocks.db,
}));

const db = mocks.db;

async function createBookmark() {
  const [user] = await db
    .insert(users)
    .values({
      name: "Test",
      email: `${crypto.randomUUID()}@test.com`,
    })
    .returning();
  const [bookmark] = await db
    .insert(bookmarks)
    .values({
      userId: user.id,
      type: BookmarkTypes.TEXT,
      title: "bookmark",
    })
    .returning();
  return bookmark;
}

async function readGenerations(bookmarkId: string) {
  const [row] = await db
    .select({
      embeddingGeneration: bookmarks.embeddingGeneration,
      embeddingIndexedGeneration: bookmarks.embeddingIndexedGeneration,
    })
    .from(bookmarks)
    .where(eq(bookmarks.id, bookmarkId));
  return row;
}

describe("claimEmbeddingGeneration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("increments monotonically", async () => {
    const bookmark = await createBookmark();
    expect(await claimEmbeddingGeneration(bookmark.id)).toBe(1);
    expect(await claimEmbeddingGeneration(bookmark.id)).toBe(2);
    expect(await claimEmbeddingGeneration(bookmark.id)).toBe(3);
    expect((await readGenerations(bookmark.id)).embeddingGeneration).toBe(3);
  });

  test("returns null for a bookmark that no longer exists", async () => {
    expect(await claimEmbeddingGeneration("does-not-exist")).toBeNull();
  });
});

describe("claimVectorWrite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("accepts the first write and records it", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 1)).toBe(true);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(1);
  });

  test("accepts a retry of the same generation", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 2)).toBe(true);
    expect(await claimVectorWrite(bookmark.id, 2)).toBe(true);
  });

  test("accepts a newer generation", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 1)).toBe(true);
    expect(await claimVectorWrite(bookmark.id, 2)).toBe(true);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(2);
  });

  test("rejects an older generation without touching what is recorded", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 5)).toBe(true);
    expect(await claimVectorWrite(bookmark.id, 3)).toBe(false);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(5);
  });

  test("a newer claim that never indexed does not block an older write", async () => {
    // The gate compares against the stored vector's generation, not against
    // the latest claim: a run that claimed and then failed must not prevent
    // the best available vector from being stored.
    const bookmark = await createBookmark();
    await claimEmbeddingGeneration(bookmark.id); // generation 1, never indexes
    await claimEmbeddingGeneration(bookmark.id); // generation 2, never indexes
    expect(await claimVectorWrite(bookmark.id, 1)).toBe(true);
  });
});
