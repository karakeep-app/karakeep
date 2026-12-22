import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { referrals, subscriptions, users } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";

import type { CustomTestContext } from "../../testUtils";
import { createTestUser, defaultBeforeEach } from "../../testUtils";
import {
  addMonthsUtc,
  attributeReferralSignup,
  canonicalizeEmailForReferral,
  getOrCreateReferralCode,
  getReferrerEligibility,
  processMatureReferrals,
  qualifyReferralOnPayment,
  voidPendingReferral,
} from "../referrals";

vi.mock("@karakeep/shared/config", async (original) => {
  const mod = (await original()) as typeof import("@karakeep/shared/config");
  return {
    ...mod,
    default: {
      ...mod.default,
      publicUrl: "https://test.karakeep.com",
      signingSecret: () => "test-signing-secret-for-referrals",
      stripe: {
        ...mod.default.stripe,
        secretKey: "sk_test_123",
        publishableKey: "pk_test_123",
        priceId: "price_monthly",
        isConfigured: true,
      },
      referrals: {
        enabled: true,
      },
    },
  };
});

beforeEach<CustomTestContext>(defaultBeforeEach(false));

function makeMockStripe(
  opts: {
    status?: Stripe.Subscription.Status;
    cancel_at_period_end?: boolean;
    current_period_end?: number;
    trial_end?: number | null;
    metadata?: Record<string, string>;
    invoiceRefunded?: boolean;
  } = {},
) {
  let periodEnd =
    opts.current_period_end ??
    Math.floor(Date.UTC(2026, 4, 15, 12, 0, 0) / 1000);
  let status: Stripe.Subscription.Status = opts.status ?? "active";
  let trialEnd: number | null = opts.trial_end ?? null;
  let metadata: Record<string, string> = { ...opts.metadata };

  const retrieveSub = vi.fn().mockImplementation(async () => ({
    id: "sub_referrer",
    status,
    cancel_at_period_end: opts.cancel_at_period_end ?? false,
    trial_end: trialEnd,
    metadata,
    items: {
      data: [{ current_period_end: periodEnd }],
    },
  }));
  const updateSub = vi
    .fn()
    .mockImplementation(
      async (
        _id: string,
        params: { trial_end?: number; metadata?: Record<string, string> },
      ) => {
        if (typeof params.trial_end === "number") {
          periodEnd = params.trial_end;
          trialEnd = params.trial_end;
          status = "trialing";
        }
        if (params.metadata) {
          metadata = { ...metadata, ...params.metadata };
        }
        return {};
      },
    );
  const retrieveInvoice = vi.fn().mockResolvedValue({
    id: "in_friend",
    status: "paid",
    amount_paid: 400,
  });
  const listInvoicePayments = vi.fn().mockResolvedValue({
    data: [
      {
        id: "inpay_friend",
        invoice: "in_friend",
        status: "paid",
        payment: {
          type: "payment_intent",
          payment_intent: {
            id: "pi_friend",
            latest_charge: {
              id: "ch_friend",
              refunded: opts.invoiceRefunded ?? false,
              amount_refunded: opts.invoiceRefunded ? 400 : 0,
              disputed: false,
            },
          },
        },
      },
    ],
  });

  const stripe = {
    subscriptions: { retrieve: retrieveSub, update: updateSub },
    invoices: { retrieve: retrieveInvoice },
    invoicePayments: { list: listInvoicePayments },
  } as unknown as Stripe;

  return {
    stripe,
    retrieveSub,
    updateSub,
    retrieveInvoice,
    listInvoicePayments,
    getPeriodEnd: () => periodEnd,
  };
}

describe("Referral helpers", () => {
  test("addMonthsUtc handles standard months, year rollover, and end-of-month clamping", () => {
    expect(
      addMonthsUtc(new Date("2026-01-31T10:30:00Z"), 1).toISOString(),
    ).toBe("2026-02-28T10:30:00.000Z");
    expect(
      addMonthsUtc(new Date("2028-01-31T10:30:00Z"), 1).toISOString(),
    ).toBe("2028-02-29T10:30:00.000Z");
    expect(
      addMonthsUtc(new Date("2026-12-15T00:00:00Z"), 2).toISOString(),
    ).toBe("2027-02-15T00:00:00.000Z");
  });

  test("canonicalizeEmailForReferral strips +tags and Gmail dots", () => {
    expect(canonicalizeEmailForReferral("Alice.Smith+ref@Gmail.com")).toBe(
      "alicesmith@gmail.com",
    );
    expect(canonicalizeEmailForReferral("a.b+1@googlemail.com")).toBe(
      "ab@gmail.com",
    );
    expect(canonicalizeEmailForReferral("Alice.Smith+ref@Example.org")).toBe(
      "alice.smith@example.org",
    );
  });
});

