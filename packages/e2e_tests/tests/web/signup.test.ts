import { randomUUID } from "node:crypto";
import { expect } from "playwright/test";

import { bookmarkEditor, goto, it, reload, signIn } from "../../utils/browser";

it("signs up, sees the onboarding slides once and can sign back in", async ({
  page,
}) => {
  const email = `signup-${randomUUID()}@example.com`;
  await goto(page, "/signin");
  await page.getByRole("link", { name: "Sign up", exact: true }).click();
  await page.getByLabel("Full name", { exact: true }).fill("Signup Test User");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("test1234");
  await page.getByLabel("Confirm password", { exact: true }).fill("test1234");
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const slides = page.getByRole("dialog", { name: "How Karakeep works" });
  await expect(
    slides.getByRole("heading", { name: "Keep what you find" }),
  ).toBeVisible();
  await slides.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(slides.getByText("Page 2 of 5", { exact: true })).toBeAttached();
  await slides.getByRole("button", { name: "Close", exact: true }).click();
  await expect(bookmarkEditor(page)).toBeVisible();
  await reload(page);
  await expect(bookmarkEditor(page)).toBeVisible();

  // Remove the automatic signup session to verify the saved credentials.
  await page.context().clearCookies();
  await signIn(page, email);
  await expect(bookmarkEditor(page)).toBeVisible();
});
