import { expect } from "playwright/test";

import { getAuthHeader } from "../../utils/api";
import { createExtensionTestUser, it } from "../../utils/extension";

it.concurrent("configures the server address, signs in with password, and signs out", async ({
  extension,
}) => {
  const { email } = await createExtensionTestUser();

  const page = await extension.openPage("/");
  await expect(page).toHaveURL(/#\/signin$/);
  await expect(page.getByTitle("Change server")).toContainText(
    "cloud.karakeep.com",
  );

  // Navigate to the server page, check validation, and save the test server + a custom header.
  await page.getByTitle("Change server").click();
  await expect(page).toHaveURL(/#\/server$/);

  const addressInput = page.getByLabel("Server address", { exact: true });
  await addressInput.fill("ftp://invalid.example");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Server address must start with http:// or https://"),
  ).toBeVisible();

  await addressInput.fill(`${extension.serverUrl}/`);
  await page.getByLabel("Header name", { exact: true }).fill("X-Test-Header");
  await page.getByLabel("Header value", { exact: true }).fill("test-value");
  await page.getByRole("button", { name: "Add header", exact: true }).click();
  await expect(page.getByText("X-Test-Header")).toBeVisible();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/#\/signin$/);
  await expect(page.getByTitle("Change server")).toContainText(
    extension.serverUrl.replace(/^https?:\/\//, ""),
  );
  await expect
    .poll(async () => (await extension.getSettings())?.customHeaders)
    .toEqual({ "X-Test-Header": "test-value" });

  // Reopen the server page to verify the custom header persisted, then remove it
  // before talking directly to Karakeep (whose CORS allow-list only accepts standard headers).
  await page.getByTitle("Change server").click();
  await expect(page).toHaveURL(/#\/server$/);
  await expect(page.getByText("X-Test-Header")).toBeVisible();
  await page
    .getByRole("button", { name: "Remove X-Test-Header", exact: true })
    .click();
  await expect(page.getByText("X-Test-Header")).not.toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/#\/signin$/);
  await expect
    .poll(async () => (await extension.getSettings())?.customHeaders)
    .toEqual({});

  // Rejects an incorrect password.
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("wrong-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Incorrect email or password.")).toBeVisible({
    timeout: 30000,
  });

  // Signs in with valid credentials and lands on Settings.
  await page.getByLabel("Password", { exact: true }).fill("test1234");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/#\/options$/, { timeout: 30000 });
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText(extension.serverUrl)).toBeVisible();

  const stored = await extension.getSettings();
  expect(stored?.address).toBe(extension.serverUrl);
  expect(stored?.apiKey).toBeTruthy();
  expect(stored?.apiKeyId).toBeTruthy();

  // Signing out clears stored credentials and revokes the issued API key.
  const issuedKey = stored!.apiKey!;
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/#\/signin$/);

  await expect
    .poll(async () => (await extension.getSettings())?.apiKey)
    .toBe("");
  await expect
    .poll(async () => {
      const res = await fetch(`${extension.serverUrl}/api/v1/bookmarks`, {
        headers: getAuthHeader(issuedKey),
      });
      return res.status;
    })
    .toBe(401);
});

it.concurrent("signs in with an API key after rejecting an invalid one", async ({
  extension,
}) => {
  const { apiKey, email } = await createExtensionTestUser();
  await extension.configure({ apiKey: "" });

  const page = await extension.openPage("/signin");
  await page
    .getByRole("button", { name: "Use an API key instead", exact: true })
    .click();

  const apiKeyInput = page.getByLabel("API key", { exact: true });
  await apiKeyInput.fill("ak2_invalid_key_value");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("That API key isn't valid.")).toBeVisible();

  await apiKeyInput.fill(apiKey);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/#\/options$/);
  await expect(page.getByText(email)).toBeVisible();

  const stored = await extension.getSettings();
  expect(stored?.apiKey).toBe(apiKey);
});
