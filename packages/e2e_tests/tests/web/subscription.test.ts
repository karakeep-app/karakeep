import type { Page } from "playwright/test";
import { chromium, expect } from "playwright/test";
import { inject, it as base } from "vitest";

import {
  createWebTestUser,
  goto,
  it as defaultIt,
  reload,
  signIn,
} from "../../utils/browser";
import {
  buildStripeEvent,
  getStripeCustomerId,
  sendStripeWebhook,
  setCustomerSubscriptions,
  STRIPE_MONTHLY_PRICE_ID,
} from "../../utils/stripe";

const billingIt = base.extend<{ page: Page }>({
  // Vitest requires destructuring, even when no other fixtures are needed.
  // oxlint-disable-next-line no-empty-pattern
  page: async ({}, use) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        baseURL: `http://localhost:${inject("karakeepBillingPort")}`,
        viewport: { width: 1440, height: 900 },
        locale: "en-US",
      });
      page.setDefaultTimeout(10000);
      await use(page);
    } finally {
      await browser.close();
    }
  },
});

defaultIt(
  "hides the subscription settings page when Stripe is not configured",
  async ({ page }) => {
    const { email } = await createWebTestUser();
    await signIn(page, email);

    await goto(page, "/settings/info");
    await expect(
      page.getByRole("link", { name: "Subscription", exact: true }),
    ).toHaveCount(0);

    await goto(page, "/settings/subscription");
    await expect(page).toHaveURL(/\/settings\/info$/);
  },
);

billingIt(
  "shows pricing, starts checkout, syncs subscription states, and opens billing portal",
  async ({ page }) => {
    const billingPort = inject("karakeepBillingPort");
    const stripeProxyPort = inject("stripeProxyPort");

    const { trpc, email } = await createWebTestUser(billingPort);
    const { id: userId } = await trpc.users.whoami.query();
    await signIn(page, email);

    // Navigate via Settings sidebar to Subscription settings.
    await goto(page, "/settings/info");
    const subLink = page.getByRole("link", {
      name: "Subscription",
      exact: true,
    });
    await expect(subLink).toBeVisible();
    await subLink.click();
    await expect(page).toHaveURL(/\/settings\/subscription$/);

    // Free plan badge, monthly/yearly prices, and free quotas are displayed.
    await expect(page.getByText("Free", { exact: true })).toBeVisible();
    await expect(page.getByText("4 USD", { exact: true })).toBeVisible();
    await expect(page.getByText("/month", { exact: true })).toBeVisible();
    await expect(page.getByText("0 / 2", { exact: true })).toBeVisible();
    await expect(page.getByText("0 B / 1 KB", { exact: true })).toBeVisible();

    // Switching to yearly shows yearly price and savings badge.
    await page.getByRole("button", { name: /Yearly/ }).click();
    await expect(page.getByText("40 USD", { exact: true })).toBeVisible();
    await expect(page.getByText("/year", { exact: true })).toBeVisible();
    await expect(page.getByText("Save 17%", { exact: true })).toBeVisible();

    // Intercept external navigation to Stripe Checkout so the browser doesn't
    // make outbound network requests.
    let checkoutRedirectUrl: string | null = null;
    await page.route(/^https:\/\/.*/, async (route) => {
      checkoutRedirectUrl = route.request().url();
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>Mock Stripe External Page</h1></body></html>",
      });
    });

    await page
      .getByRole("button", { name: "Subscribe now", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Mock Stripe External Page" }),
    ).toBeVisible();
    expect(checkoutRedirectUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    // Returning without completing checkout keeps the user on Free tier even
    // after SubscriptionSettings triggers syncWithStripe on mount.
    await goto(page, "/settings/subscription?canceled=true");
    await expect(page.getByText("Free", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Subscribe now", exact: true }),
    ).toBeVisible();

    // Simulate checkout completion via signed Stripe webhook.
    const customerId = await getStripeCustomerId(stripeProxyPort, { userId });
    const periodStart = 1767225600; // Jan 1, 2026
    const periodEnd = 1769904000; // Feb 1, 2026
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_web_e2e",
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    const promotedRes = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("checkout.session.completed", {
        id: "cs_web_complete",
        customer: customerId,
      }),
    );
    expect(promotedRes.status).toBe(200);

    // Paid plan UI: Paid badge, billing period, Manage billing, Unlimited usage.
    await reload(page);
    await expect(page.getByText("Paid", { exact: true })).toBeVisible();
    await expect(page.getByText("Billing period")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Manage billing", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Unlimited usage")).toHaveCount(2);

    // Clicking "Manage billing" redirects to the Stripe Billing Portal URL.
    let portalRedirectUrl: string | null = null;
    await page.unroute(/^https:\/\/.*/);
    await page.route(/^https:\/\/.*/, async (route) => {
      portalRedirectUrl = route.request().url();
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>Mock Stripe Billing Portal</h1></body></html>",
      });
    });

    await page
      .getByRole("button", { name: "Manage billing", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Mock Stripe Billing Portal" }),
    ).toBeVisible();
    expect(portalRedirectUrl).toMatch(/^https:\/\//);

    // Scheduled cancellation shows the cancellation notice on the settings page.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_web_e2e",
        status: "active",
        cancel_at_period_end: true,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    expect(
      (
        await sendStripeWebhook(
          billingPort,
          buildStripeEvent("customer.subscription.updated", {
            id: "sub_web_e2e",
            customer: customerId,
          }),
        )
      ).status,
    ).toBe(200);

    await goto(page, "/settings/subscription");
    await expect(page.getByText("Paid", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/Your subscription is cancelled and will end on/),
    ).toBeVisible();

    // Failed payment (past_due) shows warning alert and Update payment method CTA.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_web_e2e",
        status: "past_due",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    expect(
      (
        await sendStripeWebhook(
          billingPort,
          buildStripeEvent("invoice.payment_failed", {
            id: "in_web_failed",
            customer: customerId,
          }),
        )
      ).status,
    ).toBe(200);

    await reload(page);
    await expect(
      page.getByText("Payment failed", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Your last payment failed")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Update payment method", exact: true }),
    ).toBeVisible();

    // Subscription deletion demotes back to Free with free-tier quotas.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_web_e2e",
        status: "canceled",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    expect(
      (
        await sendStripeWebhook(
          billingPort,
          buildStripeEvent("customer.subscription.deleted", {
            id: "sub_web_e2e",
            customer: customerId,
          }),
        )
      ).status,
    ).toBe(200);

    await reload(page);
    await expect(page.getByText("Free", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Subscribe now", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("0 / 2", { exact: true })).toBeVisible();
    await expect(page.getByText("0 B / 1 KB", { exact: true })).toBeVisible();
  },
);
