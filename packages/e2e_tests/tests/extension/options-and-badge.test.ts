import type { Page } from "playwright/test";
import { expect } from "playwright/test";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { createExtensionTestUser, it } from "../../utils/extension";

function switchForRow(page: Page, label: string) {
  return page
    .locator("div")
    .filter({ has: page.getByText(label, { exact: true }) })
    .filter({ has: page.getByRole("switch") })
    .last()
    .getByRole("switch");
}

it.concurrent("persists saving, badge, and theme options from the settings page", async ({
  extension,
}) => {
  const { apiKey, email } = await createExtensionTestUser();
  await extension.configure({ apiKey });

  const page = await extension.openPage("/options");
  await expect(page.getByText(email)).toBeVisible();

  const autoSaveSwitch = switchForRow(page, "Auto-save on open");
  await expect(autoSaveSwitch).toHaveAttribute("aria-checked", "true");
  await autoSaveSwitch.click();
  await expect(autoSaveSwitch).toHaveAttribute("aria-checked", "false");

  const badgeSwitch = switchForRow(page, "Show badge on saved pages");
  await expect(badgeSwitch).toHaveAttribute("aria-checked", "false");
  await badgeSwitch.click();
  await expect(badgeSwitch).toHaveAttribute("aria-checked", "true");

  const cacheSwitch = switchForRow(page, "Cache badge status");
  await expect(cacheSwitch).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Cache duration")).toBeVisible();
  await cacheSwitch.click();
  await expect(cacheSwitch).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("Cache duration")).not.toBeVisible();

  await page.getByRole("button", { name: "Dark mode", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);

  await page.getByRole("button", { name: "Light mode", exact: true }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);

  await expect
    .poll(() => extension.getSettings())
    .toMatchObject({
      autoSave: false,
      showCountBadge: true,
      useBadgeCache: false,
      theme: "light",
    });
});

it.concurrent("updates the toolbar badge when saving, deleting, and revisiting saved pages", async ({
  extension,
}) => {
  const { apiKey, trpc } = await createExtensionTestUser();
  await extension.configure({
    apiKey,
    showCountBadge: true,
    useBadgeCache: true,
  });

  const unsavedUrl = extension.serve(
    "/badge-flow",
    "<!doctype html><html><head><title>Badge Flow</title></head><body><p>Badge</p></body></html>",
  );
  const target = await extension.openSitePage(unsavedUrl);
  await expect.poll(() => extension.getBadgeText(unsavedUrl)).toBe("");

  // Saving the page sets the saved-page badge indicator (" ").
  const popup = await extension.openPopupFor(target);
  await expect(popup.getByText("Hoarded!")).toBeVisible();
  await expect.poll(() => extension.getBadgeText(unsavedUrl)).toBe(" ");

  // Deleting the bookmark clears the badge again.
  await popup.getByRole("button", { name: "Delete bookmark" }).click();
  await expect(popup.getByText("Bookmark deleted")).toBeVisible();
  await expect.poll(() => extension.getBadgeText(unsavedUrl)).toBe("");

  // Opening a page that is already bookmarked sets the badge automatically.
  const preSavedUrl = extension.serve(
    "/already-saved",
    "<!doctype html><html><head><title>Already Saved</title></head><body><p>Saved</p></body></html>",
  );
  await trpc.bookmarks.createBookmark.mutate({
    type: BookmarkTypes.LINK,
    url: preSavedUrl,
  });
  await extension.openSitePage(preSavedUrl);
  await expect.poll(() => extension.getBadgeText(preSavedUrl)).toBe(" ");
});
