import { eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";

import type { BookmarkSearchDocument } from "@karakeep/shared/search";
import { bookmarkLinks, bookmarks, users } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { Bookmark } from "@karakeep/trpc/models/bookmarks";

import { SearchIndexingWorker } from "./searchWorker";

const mocks = await vi.hoisted(async () => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return {
    db: getInMemoryDB(true),
    createRunner: vi.fn(),
    addDocuments: vi.fn<(docs: BookmarkSearchDocument[]) => void>(),
  };
});

vi.mock("@karakeep/db", async (original) => ({
  ...(await original<typeof import("@karakeep/db")>()),
  db: mocks.db,
}));

vi.mock("@karakeep/shared/queueing", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/queueing")>()),
  getQueueClient: () => ({ createRunner: mocks.createRunner }),
}));

vi.mock("@karakeep/shared/search", async (original) => ({
  ...(await original<typeof import("@karakeep/shared/search")>()),
  getSearchClient: () => ({ addDocuments: mocks.addDocuments }),
}));

test("a slow index job doesn't overwrite changes made while it was running", async () => {
  const [user] = await mocks.db
    .insert(users)
    .values({ name: "Test", email: "test@test.com" })
    .returning();
  const [bookmark] = await mocks.db
    .insert(bookmarks)
    .values({ userId: user.id, type: BookmarkTypes.LINK, title: "old" })
    .returning();
  await mocks.db
    .insert(bookmarkLinks)
    .values({ id: bookmark.id, url: "https://example.com" });

  await SearchIndexingWorker.build();
  const { run } = mocks.createRunner.mock.calls[0][1];
  const index = () =>
    run({
      id: "job",
      data: { type: "index", bookmarkId: bookmark.id },
      priority: 0,
      runNumber: 0,
      abortSignal: new AbortController().signal,
    });

  // The first job is stuck loading the content while the bookmark changes and
  // a second job indexes it.
  const slowContent = Promise.withResolvers<string>();
  const loadContent = vi
    .spyOn(Bookmark, "getBookmarkPlainTextContent")
    .mockReturnValueOnce(slowContent.promise)
    .mockResolvedValueOnce("content");
  const slowJob = index();
  await vi.waitFor(() => expect(loadContent).toHaveBeenCalledTimes(1));
  await mocks.db
    .update(bookmarks)
    .set({ title: "new" })
    .where(eq(bookmarks.id, bookmark.id));
  await index();
  slowContent.resolve("content");
  await slowJob;

  const titles = mocks.addDocuments.mock.calls.map(([[doc]]) => doc.title);
  expect(titles).toEqual(["new", "new"]);
});