describe("Referral lifecycle", () => {
  beforeEach(() => {
    (serverConfig as unknown as { referrals: { enabled: boolean } }).referrals =
      { enabled: true };
  });

  test<CustomTestContext>("blocks unpaid/lapsed referrers, unpaid trials, self-referrals, and repeat signups after deletion", async ({
    db,
  }) => {
    const referrer = await createTestUser(db, {
      name: "Alice Referrer",
      email: "alice@gmail.com",
      password: "password123",
    });
    const codeRow = await getOrCreateReferralCode(db, referrer.id);

    // Free / unpaid referrer cannot attribute signups
    const friend0 = await createTestUser(db, {
      name: "Early Friend",
      email: "early@example.com",
      password: "password123",
    });
    expect(
      (
        await attributeReferralSignup(db, {
          referredUserId: friend0.id,
          referredEmail: friend0.email,
          code: codeRow.code,
        })
      ).attributed,
    ).toBe(false);

    // Unpaid Stripe trial user is NOT eligible as a referrer
    await db.insert(subscriptions).values({
      userId: referrer.id,
      stripeCustomerId: "cus_alice",
      stripeSubscriptionId: "sub_alice",
      status: "trialing",
      tier: "paid",
    });
    expect((await getReferrerEligibility(db, referrer.id)).eligible).toBe(
      false,
    );

    // Active paying Stripe user IS eligible
    await db
      .update(subscriptions)
      .set({ status: "active" })
      .where(eq(subscriptions.userId, referrer.id));
    expect((await getReferrerEligibility(db, referrer.id)).eligible).toBe(true);

    // Self-referral via same userId or Gmail +alias blocked
    expect(
      (
        await attributeReferralSignup(db, {
          referredUserId: referrer.id,
          referredEmail: referrer.email,
          code: codeRow.code,
        })
      ).attributed,
    ).toBe(false);

    const aliasUser = await createTestUser(db, {
      name: "Alice Alias",
      email: "a.l.i.c.e+farm@gmail.com",
      password: "password123",
    });
    expect(
      (
        await attributeReferralSignup(db, {
          referredUserId: aliasUser.id,
          referredEmail: aliasUser.email,
          code: codeRow.code,
        })
      ).attributed,
    ).toBe(false);

    // Legitimate friend succeeds
    const friend = await createTestUser(db, {
      name: "Bob Friend",
      email: "bob@example.com",
      password: "password123",
    });
    expect(
      (
        await attributeReferralSignup(db, {
          referredUserId: friend.id,
          referredEmail: friend.email,
          code: codeRow.code.toLowerCase(),
        })
      ).attributed,
    ).toBe(true);

    // Deleting friend & re-registering with +alias blocked by HMAC
    await db.delete(users).where(eq(users.id, friend.id));
    const friendAgain = await createTestUser(db, {
      name: "Bob Again",
      email: "bob+2@example.com",
      password: "password123",
    });
    expect(
      (
        await attributeReferralSignup(db, {
          referredUserId: friendAgain.id,
          referredEmail: friendAgain.email,
          code: codeRow.code,
        })
      ).attributed,
    ).toBe(false);
  });

  test<CustomTestContext>("end-to-end 14-day hold, two stacked rewards advance billing date twice, and rewarded trialing referrer stays eligible", async ({
    db,
  }) => {
    const referrer = await createTestUser(db, {
      name: "Alice",
      email: "alice@example.com",
      password: "password123",
    });
    await db.insert(subscriptions).values({
      userId: referrer.id,
      stripeCustomerId: "cus_referrer",
      stripeSubscriptionId: "sub_referrer",
      status: "active",
      tier: "paid",
      startDate: new Date("2026-04-15T12:00:00Z"),
      endDate: new Date("2026-05-15T12:00:00Z"),
    });
    const codeRow = await getOrCreateReferralCode(db, referrer.id);

    const t0 = new Date("2026-05-01T10:00:00Z");
    for (const i of [1, 2]) {
      const friend = await createTestUser(db, {
        name: `Friend ${i}`,
        email: `friend${i}@example.com`,
        password: "password123",
      });
      await db.insert(subscriptions).values({
        userId: friend.id,
        stripeCustomerId: `cus_f${i}`,
        stripeSubscriptionId: `sub_f${i}`,
        status: "active",
        tier: "paid",
      });
      await attributeReferralSignup(db, {
        referredUserId: friend.id,
        referredEmail: friend.email,
        code: codeRow.code,
      });
      await qualifyReferralOnPayment(db, {
        referredUserId: friend.id,
        invoiceId: `in_f${i}`,
        now: t0,
      });
    }

    const mock = makeMockStripe({
      current_period_end: Math.floor(Date.UTC(2026, 4, 25, 12, 0, 0) / 1000),
    });

    // Day 10: still inside 14-day hold
    const early = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: new Date("2026-05-11T10:00:00Z"),
    });
    expect(early.applied).toBe(0);
    expect(mock.updateSub).not.toHaveBeenCalled();

    // Day 15: both rewards apply sequentially -> May 25 -> Jun 25 -> Jul 25
    const tMature = new Date("2026-05-16T10:00:00Z");
    const summary = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: tMature,
    });
    expect(summary).toMatchObject({ applied: 2, voided: 0, failed: 0 });
    expect(mock.updateSub).toHaveBeenCalledTimes(2);
    expect(new Date(mock.getPeriodEnd() * 1000).toISOString()).toBe(
      "2026-07-25T12:00:00.000Z",
    );

    // Even when Stripe flips the referrer's DB status to `trialing`, they stay
    // eligible because they already have a rewarded referral.
    await db
      .update(subscriptions)
      .set({ status: "trialing" })
      .where(eq(subscriptions.userId, referrer.id));
    expect((await getReferrerEligibility(db, referrer.id)).eligible).toBe(true);
  });

  test<CustomTestContext>("crash recovery after persisted targetPeriodEnd never double-extends", async ({
    db,
  }) => {
    const referrer = await createTestUser(db, {
      name: "Alice",
      email: "alice@example.com",
      password: "password123",
    });
    const friend = await createTestUser(db, {
      name: "Bob",
      email: "bob@example.com",
      password: "password123",
    });
    await db.insert(subscriptions).values({
      userId: referrer.id,
      stripeCustomerId: "cus_referrer",
      stripeSubscriptionId: "sub_referrer",
      status: "active",
      tier: "paid",
    });
    await db.insert(subscriptions).values({
      userId: friend.id,
      stripeCustomerId: "cus_friend",
      stripeSubscriptionId: "sub_friend",
      status: "active",
      tier: "paid",
    });

    const codeRow = await getOrCreateReferralCode(db, referrer.id);
    const attr = await attributeReferralSignup(db, {
      referredUserId: friend.id,
      referredEmail: friend.email,
      code: codeRow.code,
    });
    const t0 = new Date("2026-05-01T10:00:00Z");
    await qualifyReferralOnPayment(db, {
      referredUserId: friend.id,
      invoiceId: "in_friend",
      now: t0,
    });

    // Simulate a worker that persisted targetPeriodEnd = Jun 15, succeeded on
    // Stripe (so Stripe is now at Jun 15), and crashed before marking rewarded.
    const jun15 = new Date("2026-06-15T12:00:00Z");
    await db
      .update(referrals)
      .set({
        status: "applying",
        targetSubscriptionId: "sub_referrer",
        targetPeriodEnd: jun15,
        modifiedAt: new Date("2026-05-16T09:00:00Z"),
      })
      .where(eq(referrals.id, attr.referralId!));

    const mock = makeMockStripe({
      status: "trialing",
      current_period_end: Math.floor(jun15.getTime() / 1000),
      trial_end: Math.floor(jun15.getTime() / 1000),
      metadata: { last_referral_reward_id: attr.referralId! },
    });

    const summary = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: new Date("2026-05-16T10:00:00Z"),
    });
    expect(summary.applied).toBe(1);
    // Must reconcile without calling subscriptions.update again!
    expect(mock.updateSub).not.toHaveBeenCalled();

    const updated = await db.query.referrals.findFirst({
      where: eq(referrals.id, attr.referralId!),
    });
    expect(updated?.status).toBe("rewarded");
  });

  test<CustomTestContext>("voids when qualifying invoice is refunded even if refund webhook was missed, and ignores refunds for other invoices", async ({
    db,
  }) => {
    const referrer = await createTestUser(db, {
      name: "Alice",
      email: "alice@example.com",
      password: "password123",
    });
    const friend = await createTestUser(db, {
      name: "Bob",
      email: "bob@example.com",
      password: "password123",
    });
    await db.insert(subscriptions).values({
      userId: referrer.id,
      stripeCustomerId: "cus_referrer",
      stripeSubscriptionId: "sub_referrer",
      status: "active",
      tier: "paid",
    });
    await db.insert(subscriptions).values({
      userId: friend.id,
      stripeCustomerId: "cus_friend",
      stripeSubscriptionId: "sub_friend",
      status: "active",
      tier: "paid",
    });

    const codeRow = await getOrCreateReferralCode(db, referrer.id);
    await attributeReferralSignup(db, {
      referredUserId: friend.id,
      referredEmail: friend.email,
      code: codeRow.code,
    });
    const t0 = new Date("2026-05-01T10:00:00Z");
    await qualifyReferralOnPayment(db, {
      referredUserId: friend.id,
      invoiceId: "in_qualifying",
      now: t0,
    });

    // Refund for a DIFFERENT invoice must NOT void this referral
    const unrelatedVoid = await voidPendingReferral(db, {
      referredUserId: friend.id,
      reason: "refunded",
      invoiceId: "in_some_other_invoice",
    });
    expect(unrelatedVoid.voided).toBe(false);

    // At maturity, Stripe reports the qualifying charge was refunded -> voided
    const mock = makeMockStripe({ invoiceRefunded: true });
    const summary = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: new Date("2026-05-16T10:00:00Z"),
    });
    expect(summary.voided).toBe(1);
    expect(summary.applied).toBe(0);
    expect(mock.updateSub).not.toHaveBeenCalled();
  });

  test<CustomTestContext>("defers when referrer is past_due and retries with backoff on Stripe error", async ({
    db,
  }) => {
    const referrer = await createTestUser(db, {
      name: "Alice",
      email: "alice@example.com",
      password: "password123",
    });
    const friend = await createTestUser(db, {
      name: "Bob",
      email: "bob@example.com",
      password: "password123",
    });

    await db.insert(subscriptions).values({
      userId: referrer.id,
      stripeCustomerId: "cus_referrer",
      stripeSubscriptionId: "sub_referrer",
      status: "active",
      tier: "paid",
    });
    await db.insert(subscriptions).values({
      userId: friend.id,
      stripeCustomerId: "cus_friend",
      stripeSubscriptionId: "sub_friend",
      status: "active",
      tier: "paid",
    });

    const codeRow = await getOrCreateReferralCode(db, referrer.id);
    await attributeReferralSignup(db, {
      referredUserId: friend.id,
      referredEmail: friend.email,
      code: codeRow.code,
    });
    await qualifyReferralOnPayment(db, {
      referredUserId: friend.id,
      invoiceId: "in_friend",
      now: new Date("2026-05-01T10:00:00Z"),
    });

    // Referrer goes past_due before maturity -> deferred
    await db
      .update(subscriptions)
      .set({ status: "past_due" })
      .where(eq(subscriptions.userId, referrer.id));

    const mock = makeMockStripe();
    const s1 = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: new Date("2026-05-16T10:00:00Z"),
    });
    expect(s1.deferred).toBe(1);
    expect(mock.updateSub).not.toHaveBeenCalled();

    // Referrer fixes payment -> Stripe throws once -> retried and succeeds with same targetPeriodEnd
    await db
      .update(subscriptions)
      .set({ status: "active" })
      .where(eq(subscriptions.userId, referrer.id));
    mock.updateSub.mockRejectedValueOnce(new Error("Stripe temporary 500"));

    const s2 = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: new Date("2026-05-18T10:00:00Z"),
    });
    expect(s2.failed).toBe(1);

    const [afterErr] = await db.select().from(referrals);
    expect(afterErr.status).toBe("pending_hold");
    expect(afterErr.attemptCount).toBe(1);
    expect(afterErr.targetPeriodEnd).not.toBeNull();

    const s3 = await processMatureReferrals(db, {
      stripe: mock.stripe,
      now: new Date("2026-05-18T11:00:00Z"),
    });
    expect(s3.applied).toBe(1);
  });
});
