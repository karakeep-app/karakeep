import { describe, expect, inject, it } from "vitest";

import { REFERRAL_COOKIE_NAME } from "@karakeep/shared/types/referrals";

import { createTestUser } from "../../utils/api";
import { waitUntil } from "../../utils/general";
import {
  addMonthsUtc,
  buildStripeEvent,
  getStripeCustomerId,
  getStripeRequests,
  maturePendingReferral,
  sendStripeWebhook,
  setCustomerSubscriptions,
  setMockInvoice,
  STRIPE_MONTHLY_PRICE_ID,
} from "../../utils/stripe";
import { getTrpcClient } from "../../utils/trpc";

describe("Referral Rewards E2E Tests", () => {
  const defaultPort = inject("karakeepPort");
  const billingPort = inject("karakeepBillingPort");
  const stripeProxyPort = inject("stripeProxyPort");

  async function createBillingUser() {
    const apiKey = await createTestUser(undefined, billingPort.toString());
    const trpc = getTrpcClient(apiKey, billingPort.toString());
    const user = await trpc.users.whoami.query();
    return { apiKey, trpc, user };
  }

  async function subscribeUser(
    trpc: ReturnType<typeof getTrpcClient>,
    userId: string,
    subId: string,
    periodStart: number,
    periodEnd: number,
  ) {
    await trpc.subscriptions.createCheckoutSession.mutate({
      billingPeriod: "monthly",
    });
    const customerId = await getStripeCustomerId(stripeProxyPort, { userId });
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: subId,
        status: "active",
        cancel_at_period_end: false,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: periodStart,
        current_period_end: periodEnd,
      },
    ]);
    const res = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("checkout.session.completed", {
        id: `cs_${subId}`,
        customer: customerId,
      }),
    );
    expect(res.status).toBe(200);
    return customerId;
  }

  async function signUpReferredUser(referralCode: string) {
    const baseUrl = `http://localhost:${billingPort}`;
    const continueRes = await fetch(
      `${baseUrl}/r/${encodeURIComponent(referralCode)}/continue`,
      { redirect: "manual" },
    );
    expect(continueRes.status).toBe(307);
    expect(continueRes.headers.get("location")).toBe(`${baseUrl}/signup`);

    const setCookies = continueRes.headers.getSetCookie();
    const refCookie = setCookies.find((c) =>
      c.startsWith(`${REFERRAL_COOKIE_NAME}=`),
    );
    expect(refCookie).toBeDefined();
    const cookiePair = refCookie!.split(";")[0];

    const random = Math.random().toString(36).substring(2, 10);
    const email = `referred-${random}@example.com`;
    const signUpRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        name: "Referred User",
        email,
        password: "test1234",
      }),
    });
    expect(signUpRes.status).toBe(200);

    // Signup clears the referral cookie.
    const clearedCookie = signUpRes.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${REFERRAL_COOKIE_NAME}=`));
    expect(clearedCookie).toBeDefined();
    expect(clearedCookie).toMatch(/Max-Age=0/i);

    const anonTrpc = getTrpcClient(undefined, billingPort.toString());
    const { key } = await anonTrpc.apiKeys.exchange.mutate({
      email,
      password: "test1234",
      keyName: "referred-key",
    });
    const trpc = getTrpcClient(key, billingPort.toString());
    const user = await trpc.users.whoami.query();
    return { trpc, user, email };
  }

  it("keeps referrals disabled on the default web instance", async () => {
    const apiKey = await createTestUser(undefined, defaultPort.toString());
    const trpc = getTrpcClient(apiKey, defaultPort.toString());

    expect(await trpc.referrals.getOverview.query()).toEqual({
      enabled: false,
      eligible: false,
      ineligibleReason: "referrals_disabled",
      shareUrl: null,
      freeMonthsEarned: 0,
      pendingCount: 0,
      holdDays: 14,
    });

    const landingRes = await fetch(
      `http://localhost:${defaultPort}/r/TESTCODE`,
    );
    expect(landingRes.status).toBe(404);
  });

  it("gates referral eligibility to active Stripe subscribers and rejects nonexistent/ineligible codes", async () => {
    const { trpc, user } = await createBillingUser();

    // Free user is ineligible.
    expect(await trpc.referrals.getOverview.query()).toEqual({
      enabled: true,
      eligible: false,
      ineligibleReason: "no_paid_subscription",
      shareUrl: null,
      freeMonthsEarned: 0,
      pendingCount: 0,
      holdDays: 14,
    });

    // Nonexistent code redirects to /signup without setting the referral cookie.
    const baseUrl = `http://localhost:${billingPort}`;
    const missingCodeRes = await fetch(`${baseUrl}/r/DOESNOTEXIST/continue`, {
      redirect: "manual",
    });
    expect(missingCodeRes.status).toBe(307);
    expect(missingCodeRes.headers.get("location")).toBe(`${baseUrl}/signup`);
    expect(
      missingCodeRes.headers
        .getSetCookie()
        .find((c) => c.startsWith(`${REFERRAL_COOKIE_NAME}=`)),
    ).toBeUndefined();

    // Promote user to paid subscriber -> becomes eligible and gets a share URL.
    const nowSec = Math.floor(Date.now() / 1000);
    const customerId = await subscribeUser(
      trpc,
      user.id,
      "sub_referrer_elig",
      nowSec,
      nowSec + 30 * 24 * 60 * 60,
    );

    const eligibleOverview = await trpc.referrals.getOverview.query();
    expect(eligibleOverview).toMatchObject({
      enabled: true,
      eligible: true,
      ineligibleReason: null,
      freeMonthsEarned: 0,
      pendingCount: 0,
      holdDays: 14,
    });
    expect(eligibleOverview.shareUrl).toMatch(
      new RegExp(`^http://localhost:${billingPort}/r/[A-Z0-9]+$`),
    );
    const code = eligibleOverview.shareUrl!.split("/r/")[1];

    // Canceling the referrer's subscription makes the code ineligible again.
    await setCustomerSubscriptions(stripeProxyPort, customerId, [
      {
        id: "sub_referrer_elig",
        status: "active",
        cancel_at_period_end: true,
        priceId: STRIPE_MONTHLY_PRICE_ID,
        current_period_start: nowSec,
        current_period_end: nowSec + 30 * 24 * 60 * 60,
      },
    ]);
    expect(
      (
        await sendStripeWebhook(
          billingPort,
          buildStripeEvent("customer.subscription.updated", {
            id: "sub_referrer_elig",
            customer: customerId,
          }),
        )
      ).status,
    ).toBe(200);

    expect(await trpc.referrals.getOverview.query()).toMatchObject({
      enabled: true,
      eligible: false,
      ineligibleReason: "canceled_subscription",
      shareUrl: null,
    });

    const ineligibleRes = await fetch(
      `${baseUrl}/r/${encodeURIComponent(code)}/continue`,
      { redirect: "manual" },
    );
    expect(ineligibleRes.status).toBe(307);
    expect(
      ineligibleRes.headers
        .getSetCookie()
        .find((c) => c.startsWith(`${REFERRAL_COOKIE_NAME}=`)),
    ).toBeUndefined();
  });

  it("qualifies on invoice.paid, voids on charge.refunded via invoicePayments, and extends Stripe trial_end on maturity", async () => {
    const { trpc: referrerTrpc, user: referrer } = await createBillingUser();
    const nowSec = Math.floor(Date.now() / 1000);
    const referrerPeriodEnd = nowSec + 30 * 24 * 60 * 60;
    const referrerSubId = `sub_referrer_${referrer.id}`;

    const referrerCustomerId = await subscribeUser(
      referrerTrpc,
      referrer.id,
      referrerSubId,
      nowSec,
      referrerPeriodEnd,
    );

    const overview = await referrerTrpc.referrals.getOverview.query();
    expect(overview.eligible).toBe(true);
    expect(overview.shareUrl).toBeTruthy();
    const referralCode = overview.shareUrl!.split("/r/")[1];

    // --- Part A: Referred user 1 pays -> pending_hold -> charge.refunded voids it ---
    const referred1 = await signUpReferredUser(referralCode);
    const referred1SubId = `sub_ref1_${referred1.user.id}`;
    const referred1InvoiceId = `in_ref1_${referred1.user.id}`;
    const referred1PiId = `pi_ref1_${referred1.user.id}`;

    const referred1CustomerId = await subscribeUser(
      referred1.trpc,
      referred1.user.id,
      referred1SubId,
      nowSec,
      nowSec + 30 * 24 * 60 * 60,
    );
    await setMockInvoice(stripeProxyPort, referred1InvoiceId, {
      status: "paid",
      amount_paid: 400,
      payment_intent: referred1PiId,
      refunded: false,
    });

    const paidRes1 = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("invoice.paid", {
        id: referred1InvoiceId,
        object: "invoice",
        customer: referred1CustomerId,
        amount_paid: 400,
        status: "paid",
        parent: {
          type: "subscription_details",
          subscription_details: {
            subscription: referred1SubId,
          },
        },
      }),
    );
    expect(paidRes1.status).toBe(200);

    expect(await referrerTrpc.referrals.getOverview.query()).toMatchObject({
      pendingCount: 1,
      freeMonthsEarned: 0,
    });

    // Refund the qualifying charge -> Basil invoicePayments lookup resolves
    // the invoice ID and voids the pending_hold referral.
    await setMockInvoice(stripeProxyPort, referred1InvoiceId, {
      status: "paid",
      amount_paid: 400,
      payment_intent: referred1PiId,
      refunded: true,
      amount_refunded: 400,
    });
    const refundRes = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("charge.refunded", {
        id: `ch_ref1_${referred1.user.id}`,
        object: "charge",
        customer: referred1CustomerId,
        payment_intent: referred1PiId,
        refunded: true,
        amount_refunded: 400,
      }),
    );
    expect(refundRes.status).toBe(200);

    expect(await referrerTrpc.referrals.getOverview.query()).toMatchObject({
      pendingCount: 0,
      freeMonthsEarned: 0,
    });

    const refundLookupRequests = await getStripeRequests(stripeProxyPort, {
      path: "/v1/invoice_payments",
      method: "GET",
    });
    expect(
      refundLookupRequests.some(
        (r) => r.query["payment[payment_intent]"] === referred1PiId,
      ),
    ).toBe(true);

    // --- Part B: Referred user 2 pays -> matures -> worker extends referrer's Stripe subscription ---
    const referred2 = await signUpReferredUser(referralCode);
    const referred2SubId = `sub_ref2_${referred2.user.id}`;
    const referred2InvoiceId = `in_ref2_${referred2.user.id}`;
    const referred2PiId = `pi_ref2_${referred2.user.id}`;

    const referred2CustomerId = await subscribeUser(
      referred2.trpc,
      referred2.user.id,
      referred2SubId,
      nowSec,
      nowSec + 30 * 24 * 60 * 60,
    );
    await setMockInvoice(stripeProxyPort, referred2InvoiceId, {
      status: "paid",
      amount_paid: 400,
      payment_intent: referred2PiId,
      refunded: false,
      disputed: false,
    });

    const paidRes2 = await sendStripeWebhook(
      billingPort,
      buildStripeEvent("invoice.paid", {
        id: referred2InvoiceId,
        object: "invoice",
        customer: referred2CustomerId,
        amount_paid: 400,
        status: "paid",
        parent: {
          type: "subscription_details",
          subscription_details: {
            subscription: referred2SubId,
          },
        },
      }),
    );
    expect(paidRes2.status).toBe(200);

    expect(await referrerTrpc.referrals.getOverview.query()).toMatchObject({
      pendingCount: 1,
      freeMonthsEarned: 0,
    });

    // Mature the referral past its 14-day hold and wait for ReferralRewardWorker.
    maturePendingReferral(referred2.user.id);

    await waitUntil(async () => {
      const current = await referrerTrpc.referrals.getOverview.query();
      return current.freeMonthsEarned === 1 && current.pendingCount === 0;
    }, "Mature referral reward is applied by worker");

    const expectedTrialEnd = Math.floor(
      addMonthsUtc(new Date(referrerPeriodEnd * 1000), 1).getTime() / 1000,
    );

    const subUpdateRequests = await getStripeRequests(stripeProxyPort, {
      customer: referrerCustomerId,
      path: `/v1/subscriptions/${referrerSubId}`,
      method: "POST",
    });
    expect(subUpdateRequests).toHaveLength(1);
    expect(subUpdateRequests[0].form.trial_end).toBe(String(expectedTrialEnd));
    expect(subUpdateRequests[0].form.proration_behavior).toBe("none");
    const rewardId =
      subUpdateRequests[0].form["metadata[last_referral_reward_id]"];
    expect(rewardId).toBeTruthy();
    expect(subUpdateRequests[0].idempotencyKey).toBe(
      `referral_reward_${rewardId}_${expectedTrialEnd}`,
    );
  });
});
