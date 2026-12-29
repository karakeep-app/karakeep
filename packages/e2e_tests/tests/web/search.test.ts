import type { Page } from "playwright/test";
import { expect } from "playwright/test";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  bookmarkCards,
  createWebTestUser,
  goto,
  it,
  reload,
  signIn,
  WORKER_TEST_TIMEOUT,
} from "../../utils/browser";
import { waitUntil } from "../../utils/general";

// Every seeded bookmark starts with a unique marker word, so that the
// results of a search can be compared as a set of markers.
const MARKERS = ["Quokka", "Pelican", "Narwhal", "Axolotl"] as const;
type Marker = (typeof MARKERS)[number];

/**
 * Seeds four bookmarks that differ in exactly the attributes the query
 * language filters on:
 * - Quokka: favourited, tagged "urgent"
 * - Pelican: archived, tagged "work in progress"
 * - Narwhal: in the "Weekend reading" list
 * - Axolotl: none of the above
 */
async function seedSearchableBookmarks(page: Page) {
  const { trpc, email } = await createWebTestUser();

  const quokka = await trpc.bookmarks.createBookmark.mutate({
    type: BookmarkTypes.TEXT,
    text: "Quokka sightings on the island",
    favourited: true,
  });
  await trpc.bookmarks.updateTags.mutate({
    bookmarkId: quokka.id,
    attach: [{ tagName: "urgent" }],
    detach: [],
  });
  const pelican = await trpc.bookmarks.createBookmark.mutate({
    type: BookmarkTypes.TEXT,
    text: "Pelican migration notes",
    archived: true,
  });
  await trpc.bookmarks.updateTags.mutate({
    bookmarkId: pelican.id,
    attach: [{ tagName: "work in progress" }],
    detach: [],
  });
  const narwhal = await trpc.bookmarks.createBookmark.mutate({
    type: BookmarkTypes.TEXT,
    text: "Narwhal tusks explained",
  });
  const list = await trpc.lists.create.mutate({
    name: "Weekend reading",
    icon: "📚",
  });
  await trpc.lists.addToList.mutate({
    listId: list.id,
    bookmarkId: narwhal.id,
  });
  await trpc.bookmarks.createBookmark.mutate({
    type: BookmarkTypes.TEXT,
    text: "Axolotl care guide",
  });

  // Qualifiers are resolved against the database, but the matching ids are
  // still fetched through the search index, so every bookmark has to be
  // indexed before any query (even a qualifier-only one) can find it.
  await waitUntil(
    async () => {
      const result = await trpc.bookmarks.searchBookmarks.query({ text: "" });
      return result.bookmarks.length === MARKERS.length;
    },
    "All seeded bookmarks are indexed",
    90000,
  );

  await signIn(page, email);
  return { trpc, list };
}

async function search(page: Page, query: string) {
  const input = page.getByPlaceholder("Search titles, text, URLs, and tags…");
  await input.fill(query);
  await input.press("Enter");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("q"))
    .toBe(query);
  await expect(page).toHaveURL(/\/dashboard\/search\?/);
}

async function expectResults(page: Page, expected: Marker[]) {
  const cards = bookmarkCards(page);
  if (expected.length === 0) {
    await expect(
      page.getByRole("heading", { name: "No matches", exact: true }),
    ).toBeVisible();
    await expect(cards).toHaveCount(0);
    return;
  }
  // The previous query's results stay on screen until the new ones arrive,
  // so poll until the set of shown bookmarks matches exactly.
  await expect
    .poll(async () => {
      const texts = await cards.allInnerTexts();
      return texts
        .map((text) => MARKERS.find((marker) => text.includes(marker)) ?? text)
        .sort();
    })
    .toEqual([...expected].sort());
}

it(
  "filters favourites with is:fav and its negation",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    await seedSearchableBookmarks(page);
    await search(page, "is:fav");
    await expectResults(page, ["Quokka"]);
    await search(page, "-is:fav");
    await expectResults(page, ["Pelican", "Narwhal", "Axolotl"]);

    // The query lives in the URL, so it survives a reload.
    await reload(page);
    await expectResults(page, ["Pelican", "Narwhal", "Axolotl"]);
  },
);

it(
  "filters archived bookmarks with is:archived and !is:archived",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    await seedSearchableBookmarks(page);
    await search(page, "is:archived");
    await expectResults(page, ["Pelican"]);
    await search(page, "!is:archived");
    await expectResults(page, ["Quokka", "Narwhal", "Axolotl"]);
  },
);

it(
  "filters by tag with # and tag: and by list with list:",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    await seedSearchableBookmarks(page);
    await search(page, "#urgent");
    await expectResults(page, ["Quokka"]);
    await search(page, 'tag:"work in progress"');
    await expectResults(page, ["Pelican"]);
    await search(page, "-#urgent");
    await expectResults(page, ["Pelican", "Narwhal", "Axolotl"]);
    await search(page, 'list:"Weekend reading"');
    await expectResults(page, ["Narwhal"]);
    await search(page, "#doesnotexist");
    await expectResults(page, []);
  },
);

