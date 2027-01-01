import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  bookmarks,
  importSessions,
  importStagingBookmarks,
  users,
} from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { ImportWorker } from "./importWorker";

const mocks = await vi.hoisted(async () => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return {
    db: getInMemoryDB(true),
    createBookmark: vi.fn(),
  };
});

vi.mock("@karakeep/db", async (original) => ({
  ...(await original<typeof import("@karakeep/db")>()),
  db: mocks.db,
}));

vi.mock("../trpc", () => ({
  buildImpersonatingTRPCClient: () =>
    Promise.resolve({ bookmarks: { createBookmark: mocks.createBookmark } }),
}));

const db = mocks.db;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

let worker: ImportWorker;

beforeEach(async () => {
  await db.delete(users);
  mocks.createBookmark.mockReset();
  worker = new ImportWorker();
});

afterEach(() => {
  worker.stop();
});

// An item that a worker picked up long enough ago to be considered stale.
async function createStaleItem({ accepted }: { accepted: boolean }) {
  const [user] = await db
    .insert(users)
    .values({ name: "Test", email: "test@test.com" })
    .returning();
  const [bookmark] = await db
    .insert(bookmarks)
    .values({ userId: user.id, type: BookmarkTypes.LINK })
    .returning();
  const [session] = await db
    .insert(importSessions)
    .values({ name: "Import", userId: user.id, status: "running" })
    .returning();
  await db.insert(importStagingBookmarks).values({
    importSessionId: session.id,
    type: "link",
    url: "https://example.com",
    status: "processing",
    processingStartedAt: new Date(Date.now() - TWO_HOURS_MS),
    ...(accepted
      ? { result: "accepted" as const, resultBookmarkId: bookmark.id }
      : {}),
  });
  return { bookmarkId: bookmark.id };
}

async function runUntilSessionCompletes() {
  void worker.start();
  await vi.waitFor(async () => {
    const session = await db.query.importSessions.findFirst();
    expect(session?.status).toBe("completed");
  });
  return await db.query.importStagingBookmarks.findFirst();
}

test("doesn't import a bookmark again if it's deleted while being processed", async () => {
  const { bookmarkId } = await createStaleItem({ accepted: true });
  await db.delete(bookmarks).where(eq(bookmarks.id, bookmarkId));

  const item = await runUntilSessionCompletes();

  expect(mocks.createBookmark).not.toHaveBeenCalled();
  expect(item).toMatchObject({ status: "completed", result: "accepted" });
});

test("retries a stale item that never got a bookmark", async () => {
  const { bookmarkId } = await createStaleItem({ accepted: false });
  mocks.createBookmark.mockResolvedValue({
    id: bookmarkId,
    alreadyExists: true,
  });

  const item = await runUntilSessionCompletes();

  expect(mocks.createBookmark).toHaveBeenCalledOnce();
  expect(item).toMatchObject({ status: "completed" });
});
