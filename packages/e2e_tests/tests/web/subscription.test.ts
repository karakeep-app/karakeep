import type { Page } from "playwright/test";
import { chromium, expect } from "playwright/test";
import { inject, it as base } from "vitest";

import { REFERRAL_COOKIE_NAME } from "@karakeep/shared/types/referrals";

import {
  createWebTestUser,
  goto,
  it as defaultIt,
  reload,
  signIn,
  waitForHydration,
} from "../../utils/browser";
import {
  buildStripeEvent,
  getStripeCustomerId,
  getStripeRequests,
  maturePendingReferral,
  sendStripeWebhook,
  setCustomerSubscriptions,
  setMockInvoice,
  STRIPE_MONTHLY_PRICE_ID,
  STRIPE_YEARLY_PRICE_ID,
} from "../../utils/stripe";
import { getTrpcClient } from "../../utils/trpc";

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

    // Verify the UI actually sent the selected yearly billing period to Stripe.
    const customerId = await getStripeCustomerId(stripeProxyPort, { userId });
    const checkoutRequests = await getStripeRequests(stripeProxyPort, {
      customer: customerId,
      path: "/v1/checkout/sessions",
      method: "POST",
    });
    expect(checkoutRequests).toHaveLength(1);
    expect(checkoutRequests[0].form["line_items[0][price]"]).toBe(
      STRIPE_YEARLY_PRICE_ID,
    );

    // Returning without completing checkout keeps the user on Free tier even
    // after SubscriptionSettings triggers syncWithStripe on mount.
    await goto(page, "/settings/subscription?canceled=true");
    await expect(page.getByText("Free", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Subscribe now", exact: true }),
    ).toBeVisible();

    // Simulate checkout completion via signed Stripe webhook.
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

billingIt(
  "displays referral link for paid subscribers, attributes browser signups via /r/<code>, and updates earned months",
  async ({ page }) => {
    const billingPort = inject("karakeepBillingPort");
    const stripeProxyPort = inject("stripeProxyPort");

    // 1. Free user sees the paid-plan prompt instead of a referral link.
    const { trpc: referrerTrpc, email: referrerEmail } =
      await createWebTestUser(billingPort);
    const { id: referrerId } = await referrerTrpc.users.whoami.query();
    await signIn(page, referrerEmail);

    await goto(page, "/settings/subscription");
    await expect(
      page.getByRole("heading", { name: "Refer a friend", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Subscribe to the Paid plan to get your referral link and earn free months.",
      ),
    ).toBeVisible();
    await expect(page.locator("#referral-share-url")).toHaveCount(0);

    // 2. Promote referrer to paid Stripe subscriber -> sees referral link & 0/0 stats.
    await referrerTrpc.subscriptions.createCheckoutSession.mutate({
      billingPeriod: "monthly",
    });
    const referrerCustomerId = await getStripeCustomerId(stripeProxyPort, {
      userId: referrerId,
    });
    const nowSec = Math.floor(Date.now() / 1000);
    const referrerSubId = `sub_web_referrer_${referrerId}`;
    await setCustomerSubscriptions(stripeProxyPort, referrerCustomerId, [
      {
        id: referrerSubId,
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: nowSec,
        current_period_end: nowSec + 30 * 24 * 60 * 60,
      },
    ]);
    expect(
      (
        await sendStripeWebhook(
          billingPort,
          buildStripeEvent("checkout.session.completed", {
            id: `cs_web_ref_${referrerId}`,
            customer: referrerCustomerId,
          }),
        )
      ).status,
    ).toBe(200);

    await reload(page);
    const shareUrlInput = page.locator("#referral-share-url");
    await expect(shareUrlInput).toBeVisible();
    const shareUrl = await shareUrlInput.inputValue();
    expect(shareUrl).toMatch(
      new RegExp(`^http://localhost:${billingPort}/r/[A-Z0-9]+$`),
    );
    const referralCode = shareUrl.split("/r/")[1];

    const earnedCard = page
      .getByText("Free months earned", { exact: true })
      .locator("..");
    const pendingCard = page
      .getByText("Pending", { exact: true })
      .locator("..");
    await expect(earnedCard).toContainText("0");
    await expect(pendingCard).toContainText("0");

    // 3. In a clean browser context, verify nonexistent code sets no cookie or banner.
    const browser = page.context().browser()!;
    const guestContext = await browser.newContext({
      baseURL: `http://localhost:${billingPort}`,
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
    });
    try {
      const guestPage = await guestContext.newPage();
      guestPage.setDefaultTimeout(10000);

      await guestPage.goto("/r/INVALIDCODE");
      await expect(guestPage).toHaveURL(/\/signup$/);
      await expect(
        guestPage.getByText("You were referred by a friend."),
      ).toHaveCount(0);
      expect(
        (await guestContext.cookies()).find(
          (c) => c.name === REFERRAL_COOKIE_NAME,
        ),
      ).toBeUndefined();

      // 4. Visiting the valid /r/<code> redirects via /continue to /signup,
      // sets karakeep_ref cookie, and shows the referral banner.
      await guestPage.goto(`/r/${referralCode}`);
      await expect(guestPage).toHaveURL(/\/signup$/);
      await expect(
        guestPage.getByText("You were referred by a friend."),
      ).toBeVisible();
      const refCookie = (await guestContext.cookies()).find(
        (c) => c.name === REFERRAL_COOKIE_NAME,
      );
      expect(refCookie?.value).toBe(referralCode);

      // 5. Completing sign up attributes the referral and clears karakeep_ref.
      // /r/<code> -> /continue -> /signup is a full page load, so wait for
      // React to hydrate the form before filling controlled inputs.
      const fullNameInput = guestPage.getByLabel("Full name", { exact: true });
      await waitForHydration(fullNameInput);
      const random = Math.random().toString(36).substring(2, 10);
      const referredEmail = `webreferred-${random}@example.com`;
      await fullNameInput.fill("Friend");
      await guestPage.getByLabel("Email", { exact: true }).fill(referredEmail);
      await guestPage.getByLabel("Password", { exact: true }).fill("test1234");
      await guestPage
        .getByLabel("Confirm password", { exact: true })
        .fill("test1234");
      await guestPage
        .getByRole("button", { name: "Sign up", exact: true })
        .click();
      await expect(guestPage).toHaveURL(/\/dashboard$/, { timeout: 30000 });

      expect(
        (await guestContext.cookies()).find(
          (c) => c.name === REFERRAL_COOKIE_NAME,
        ),
      ).toBeUndefined();

      // 6. Referred user subscribes & pays -> referrer sees Pending: 1.
      const anonTrpc = getTrpcClient(undefined, billingPort.toString());
      const { key: referredKey } = await anonTrpc.apiKeys.exchange.mutate({
        email: referredEmail,
        password: "test1234",
        keyName: "web-referred-key",
      });
      const referredTrpc = getTrpcClient(referredKey, billingPort.toString());
      const { id: referredUserId } = await referredTrpc.users.whoami.query();

      await referredTrpc.subscriptions.createCheckoutSession.mutate({
        billingPeriod: "monthly",
      });
      const referredCustomerId = await getStripeCustomerId(stripeProxyPort, {
        userId: referredUserId,
      });
      const referredSubId = `sub_web_referred_${referredUserId}`;
      const referredInvoiceId = `in_web_referred_${referredUserId}`;
      await setCustomerSubscriptions(stripeProxyPort, referredCustomerId, [
        {
          id: referredSubId,
          status: "active",
          cancel_at_period_end: false,
          priceId: STRIPE_MONTHLY_PRICE_ID,
          current_period_start: nowSec,
          current_period_end: nowSec + 30 * 24 * 60 * 60,
        },
      ]);
      await setMockInvoice(stripeProxyPort, referredInvoiceId, {
        status: "paid",
        amount_paid: 400,
        payment_intent: `pi_web_referred_${referredUserId}`,
        refunded: false,
      });
      expect(
        (
          await sendStripeWebhook(
            billingPort,
            buildStripeEvent("invoice.paid", {
              id: referredInvoiceId,
              object: "invoice",
              customer: referredCustomerId,
              amount_paid: 400,
              status: "paid",
              parent: {
                type: "subscription_details",
                subscription_details: {
                  subscription: referredSubId,
                },
              },
            }),
          )
        ).status,
      ).toBe(200);

      await reload(page);
      await expect(pendingCard).toContainText("1");
      await expect(earnedCard).toContainText("0");

      // 7. Mature the referral -> worker applies reward -> UI shows 1 free month earned.
      maturePendingReferral(referredUserId);
      await expect
        .poll(
          async () =>
            (await referrerTrpc.referrals.getOverview.query()).freeMonthsEarned,
          { timeout: 15000 },
        )
        .toBe(1);

      await reload(page);
      await expect(earnedCard).toContainText("1");
      await expect(pendingCard).toContainText("0");
    } finally {
      await guestContext.close();
    }

    // 8. Once the referrer cancels their subscription, their code no longer
    // sets the referral cookie or shows the banner on /signup.
    await setCustomerSubscriptions(stripeProxyPort, referrerCustomerId, [
      {
        id: referrerSubId,
        status: "canceled",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: nowSec,
        current_period_end: nowSec + 30 * 24 * 60 * 60,
      },
    ]);
    expect(
      (
        await sendStripeWebhook(
          billingPort,
          buildStripeEvent("customer.subscription.deleted", {
            id: referrerSubId,
            customer: referrerCustomerId,
          }),
        )
      ).status,
    ).toBe(200);

    const postCancelContext = await browser.newContext({
      baseURL: `http://localhost:${billingPort}`,
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
    });
    try {
      const postCancelPage = await postCancelContext.newPage();
      postCancelPage.setDefaultTimeout(10000);
      await postCancelPage.goto(`/r/${referralCode}`);
      await expect(postCancelPage).toHaveURL(/\/signup$/);
      await expect(
        postCancelPage.getByText("You were referred by a friend."),
      ).toHaveCount(0);
      expect(
        (await postCancelContext.cookies()).find(
          (c) => c.name === REFERRAL_COOKIE_NAME,
        ),
      ).toBeUndefined();
    } finally {
      await postCancelContext.close();
    }
  },
);
