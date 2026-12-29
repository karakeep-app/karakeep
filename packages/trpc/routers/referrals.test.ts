import { beforeEach, describe, expect, test, vi } from "vitest";

import { inAppSubscriptions, subscriptions } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";

import {
  attributeReferralSignup,
  qualifyReferralOnPayment,
} from "../lib/referrals";
import type { CustomTestContext } from "../testUtils";
import { createTestUser, defaultBeforeEach, getApiCaller } from "../testUtils";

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

describe("Referrals Router", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (serverConfig as unknown as { referrals: { enabled: boolean } }).referrals =
      { enabled: true };
  });

  test<CustomTestContext>("getOverview returns share link and aggregate counts without exposing invitee PII", async ({
    db,
  }) => {
    const referrer = await createTestUser(db, {
      name: "Alice Referrer",
      email: "alice@example.com",
      password: "password123",
    });
    const friend = await createTestUser(db, {
      name: "Bob Private",
      email: "bob.secret@example.com",
      password: "password123",
    });

    await db.insert(subscriptions).values({
      userId: referrer.id,
      stripeCustomerId: "cus_alice",
      stripeSubscriptionId: "sub_alice",
      status: "active",
      tier: "paid",
    });

    const caller = getApiCaller(db, referrer.id);
    const initial = await caller.referrals.getOverview();
    expect(initial.enabled).toBe(true);
    expect(initial.eligible).toBe(true);
    expect(initial.shareUrl).toMatch(
      /^https:\/\/test\.karakeep\.com\/r\/[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/,
    );

    const code = initial.shareUrl!.split("/r/")[1];
    await attributeReferralSignup(db, {
      referredUserId: friend.id,
      referredEmail: friend.email,
      code,
    });
    await qualifyReferralOnPayment(db, {
      referredUserId: friend.id,
      invoiceId: "in_friend",
    });

    const overview = await caller.referrals.getOverview();
    expect(overview.pendingCount).toBe(1);
    expect(overview.freeMonthsEarned).toBe(0);
    expect(JSON.stringify(overview)).not.toContain("Bob");
    expect(JSON.stringify(overview)).not.toContain("bob.secret@example.com");
  });

  test<CustomTestContext>("getOverview hides shareUrl and reports ineligibility reasons for non-eligible users", async ({
    db,
  }) => {
    const freeUser = await createTestUser(db, {
      name: "Free User",
      email: "free@example.com",
      password: "password123",
    });
    const inAppUser = await createTestUser(db, {
      name: "Mobile User",
      email: "mobile@example.com",
      password: "password123",
    });
    await db.insert(inAppSubscriptions).values({
      userId: inAppUser.id,
      store: "app_store",
      productId: "pro_monthly",
      status: "active",
    });

    const freeOverview = await getApiCaller(
      db,
      freeUser.id,
    ).referrals.getOverview();
    expect(freeOverview.eligible).toBe(false);
    expect(freeOverview.shareUrl).toBeNull();
    expect(freeOverview.ineligibleReason).toBe("no_paid_subscription");

    const mobileOverview = await getApiCaller(
      db,
      inAppUser.id,
    ).referrals.getOverview();
    expect(mobileOverview.eligible).toBe(false);
    expect(mobileOverview.shareUrl).toBeNull();
    expect(mobileOverview.ineligibleReason).toBe("in_app_subscription");
  });
});
