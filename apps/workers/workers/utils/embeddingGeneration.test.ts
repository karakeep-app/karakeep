import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookmarks, users } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  claimEmbeddingGenerationAndRead,
  claimVectorWrite,
  markNeedsRefresh,
  markWriteUncertain,
  needsRefresh,
  releaseVectorWrite,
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
      embeddingNeedsRefresh: bookmarks.embeddingNeedsRefresh,
    })
    .from(bookmarks)
    .where(eq(bookmarks.id, bookmarkId));
  return row;
}

describe("claimEmbeddingGenerationAndRead", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("increments monotonically", async () => {
    const bookmark = await createBookmark();
    const read = () => null;
    expect(
      (await claimEmbeddingGenerationAndRead(bookmark.id, read))?.generation,
    ).toBe(1);
    expect(
      (await claimEmbeddingGenerationAndRead(bookmark.id, read))?.generation,
    ).toBe(2);
    expect(
      (await claimEmbeddingGenerationAndRead(bookmark.id, read))?.generation,
    ).toBe(3);
    expect((await readGenerations(bookmark.id)).embeddingGeneration).toBe(3);
  });

  test("reads inside the transaction that claims the generation", async () => {
    const bookmark = await createBookmark();
    const claimed = await claimEmbeddingGenerationAndRead(bookmark.id, (tx) => {
      const [row] = tx
        .select({ generation: bookmarks.embeddingGeneration })
        .from(bookmarks)
        .where(eq(bookmarks.id, bookmark.id))
        .all();
      return row?.generation;
    });
    // The read sees the generation the claim just recorded, so it cannot be
    // paired with text written between a separate claim and read.
    expect(claimed).toEqual({ generation: 1, value: 1 });
  });

  test("returns null for a bookmark that no longer exists", async () => {
    const read = vi.fn();
    expect(
      await claimEmbeddingGenerationAndRead("does-not-exist", read),
    ).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

describe("claimVectorWrite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("accepts the first write and records it", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 1)).toEqual({
      claimed: true,
      previous: null,
    });
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(1);
  });

  test("accepts a retry of the same generation", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 2)).toEqual({
      claimed: true,
      previous: null,
    });
    expect(await claimVectorWrite(bookmark.id, 2)).toEqual({
      claimed: true,
      previous: 2,
    });
  });

  test("accepts a newer generation", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 1)).toEqual({
      claimed: true,
      previous: null,
    });
    expect(await claimVectorWrite(bookmark.id, 2)).toEqual({
      claimed: true,
      previous: 1,
    });
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(2);
  });

  test("rejects an older generation without touching what is recorded", async () => {
    const bookmark = await createBookmark();
    expect(await claimVectorWrite(bookmark.id, 5)).toEqual({
      claimed: true,
      previous: null,
    });
    expect(await claimVectorWrite(bookmark.id, 3)).toEqual({
      claimed: false,
      reason: "superseded",
      recorded: 5,
    });
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(5);
  });

  test("rejects a write for a bookmark that no longer exists", async () => {
    expect(await claimVectorWrite("does-not-exist", 1)).toEqual({
      claimed: false,
      reason: "missing",
    });
  });

  test("a newer claim that never indexed does not block an older write", async () => {
    // The gate compares against the stored vector's generation, not against
    // the latest claim: a run that claimed and then failed must not prevent
    // the best available vector from being stored.
    const bookmark = await createBookmark();
    await claimEmbeddingGenerationAndRead(bookmark.id, () => null); // generation 1, never indexes
    await claimEmbeddingGenerationAndRead(bookmark.id, () => null); // generation 2, never indexes
    expect(await claimVectorWrite(bookmark.id, 1)).toEqual({
      claimed: true,
      previous: null,
    });
  });
});

describe("releaseVectorWrite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // Claims a generation and returns the value the claim displaced. Throws if
  // the claim was rejected, which the tests below never expect.
  async function claimAccepted(bookmarkId: string, generation: number) {
    const claim = await claimVectorWrite(bookmarkId, generation);
    if (!claim.claimed) {
      throw new Error(`claim of generation ${generation} was rejected`);
    }
    return claim.previous;
  }

  test("restores the generation the claim displaced", async () => {
    const bookmark = await createBookmark();
    await claimAccepted(bookmark.id, 1);
    const previous = await claimAccepted(bookmark.id, 2);
    await releaseVectorWrite(bookmark.id, 2, previous);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(1);
  });

  test("clears the record when nothing was indexed before", async () => {
    const bookmark = await createBookmark();
    const previous = await claimAccepted(bookmark.id, 1);
    await releaseVectorWrite(bookmark.id, 1, previous);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBeNull();
  });

  test("keeps a newer claim that landed while the write was failing", async () => {
    const bookmark = await createBookmark();
    const previous = await claimAccepted(bookmark.id, 2);
    await claimAccepted(bookmark.id, 3);
    await releaseVectorWrite(bookmark.id, 2, previous);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(3);
  });

  test("does nothing when the bookmark no longer exists", async () => {
    await expect(
      releaseVectorWrite("does-not-exist", 1, null),
    ).resolves.toBeUndefined();
  });
});

describe("markNeedsRefresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("records that a newer stored vector may have been overwritten", async () => {
    const bookmark = await createBookmark();
    // Nothing is recorded, so there is nothing to repair.
    await markNeedsRefresh(bookmark.id, 1);
    expect(await needsRefresh(bookmark.id)).toBe(false);

    await claimVectorWrite(bookmark.id, 5);
    await markNeedsRefresh(bookmark.id, 4);
    expect((await readGenerations(bookmark.id)).embeddingNeedsRefresh).toBe(
      true,
    );
    expect(await needsRefresh(bookmark.id)).toBe(true);
  });

  test("ignores a generation that is not older than the stored vector", async () => {
    const bookmark = await createBookmark();
    await claimVectorWrite(bookmark.id, 5);
    await markNeedsRefresh(bookmark.id, 5);
    expect(await needsRefresh(bookmark.id)).toBe(false);
  });

  test("reports false for a bookmark without a pending repair", async () => {
    const bookmark = await createBookmark();
    expect(await needsRefresh(bookmark.id)).toBe(false);
  });
});

describe("markWriteUncertain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("flags the generation the claim kept", async () => {
    const bookmark = await createBookmark();
    await claimVectorWrite(bookmark.id, 3);
    await markWriteUncertain(bookmark.id, 3);
    expect(await needsRefresh(bookmark.id)).toBe(true);
    expect(
      (await readGenerations(bookmark.id)).embeddingIndexedGeneration,
    ).toBe(3);
  });

  test("flags the write when a newer claim landed meanwhile", async () => {
    const bookmark = await createBookmark();
    await claimVectorWrite(bookmark.id, 3);
    await claimVectorWrite(bookmark.id, 4);
    await markWriteUncertain(bookmark.id, 3);
    expect(await needsRefresh(bookmark.id)).toBe(true);
  });

  test("leaves an older stored vector alone", async () => {
    const bookmark = await createBookmark();
    await claimVectorWrite(bookmark.id, 2);
    await markWriteUncertain(bookmark.id, 3);
    expect(await needsRefresh(bookmark.id)).toBe(false);
  });

  test("does nothing when the bookmark no longer exists", async () => {
    await expect(
      markWriteUncertain("does-not-exist", 1),
    ).resolves.toBeUndefined();
  });
});
