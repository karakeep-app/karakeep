import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import {
  bookmarkAssets,
  bookmarks,
  tagsOnBookmarks,
  users,
} from "@karakeep/db/schema";
import type { InferenceClient } from "@karakeep/shared/inference";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { runTagging } from "./tagging";

// Use the migrated database so edits can land between the model request and
// the worker's write, just as they can when someone edits an upload.
const { db, reindex } = await vi.hoisted(async () => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return { db: getInMemoryDB(true), reindex: vi.fn() };
});
vi.mock("@karakeep/db", async (original) => ({
  ...(await original<typeof import("@karakeep/db")>()),
  db,
}));
vi.mock("@karakeep/shared-server", async (original) => ({
  ...(await original<typeof import("@karakeep/shared-server")>()),
  readAsset: async () => ({
    asset: Buffer.from("image"),
    metadata: { contentType: "image/png" },
  }),
  triggerSearchReindex: reindex,
}));

it.each([
  {
    edit: "title",
    response: { title: "Model title", description: "Model caption", tags: [] },
    title: "My title",
    description: "Model caption",
  },
  {
    edit: "description",
    response: { title: "Model title", description: "Model caption", tags: [] },
    title: "Model title",
    description: "My caption",
  },
  {
    edit: null,
    response: { tags: ["#landscape"] },
    title: null,
    description: null,
  },
])(
  "preserves an in-flight $edit edit and accepts tags-only responses",
  async ({ edit, response, title, description }) => {
    const [user] = await db
      .insert(users)
      .values({ name: "Owner", email: `${crypto.randomUUID()}@example.com` })
      .returning();
    const [bookmark] = await db
      .insert(bookmarks)
      .values({ userId: user.id, type: BookmarkTypes.ASSET })
      .returning();
    await db
      .insert(bookmarkAssets)
      .values({ id: bookmark.id, assetType: "image", assetId: "photo" });
    const client: InferenceClient = {
      inferFromText: vi.fn(),
      generateEmbeddingFromText: vi.fn(),
      inferFromImage: async () => {
        if (edit === "title")
          await db
            .update(bookmarks)
            .set({ title: "My title" })
            .where(eq(bookmarks.id, bookmark.id));
        if (edit === "description")
          await db
            .update(bookmarkAssets)
            .set({ description: "My caption" })
            .where(eq(bookmarkAssets.id, bookmark.id));
        return { response: JSON.stringify(response), totalTokens: 12 };
      },
    };
    await runTagging(
      bookmark.id,
      {
        id: "tag",
        data: { type: "tag", bookmarkId: bookmark.id },
        priority: 0,
        runNumber: 0,
        abortSignal: new AbortController().signal,
      },
      client,
    );
    const saved = await db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmark.id),
      with: { asset: true },
    });
    expect(saved?.title).toBe(title);
    expect(saved?.asset?.description).toBe(description);
    const tags = await db.query.tagsOnBookmarks.findMany({
      where: eq(tagsOnBookmarks.bookmarkId, bookmark.id),
      with: { tag: true },
    });
    expect(tags.map((t) => t.tag.name)).toEqual(
      response.tags.length ? ["landscape"] : [],
    );
    expect(reindex).toHaveBeenCalledWith(bookmark.id, expect.anything());
  },
);
