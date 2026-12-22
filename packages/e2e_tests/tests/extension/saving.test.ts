import { expect } from "playwright/test";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { createExtensionTestUser, it } from "../../utils/extension";

function extractBookmarkId(popupUrl: string): string {
  const match = popupUrl.match(/#\/bookmark\/([^/?#]+)/);
  if (!match) {
    throw new Error(`Expected bookmark route in URL, got: ${popupUrl}`);
  }
  return match[1];
}

it.concurrent("auto-saves the active tab and supports editing title, note, tags, and lists", async ({
  extension,
}) => {
  const { apiKey, trpc } = await createExtensionTestUser();
  await trpc.tags.create.mutate({ name: "existing-tag" });
  await trpc.lists.create.mutate({
    name: "Reading",
    icon: "📚",
    type: "manual",
  });
  await trpc.lists.create.mutate({
    name: "Archive Ref",
    icon: "🗂️",
    type: "manual",
  });

  await extension.configure({ apiKey });

  const url = extension.serve(
    "/article",
    "<!doctype html><html><head><title>Extension Test Article</title></head><body><h1>Hello</h1></body></html>",
  );
  const target = await extension.openSitePage(url);
  const popup = await extension.openPopupFor(target);

  await expect(popup.getByText("Hoarded!")).toBeVisible();
  await expect(popup).toHaveURL(/#\/bookmark\/[^/]+$/);
  const bookmarkId = extractBookmarkId(popup.url());
  // Now that the active tab has been saved, focus the popup so Playwright
  // interactions aren't slowed down by Chromium throttling background tabs.
  await popup.bringToFront();

  const initial = await trpc.bookmarks.getBookmark.query({ bookmarkId });
  expect(initial.content.type).toBe(BookmarkTypes.LINK);
  if (initial.content.type === BookmarkTypes.LINK) {
    expect(initial.content.url).toBe(url);
  }
  expect(initial.title).toBe("Extension Test Article");
  expect(initial.source).toBe("extension");

  // Edit title
  const titleInput = popup.getByLabel("Title", { exact: true });
  await expect(titleInput).toHaveValue("Extension Test Article");
  await titleInput.fill("Custom Extension Title");
  await popup.getByRole("button", { name: "Save title" }).click();
  await expect(
    popup.getByRole("button", { name: "Save title" }),
  ).not.toBeVisible();

  // Edit note
  await popup.getByPlaceholder("Add a note…").fill("Saved from e2e test");
  await popup.getByRole("button", { name: "Save note" }).click();
  await expect(popup.getByText("Saved", { exact: true })).toBeVisible();

  // Attach a newly created tag and an existing tag
  const tagsSection = popup
    .locator("section")
    .filter({ has: popup.getByRole("heading", { name: "Tags", exact: true }) });
  await popup.getByRole("combobox").filter({ hasText: "Add tag" }).click();
  const tagSearch = popup.getByPlaceholder("Search or create a tag…");
  await tagSearch.fill("fresh-tag");
  await popup.getByRole("option", { name: 'Create "fresh-tag"' }).click();
  await expect(
    tagsSection.getByText("fresh-tag", { exact: true }),
  ).toBeVisible();

  await tagSearch.fill("existing-tag");
  await popup
    .getByRole("option", { name: "existing-tag", exact: true })
    .click();
  await popup.keyboard.press("Escape");

  // Add to two lists, then remove from one
  await popup.getByRole("combobox").filter({ hasText: "Add to list" }).click();
  await popup.getByRole("option", { name: /Reading/ }).click();
  await popup.getByRole("option", { name: /Archive Ref/ }).click();
  await popup.keyboard.press("Escape");

  await expect(
    popup.getByRole("button", { name: "Remove from Reading" }),
  ).toBeVisible();
  await popup.getByRole("button", { name: "Remove from Archive Ref" }).click();
  await expect(
    popup.getByRole("button", { name: "Remove from Archive Ref" }),
  ).not.toBeVisible();

  // Verify every mutation persisted on the server
  await expect
    .poll(async () => {
      const updated = await trpc.bookmarks.getBookmark.query({ bookmarkId });
      const { lists } = await trpc.lists.getListsOfBookmark.query({
        bookmarkId,
      });
      return {
        title: updated.title,
        note: updated.note,
        tags: updated.tags.map((t) => t.name).sort(),
        lists: lists.map((l) => l.name),
      };
    })
    .toEqual({
      title: "Custom Extension Title",
      note: "Saved from e2e test",
      tags: ["existing-tag", "fresh-tag"],
      lists: ["Reading"],
    });
});

it.concurrent("deletes a saved bookmark from the popup", async ({
  extension,
}) => {
  const { apiKey, trpc } = await createExtensionTestUser();
  await extension.configure({ apiKey });

  const url = extension.serve(
    "/to-delete",
    "<!doctype html><html><head><title>Delete Me</title></head><body><p>Bye</p></body></html>",
  );
  const target = await extension.openSitePage(url);
  const popup = await extension.openPopupFor(target);

  await expect(popup.getByText("Hoarded!")).toBeVisible();
  await popup.getByRole("button", { name: "Delete bookmark" }).click();

  await expect(popup).toHaveURL(/#\/bookmarkdeleted$/);
  await expect(popup.getByText("Bookmark deleted")).toBeVisible();

  const remaining = await trpc.bookmarks.getBookmarks.query({});
  expect(remaining.bookmarks).toHaveLength(0);
});

it.concurrent("shows a confirmation form when auto-save is off", async ({
  extension,
}) => {
  const { apiKey, trpc } = await createExtensionTestUser();
  await extension.configure({ apiKey, autoSave: false });

  const url = extension.serve(
    "/manual",
    "<!doctype html><html><head><title>Original Title</title></head><body><p>Manual</p></body></html>",
  );
  const target = await extension.openSitePage(url);
  const popup = await extension.openPopupFor(target);

  await expect(
    popup.getByRole("heading", { name: "Save to Karakeep" }),
  ).toBeVisible();
  expect((await trpc.bookmarks.getBookmarks.query({})).bookmarks).toHaveLength(
    0,
  );

  await popup.getByLabel("Title", { exact: true }).fill("Confirmed Title");
  await popup
    .getByPlaceholder("Why are you saving this?")
    .fill("Confirmed Note");
  await popup.getByRole("button", { name: "Save bookmark" }).click();

  await expect(popup.getByText("Hoarded!")).toBeVisible();
  const bookmarkId = extractBookmarkId(popup.url());
  const saved = await trpc.bookmarks.getBookmark.query({ bookmarkId });
  expect(saved.title).toBe("Confirmed Title");
  expect(saved.note).toBe("Confirmed Note");
});

it.concurrent("refuses to save non-HTTP pages", async ({ extension }) => {
  const { apiKey } = await createExtensionTestUser();
  await extension.configure({ apiKey });

  const blankPage = await extension.context.newPage();
  await blankPage.goto("about:blank");
  const popup = await extension.openPopupFor(blankPage);

  await expect(popup.getByText("Couldn't save this page")).toBeVisible();
  await expect(
    popup.getByText(
      "Only web pages (http:// and https:// links) can be saved.",
    ),
  ).toBeVisible();
});

it.concurrent("captures and uploads a SingleFile archive when client-side crawling is enabled", async ({
  extensionWithHostPermission: extension,
}) => {
  const { apiKey, trpc } = await createExtensionTestUser();
  await extension.configure({
    apiKey,
    useSingleFile: true,
    singleFileIncludeImages: false,
  });

  const marker = "CLIENT-CRAWL-MARKER-42";
  const url = extension.serve(
    "/singlefile",
    `<!doctype html><html><head><title>SingleFile Capture Test</title></head><body><h1>${marker}</h1><p>Captured locally in Chromium.</p></body></html>`,
  );
  const target = await extension.openSitePage(url);
  const popup = await extension.openPopupFor(target);

  await expect(popup.getByText("Hoarded!")).toBeVisible({ timeout: 30000 });
  const bookmarkId = extractBookmarkId(popup.url());

  const saved = await trpc.bookmarks.getBookmark.query({ bookmarkId });
  expect(saved.content.type).toBe(BookmarkTypes.LINK);
  if (saved.content.type !== BookmarkTypes.LINK) {
    throw new Error("Expected link bookmark");
  }
  expect(saved.content.precrawledArchiveAssetId).toBeTruthy();

  const assetRes = await fetch(
    `${extension.serverUrl}/api/v1/assets/${saved.content.precrawledArchiveAssetId}`,
    {
      headers: { authorization: `Bearer ${apiKey}` },
    },
  );
  expect(assetRes.status).toBe(200);
  const archiveHtml = await assetRes.text();
  expect(archiveHtml).toContain(marker);
});
