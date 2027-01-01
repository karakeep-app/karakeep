import { describe, expect, inject, it } from "vitest";

import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { createTestUser } from "../../utils/api";
import { createTestPdfFileWithText } from "../../utils/assets";
import {
  buildStripeEvent,
  FREE_QUOTA_ASSET_SIZE_BYTES,
  FREE_QUOTA_BOOKMARK_LIMIT,
  getStripeCustomerId,
  getStripeRequests,
  sendStripeWebhook,
  setCustomerSubscriptions,
  signStripeWebhookPayload,
  STRIPE_MONTHLY_PRICE_ID,
  STRIPE_YEARLY_PRICE_ID,
} from "../../utils/stripe";
import { getTrpcClient } from "../../utils/trpc";

async function uploadAssetRaw(apiKey: string, port: number, file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return fetch(`http://localhost:${port}/api/v1/assets`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
    },
    body: formData,
  });
}

describe("Stripe Billing E2E Tests", () => {
  const defaultPort = inject("karakeepPort");
  const billingPort = inject("karakeepBillingPort");
  const stripeProxyPort = inject("stripeProxyPort");
  const billingAdminApiKey = inject("billingAdminApiKey");

  async function createBillingUser() {
    const apiKey = await createTestUser(undefined, billingPort.toString());
    const trpc = getTrpcClient(apiKey, billingPort.toString());
    const user = await trpc.users.whoami.query();
    return { apiKey, trpc, user };
  }

  it("keeps Stripe disabled on the default web instance", async () => {
    const apiKey = await createTestUser(undefined, defaultPort.toString());
    const trpc = getTrpcClient(apiKey, defaultPort.toString());

    await expect(
      trpc.subscriptions.getSubscriptionPrice.query(),
    ).rejects.toThrow(/Stripe is not configured/);

    const webhookRes = await sendStripeWebhook(
      defaultPort,
      buildStripeEvent("checkout.session.completed", {
        id: "cs_test_disabled",
        customer: "cus_disabled",
      }),
    );
    expect(webhookRes.status).toBe(400);
    expect(await webhookRes.json()).toEqual({
      error: "Stripe is not configured",
    });
  });

  it("retrieves monthly and yearly subscription prices via stripe-mock", async () => {
    const { trpc } = await createBillingUser();

    const prices = await trpc.subscriptions.getSubscriptionPrice.query();
    expect(prices).toEqual({
      monthly: {
        priceId: STRIPE_MONTHLY_PRICE_ID,
        currency: "usd",
        amount: 400,
      },
      yearly: {
        priceId: STRIPE_YEARLY_PRICE_ID,
        currency: "usd",
        amount: 4000,
      },
    });
  });

  it("creates checkout sessions for monthly and yearly plans while reusing the Stripe customer", async () => {
    const { trpc, user } = await createBillingUser();

    // Portal session fails before a Stripe customer exists.
    await expect(
      trpc.subscriptions.createPortalSession.mutate(),
    ).rejects.toThrow(/No Stripe customer found/);

    const monthlySession =
      await trpc.subscriptions.createCheckoutSession.mutate({
        billingPeriod: "monthly",
      });
    expect(monthlySession.sessionId).toMatch(/^cs_/);
    expect(monthlySession.url).toMatch(/^https?:\/\//);

    const customerId = await getStripeCustomerId(stripeProxyPort, {
      userId: user.id,
    });
    expect(customerId).toMatch(/^cus_/);

    const yearlySession = await trpc.subscriptions.createCheckoutSession.mutate(
      {
        billingPeriod: "yearly",
      },
    );
    expect(yearlySession.sessionId).toMatch(/^cs_/);
    expect(yearlySession.url).toMatch(/^https?:\/\//);

    const customerRequests = await getStripeRequests(stripeProxyPort, {
      customer: customerId,
      path: "/v1/customers",
      method: "POST",
    });
    expect(customerRequests).toHaveLength(1);
    expect(customerRequests[0].form.email).toBe(user.email);
    expect(customerRequests[0].form["metadata[userId]"]).toBe(user.id);

    const checkoutRequests = await getStripeRequests(stripeProxyPort, {
      customer: customerId,
      path: "/v1/checkout/sessions",
      method: "POST",
    });
    expect(checkoutRequests).toHaveLength(2);
    expect(checkoutRequests[0].form["line_items[0][price]"]).toBe(
      STRIPE_MONTHLY_PRICE_ID,
    );
    expect(checkoutRequests[0].form["managed_payments[enabled]"]).toBe("true");
    expect(checkoutRequests[0].form.allow_promotion_codes).toBe("true");
    expect(checkoutRequests[0].form.success_url).toBe(
      `http://localhost:${billingPort}/settings/subscription?success=true`,
    );
    expect(checkoutRequests[1].form["line_items[0][price]"]).toBe(
      STRIPE_YEARLY_PRICE_ID,
    );

    // Syncing before checkout completes keeps the user on the free tier.
    await trpc.subscriptions.syncWithStripe.mutate();
    const status = await trpc.subscriptions.getSubscriptionStatus.query();
    expect(status.tier).toBe("free");
    expect(status.hasActiveSubscription).toBe(false);
  });

  it("validates Stripe webhook signatures and ignores unknown customers and non-allowed events", async () => {
    const event = buildStripeEvent("checkout.session.completed", {
      id: "cs_test_sig",
      customer: "cus_unknown_e2e",
    });

    const missingSig = await sendStripeWebhook(billingPort, event, {
      signature: null,
    });
    expect(missingSig.status).toBe(400);
    expect(await missingSig.json()).toEqual({
      error: "Missing stripe-signature header",
    });

    const badSig = await sendStripeWebhook(billingPort, event, {
      signature: "t=12345,v1=deadbeef",
    });
    expect(badSig.status).toBe(400);
    expect(await badSig.json()).toEqual({ error: "Invalid signature" });

    const originalPayload = JSON.stringify(event);
    const tamperedPayload = originalPayload.replace(
      "cus_unknown_e2e",
      "cus_tampered_e2e",
    );
    const tampered = await sendStripeWebhook(billingPort, event, {
      rawPayload: tamperedPayload,
      signature: signStripeWebhookPayload(originalPayload),
    });
    expect(tampered.status).toBe(400);
    expect(await tampered.json()).toEqual({ error: "Invalid signature" });

    // Unknown customer with valid signature is gracefully accepted and skipped.
    const unknownCustomer = await sendStripeWebhook(billingPort, event);
    expect(unknownCustomer.status).toBe(200);
    expect(await unknownCustomer.json()).toEqual({ received: true });

    // Unhandled event type with valid signature is accepted without syncing.
    const ignoredEvent = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("customer.created", { id: "cus_ignored" }),
    );
    expect(ignoredEvent.status).toBe(200);
    expect(await ignoredEvent.json()).toEqual({ received: true });
  });

  it("syncs subscription lifecycle via signed webhooks and promotes/demotes bookmark and storage quotas", async () => {
    const { apiKey, trpc, user } = await createBillingUser();

    // 1. Starts on free tier with configured quotas.
    expect(await trpc.subscriptions.getSubscriptionStatus.query()).toEqual({
      tier: "free",
      manualTierName: null,
      status: null,
      startDate: null,
      endDate: null,
      hasActiveSubscription: false,
      paymentFailed: false,
      cancelAtPeriodEnd: false,
      provider: null,
      store: null,
    });
    expect(await trpc.subscriptions.getQuotaUsage.query()).toEqual({
      bookmarks: {
        used: 0,
        quota: FREE_QUOTA_BOOKMARK_LIMIT,
        unlimited: false,
      },
      storage: {
        used: 0,
        quota: FREE_QUOTA_ASSET_SIZE_BYTES,
        unlimited: false,
      },
    });

    // 2. Free tier quotas are enforced for both bookmarks and storage.
    await trpc.bookmarks.createBookmark.mutate({
      type: BookmarkTypes.TEXT,
      text: "Free bookmark 1",
    });
    await trpc.bookmarks.createBookmark.mutate({
      type: BookmarkTypes.TEXT,
      text: "Free bookmark 2",
    });
    await expect(
      trpc.bookmarks.createBookmark.mutate({
        type: BookmarkTypes.TEXT,
        text: "Free bookmark 3 (over quota)",
      }),
    ).rejects.toThrow(/quota/i);

    const firstUpload = await uploadAssetRaw(
      apiKey,
      billingPort,
      createTestPdfFileWithText("first.pdf"),
    );
    expect(firstUpload.status).toBe(200);

    // Second upload pushes total over 1024 bytes (629 + 629 = 1258 > 1024).
    const secondUploadBlocked = await uploadAssetRaw(
      apiKey,
      billingPort,
      createTestPdfFileWithText("second.pdf"),
    );
    expect(secondUploadBlocked.status).toBe(403);

    // 3. Start checkout to create a Stripe customer, then promote via webhook.
    await trpc.subscriptions.createCheckoutSession.mutate({
      billingPeriod: "monthly",
    });
    const customerId = await getStripeCustomerId(stripeProxyPort, {
      userId: user.id,
    });

    const periodStart = 1767225600; // 2026-01-01T00:00:00Z
    const periodEnd = 1769904000; // 2026-02-01T00:00:00Z
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_monthly_active",
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);

    const checkoutWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("checkout.session.completed", {
        id: "cs_test_complete",
        customer: customerId,
      }),
    );
    expect(checkoutWebhook.status).toBe(200);

    // 4. User is now on the paid tier with unlimited quotas.
    expect(await trpc.subscriptions.getSubscriptionStatus.query()).toEqual({
      tier: "paid",
      manualTierName: null,
      status: "active",
      startDate: new Date(periodStart * 1000),
      endDate: new Date(periodEnd * 1000),
      hasActiveSubscription: true,
      paymentFailed: false,
      cancelAtPeriodEnd: false,
      provider: "stripe",
      store: null,
    });
    expect(await trpc.subscriptions.getQuotaUsage.query()).toEqual({
      bookmarks: { used: 2, quota: null, unlimited: true },
      storage: { used: 629, quota: null, unlimited: true },
    });

    // Previously blocked bookmark & asset upload now succeed.
    await trpc.bookmarks.createBookmark.mutate({
      type: BookmarkTypes.TEXT,
      text: "Paid bookmark 3",
    });
    const secondUploadPaid = await uploadAssetRaw(
      apiKey,
      billingPort,
      createTestPdfFileWithText("second-paid.pdf"),
    );
    expect(secondUploadPaid.status).toBe(200);

    // Active subscribers cannot start another checkout session.
    await expect(
      trpc.subscriptions.createCheckoutSession.mutate(),
    ).rejects.toThrow(/User already has an active subscription/);

    // 5. Billing portal session works for the active subscriber.
    const portal = await trpc.subscriptions.createPortalSession.mutate();
    expect(portal.url).toMatch(/^https?:\/\//);
    const portalRequests = await getStripeRequests(stripeProxyPort, {
      customer: customerId,
      path: "/v1/billing_portal/sessions",
      method: "POST",
    });
    expect(portalRequests).toHaveLength(1);
    expect(portalRequests[0].form.customer).toBe(customerId);
    expect(portalRequests[0].form.return_url).toBe(
      `http://localhost:${billingPort}/settings/subscription`,
    );

    // 6. Scheduled cancellation keeps paid tier and flags cancelAtPeriodEnd.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_monthly_active",
        status: "active",
        cancel_at_period_end: true,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    const updatedWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("customer.subscription.updated", {
        id: "sub_monthly_active",
        customer: customerId,
      }),
    );
    expect(updatedWebhook.status).toBe(200);
    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "paid",
      status: "active",
      hasActiveSubscription: true,
      cancelAtPeriodEnd: true,
      paymentFailed: false,
    });

    // 7. Payment failure (past_due) keeps paid tier while surfacing paymentFailed.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_monthly_active",
        status: "past_due",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    const failedWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("invoice.payment_failed", {
        id: "in_failed",
        customer: customerId,
      }),
    );
    expect(failedWebhook.status).toBe(200);
    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "paid",
      status: "past_due",
      hasActiveSubscription: true,
      paymentFailed: true,
    });

    // 8. invoice.paid restores active status and clears paymentFailed.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_monthly_active",
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    const paidWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("invoice.paid", {
        id: "in_paid",
        customer: customerId,
      }),
    );
    expect(paidWebhook.status).toBe(200);
    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "paid",
      status: "active",
      hasActiveSubscription: true,
      paymentFailed: false,
    });

    // 9. When a customer has both a canceled monthly plan and an active yearly
    // plan, syncing prefers the active plan instead of downgrading.
    const yearlyEnd = 1798761600; // 2027-01-01T00:00:00Z
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_monthly_old",
        status: "canceled",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
      {
        id: "sub_yearly_active",
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_YEARLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: yearlyEnd,
      },
    ]);
    const partialDeleteWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("customer.subscription.deleted", {
        id: "sub_monthly_old",
        customer: customerId,
      }),
    );
    expect(partialDeleteWebhook.status).toBe(200);
    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "paid",
      status: "active",
      hasActiveSubscription: true,
      endDate: new Date(yearlyEnd * 1000),
    });

    // 10. Deleting the final subscription demotes the user back to free tier
    // and restores free tier quotas.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_yearly_active",
        status: "canceled",
        cancel_at_period_end: false,
        priceId: STRIPE_YEARLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: yearlyEnd,
      },
    ]);
    const deletedWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("customer.subscription.deleted", {
        id: "sub_yearly_active",
        customer: customerId,
      }),
    );
    expect(deletedWebhook.status).toBe(200);

    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "free",
      status: "canceled",
      hasActiveSubscription: false,
      paymentFailed: false,
      provider: "stripe",
    });
    expect(await trpc.subscriptions.getQuotaUsage.query()).toEqual({
      bookmarks: {
        used: 3,
        quota: FREE_QUOTA_BOOKMARK_LIMIT,
        unlimited: false,
      },
      storage: {
        used: 1258,
        quota: FREE_QUOTA_ASSET_SIZE_BYTES,
        unlimited: false,
      },
    });

    // Free quotas are enforced again after demotion.
    await expect(
      trpc.bookmarks.createBookmark.mutate({
        type: BookmarkTypes.TEXT,
        text: "Blocked after demotion",
      }),
    ).rejects.toThrow(/quota/i);
    const blockedAfterDemotion = await uploadAssetRaw(
      apiKey,
      billingPort,
      createTestPdfFileWithText("third-blocked.pdf"),
    );
    expect(blockedAfterDemotion.status).toBe(403);
  });

  it("preserves manual tier on inactive Stripe webhooks and supersedes it on active subscription", async () => {
    const adminTrpc = getTrpcClient(billingAdminApiKey, billingPort.toString());
    const { trpc, user } = await createBillingUser();
    if (!user.email) {
      throw new Error("Expected test user email");
    }

    // Create a Stripe customer via abandoned checkout.
    await trpc.subscriptions.createCheckoutSession.mutate();
    const customerId = await getStripeCustomerId(stripeProxyPort, {
      userId: user.id,
    });

    // Admin grants a custom manual tier.
    await adminTrpc.subscriptions.updateSubscriptionTier.mutate({
      email: user.email,
      manualTierName: "Partner",
      bookmarkQuota: 10,
      storageQuota: 10000,
    });

    // Webhook with no active Stripe subscriptions leaves manual tier intact.
    await setCustomerSubscriptions(stripeProxyPort, customerId, []);
    const inactiveWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("customer.subscription.deleted", {
        id: "sub_none",
        customer: customerId,
      }),
    );
    expect(inactiveWebhook.status).toBe(200);
    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "custom",
      manualTierName: "Partner",
      hasActiveSubscription: false,
    });
    expect(await trpc.subscriptions.getQuotaUsage.query()).toMatchObject({
      bookmarks: { quota: 10, unlimited: false },
      storage: { quota: 10000, unlimited: false },
    });

    // An active Stripe subscription supersedes and clears the manual tier.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_supersedes_manual",
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
      },
    ]);
    const activeWebhook = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("customer.subscription.created", {
        id: "sub_supersedes_manual",
        customer: customerId,
      }),
    );
    expect(activeWebhook.status).toBe(200);
    expect(
      await trpc.subscriptions.getSubscriptionStatus.query(),
    ).toMatchObject({
      tier: "paid",
      manualTierName: null,
      status: "active",
      hasActiveSubscription: true,
    });
    expect(await trpc.subscriptions.getQuotaUsage.query()).toMatchObject({
      bookmarks: { quota: null, unlimited: true },
      storage: { quota: null, unlimited: true },
    });
  });
});