it(
  "combines qualifiers with boolean logic and free text",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    await seedSearchableBookmarks(page);
    await search(page, 'is:fav or list:"Weekend reading"');
    await expectResults(page, ["Quokka", "Narwhal"]);
    await search(page, "-is:archived -is:inlist -#urgent");
    await expectResults(page, ["Axolotl"]);
    await search(page, "is:fav is:archived");
    await expectResults(page, []);
    await search(page, "migration is:archived");
    await expectResults(page, ["Pelican"]);
    await search(page, "migration -is:archived");
    await expectResults(page, []);
  },
);

it(
  "keeps each grid search scoped until the chip is removed",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    const { list, trpc } = await seedSearchableBookmarks(page);
    const feed = await trpc.feeds.create.mutate({
      name: "Reading feed",
      url: "https://example.com/feed.xml",
      enabled: false,
    });
    const { tags } = await trpc.tags.list.query({});
    const urgent = tags.find((tag) => tag.name === "urgent")!;
    const grids: { path: string; name: string; expected: Marker[] }[] = [
      { path: `lists/${list.id}`, name: list.name, expected: ["Narwhal"] },
      { path: `tags/${urgent.id}`, name: urgent.name, expected: ["Quokka"] },
      { path: "favourites", name: "Favourites", expected: ["Quokka"] },
      { path: "archive", name: "Archive", expected: ["Pelican"] },
      { path: `feeds/${feed.id}`, name: feed.name, expected: [] },
    ];

    for (const { path, name, expected } of grids) {
      await goto(page, `/dashboard/${path}`);
      const input = page.getByRole("combobox", { name: `Search in ${name}` });
      await input.fill("is:text");
      await input.press("Enter");
      await expect(page).toHaveURL(/\/dashboard\/search\?/);
      await expectResults(page, expected);

      await reload(page);
      await expect(input).toHaveValue("is:text");
      await expectResults(page, expected);
      await page.getByRole("button", { name: "Search all bookmarks" }).click();
      await expectResults(page, [...MARKERS]);
      await page.goBack();
      await expect(page).toHaveURL(`/dashboard/${path}`);
      await expect(input).toHaveValue("");
    }

    // Navigating home resets the scope and includes archived bookmarks.
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await expect(page).toHaveURL("/dashboard");
    await search(page, "migration");
    await expectResults(page, ["Pelican"]);
  },
);

it(
  "removes results when the bookmark leaves the searched list or tag",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    const { list, trpc } = await seedSearchableBookmarks(page);
    const { tags } = await trpc.tags.list.query({});
    const urgent = tags.find((tag) => tag.name === "urgent")!;
    const menu = bookmarkCards(page).locator('button[aria-haspopup="menu"]');
    const dialog = page.getByRole("dialog");

    await goto(page, `/dashboard/search?q=is:text&listId=${list.id}`);
    await expectResults(page, ["Narwhal"]);
    await menu.click();
    await page.getByRole("menuitem", { name: "Manage lists" }).click();
    await dialog.getByRole("option", { name: /Weekend reading/ }).click();
    await expectResults(page, []);

    await goto(page, `/dashboard/search?q=is:text&tagId=${urgent.id}`);
    await expectResults(page, ["Quokka"]);
    await menu.click();
    await page.getByRole("menuitem", { name: "Edit tags" }).click();
    await dialog.getByRole("button", { name: "Remove urgent" }).click();
    await expectResults(page, []);
  },
);

it(
  "opens a saved Archive search even when archived bookmarks are hidden",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    const { trpc } = await seedSearchableBookmarks(page);
    await trpc.users.updateSettings.mutate({ archiveDisplayBehaviour: "hide" });
    await goto(page, "/dashboard/search?q=is:text&scope=archive");
    await expectResults(page, ["Pelican"]);
    await page
      .locator("header")
      .getByRole("button", { name: "Save", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByPlaceholder("List name").fill("Archived notes");
    await dialog.getByRole("button", { name: "Create list" }).click();
    await expect(page).toHaveURL(/\/dashboard\/lists\//);
    await expectResults(page, ["Pelican"]);
    await expect(page.getByText("1 bookmark", { exact: true })).toBeVisible();
  },
);

it(
  "only offers to save a tag scope when its name identifies one tag",
  { timeout: WORKER_TEST_TIMEOUT },
  async ({ page }) => {
    const { trpc } = await seedSearchableBookmarks(page);
    const { tags } = await trpc.tags.list.query({});
    const urgent = tags.find((tag) => tag.name === "urgent")!;
    await goto(page, `/dashboard/tags/${urgent.id}`);
    const input = page.getByRole("combobox", { name: "Search in urgent" });
    const save = page
      .locator("header")
      .getByRole("button", { name: "Save", exact: true });
    await input.fill("is:text");
    await expect(page).toHaveURL(/\/dashboard\/search\?/);
    await expect(save).toBeVisible();

    await trpc.tags.create.mutate({ name: "Urgent" });
    await reload(page);
    await expect(input).toHaveValue("is:text");
    await expectResults(page, ["Quokka"]);
    await expect(save).toBeHidden();
  },
);
