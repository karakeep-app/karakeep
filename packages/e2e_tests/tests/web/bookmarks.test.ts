import type { Page } from "playwright/test";
import { expect } from "playwright/test";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  bookmarkEditor,
  createWebTestUser,
  goto,
  it,
  reload,
  signIn,
  WORKER_TEST_TIMEOUT,
} from "../../utils/browser";
import { waitUntil } from "../../utils/general";

async function seedBookmark(page: Page) {
  const { trpc, email } = await createWebTestUser();
  await trpc.bookmarks.createBookmark.mutate({
    type: BookmarkTypes.TEXT,
    text: "A bookmark for the weekend",
  });
  await signIn(page, email);
  const bookmark = page.locator("[data-bookmark-index]");
  await expect(bookmark).toHaveCount(1);
  return bookmark;
}

it(
  "saves a link and finds it through search",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    const { trpc, email } = await createWebTestUser();
    await signIn(page, email);
    await bookmarkEditor(page).fill("http://nginx/hello.html");
    await page.getByRole("button", { name: /^Save/ }).click();
    const cards = page.locator("[data-bookmark-index]");
    await expect(cards).toHaveCount(1);

    // Crawling and search indexing happen asynchronously in the workers.
    await waitUntil(
      async () => {
        const result = await trpc.bookmarks.searchBookmarks.query({
          text: "My test title",
        });
        return result.bookmarks.some(
          (bookmark) =>
            bookmark.content.type === BookmarkTypes.LINK &&
            bookmark.content.url === "http://nginx/hello.html",
        );
      },
      "Saved bookmark is crawled and searchable",
      90000,
    );

    const search = page.getByPlaceholder(
      "Search titles, text, URLs, and tags…",
    );
    await search.fill("My test title");
    await search.press("Enter");
    await expect(page).toHaveURL(/\/dashboard\/search\?/);
    await expect(cards.filter({ hasText: "My test title" })).toBeVisible();
    await expect(cards).toHaveCount(1);
  },
);

it("redirects the old home URL to the dashboard", async ({ page }) => {
  const bookmark = await seedBookmark(page);
  // Saved links and older browser extensions still open /dashboard/bookmarks.
  await goto(page, "/dashboard/bookmarks");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(bookmark).toHaveCount(1);
});

it("favorites a bookmark and shows it in Favourites", async ({ page }) => {
  const bookmark = await seedBookmark(page);
  await bookmark.hover();
  await bookmark
    .getByRole("button", { name: "Favourite", exact: true })
    .click();
  await expect(
    bookmark.getByRole("button", { name: "Unfavourite", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Favourites/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/favourites$/);
  await expect(bookmark).toHaveText(/A bookmark for the weekend/);
  await reload(page);
  await bookmark.hover();
  await expect(
    bookmark.getByRole("button", { name: "Unfavourite", exact: true }),
  ).toBeVisible();
});

it("archives a bookmark and shows it in Archive", async ({ page }) => {
  const bookmark = await seedBookmark(page);
  await bookmark.hover();
  await bookmark.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(bookmark).toHaveCount(0);
  await page.getByRole("link", { name: "Archive", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/archive$/);
  await expect(bookmark).toHaveText(/A bookmark for the weekend/);
  await reload(page);
  await bookmark.hover();
  await expect(
    bookmark.getByRole("button", { name: "Restore", exact: true }),
  ).toBeVisible();
});

it("deletes a bookmark after confirmation", async ({ page }) => {
  const bookmark = await seedBookmark(page);
  await bookmark.locator('button[aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Delete bookmark" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(bookmark).toHaveCount(0);
  await reload(page);
  await expect(bookmarkEditor(page)).toBeVisible();
  await expect(bookmark).toHaveCount(0);
});
