import { createHmac, randomBytes } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type Stripe from "stripe";

import { isUniqueConstraintError } from "@karakeep/db";
import {
  inAppSubscriptions,
  referralCodes,
  referrals,
  subscriptions,
  users,
} from "@karakeep/db/schema";
import { logEvent } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import {
  normalizeReferralCode,
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
} from "@karakeep/shared/types/referrals";

import type { Context } from "../index";
import { sendReferralRewardEmail } from "../email";
import { stripe as defaultStripe } from "./stripe";

export const REFERRAL_REWARD_MONTHS = 1;
export const REFERRAL_HOLD_DAYS = 14;

const MAX_CODE_GENERATION_ATTEMPTS = 10;
const MAX_REWARD_ATTEMPTS = 5;
const INELIGIBLE_DEFER_MS = 24 * 60 * 60 * 1000;
const DEFERRED_REWARD_EXPIRY_MS = 90 * 24 * 60 * 60 * 1000;
const STALE_APPLYING_TIMEOUT_MS = 15 * 60 * 1000;
// Stripe caps trial_end ~730 days out; stay safely under it and defer instead of failing.
const MAX_STRIPE_TRIAL_EXTENSION_MS = 700 * 24 * 60 * 60 * 1000;

export type ReferrerEligibility =
  | {
      eligible: true;
      stripeCustomerId: string;
      stripeSubscriptionId: string;
    }
  | {
      eligible: false;
      reason:
        | "referrals_disabled"
        | "no_paid_subscription"
        | "in_app_subscription"
        | "custom_tier"
        | "payment_failed"
        | "canceled_subscription";
    };

export function generateReferralCode(): string {
  const bytes = randomBytes(REFERRAL_CODE_LENGTH);
  let code = "";
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) {
    code += REFERRAL_CODE_ALPHABET[bytes[i] % REFERRAL_CODE_ALPHABET.length];
  }
  return code;
}

/**
 * Canonicalizes an email address for anti-abuse matching: lowercases, strips
 * `+tag` subaddressing, and normalizes Gmail dot-insensitivity / googlemail.
 */
export function canonicalizeEmailForReferral(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex === -1) {
    return trimmed;
  }
  let local = trimmed.slice(0, atIndex);
  let domain = trimmed.slice(atIndex + 1);
  if (domain === "googlemail.com") {
    domain = "gmail.com";
  }
  const plusIndex = local.indexOf("+");
  if (plusIndex !== -1) {
    local = local.slice(0, plusIndex);
  }
  if (domain === "gmail.com") {
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

export function hmacReferralEmail(email: string): string {
  return createHmac("sha256", serverConfig.signingSecret())
    .update(canonicalizeEmailForReferral(email))
    .digest("hex");
}

/**
 * Adds calendar months in UTC, clamping end-of-month dates (e.g. Jan 31 + 1m -> Feb 28/29).
 */
export function addMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = date.getUTCSeconds();
  const ms = date.getUTCMilliseconds();

  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return new Date(
    Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms),
  );
}

export function buildReferralShareUrl(code: string): string {
  return `${serverConfig.publicUrl}/r/${encodeURIComponent(code)}`;
}

export async function getReferrerEligibility(
  db: Context["db"],
  userId: string,
): Promise<ReferrerEligibility> {
  if (!serverConfig.referrals.enabled) {
    return { eligible: false, reason: "referrals_disabled" };
  }

  const [user, stripeSub, inAppSub] = await Promise.all([
    db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { manualTierName: true },
    }),
    db.query.subscriptions.findFirst({
      where: eq(subscriptions.userId, userId),
    }),
    db.query.inAppSubscriptions.findFirst({
      where: eq(inAppSubscriptions.userId, userId),
    }),
  ]);

  if (stripeSub?.stripeSubscriptionId) {
    if (stripeSub.status === "past_due") {
      return { eligible: false, reason: "payment_failed" };
    }
    if (stripeSub.status === "active") {
      if (stripeSub.cancelAtPeriodEnd) {
        return { eligible: false, reason: "canceled_subscription" };
      }
      return {
        eligible: true,
        stripeCustomerId: stripeSub.stripeCustomerId,
        stripeSubscriptionId: stripeSub.stripeSubscriptionId,
      };
    }
    // Paying subscribers enter Stripe's `trialing` status after receiving a
    // referral reward extension. Only treat `trialing` as eligible when they
    // already have an applied referral reward (not an unpaid trial).
    if (stripeSub.status === "trialing") {
      if (stripeSub.cancelAtPeriodEnd) {
        return { eligible: false, reason: "canceled_subscription" };
      }
      const priorReward = await db.query.referrals.findFirst({
        where: and(
          eq(referrals.referrerUserId, userId),
          eq(referrals.status, "rewarded"),
          eq(referrals.targetSubscriptionId, stripeSub.stripeSubscriptionId),
        ),
        columns: { id: true },
      });
      if (priorReward) {
        return {
          eligible: true,
          stripeCustomerId: stripeSub.stripeCustomerId,
          stripeSubscriptionId: stripeSub.stripeSubscriptionId,
        };
      }
    }
  }

  if (inAppSub?.status === "active") {
    return { eligible: false, reason: "in_app_subscription" };
  }

  if (user?.manualTierName) {
    return { eligible: false, reason: "custom_tier" };
  }

  return { eligible: false, reason: "no_paid_subscription" };
}

export async function getOrCreateReferralCode(
  db: Context["db"],
  userId: string,
): Promise<typeof referralCodes.$inferSelect> {
  const existing = await db.query.referralCodes.findFirst({
    where: eq(referralCodes.userId, userId),
  });
  if (existing) {
    return existing;
  }

  for (let attempt = 0; attempt < MAX_CODE_GENERATION_ATTEMPTS; attempt++) {
    const code = generateReferralCode();
    try {
      const [inserted] = await db
        .insert(referralCodes)
        .values({ userId, code })
        .returning();
      return inserted;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = await db.query.referralCodes.findFirst({
          where: eq(referralCodes.userId, userId),
        });
        if (raced) {
          return raced;
        }
        continue;
      }
      throw error;
    }
  }

  throw new Error("Failed to generate a unique referral code");
}

export async function attributeReferralSignup(
  db: Context["db"],
  input: {
    referredUserId: string;
    referredEmail: string;
    code: string | null | undefined;
  },
): Promise<{ attributed: boolean; referralId?: string }> {
  if (!serverConfig.referrals.enabled) {
    return { attributed: false };
  }

  const normalizedCode = normalizeReferralCode(input.code);
  if (!normalizedCode) {
    return { attributed: false };
  }

  const codeRow = await db.query.referralCodes.findFirst({
    where: eq(referralCodes.code, normalizedCode),
    with: {
      user: {
        columns: {
          id: true,
          email: true,
        },
      },
    },
  });

  if (!codeRow || !codeRow.user || codeRow.userId === input.referredUserId) {
    return { attributed: false };
  }

  const referrerEligibility = await getReferrerEligibility(db, codeRow.userId);
  if (!referrerEligibility.eligible) {
    return { attributed: false };
  }

  const referredEmailHmac = hmacReferralEmail(input.referredEmail);
  const referrerEmailHmac = hmacReferralEmail(codeRow.user.email);
  if (referredEmailHmac === referrerEmailHmac) {
    return { attributed: false };
  }

  return await db.transaction(
    (trx) => {
      const existingByUser = trx
        .select({ id: referrals.id })
        .from(referrals)
        .where(eq(referrals.referredUserId, input.referredUserId))
        .get();
      if (existingByUser) {
        return { attributed: false };
      }

      const existingByEmail = trx
        .select({ id: referrals.id })
        .from(referrals)
        .where(eq(referrals.referredEmailHmac, referredEmailHmac))
        .get();
      if (existingByEmail) {
        return { attributed: false };
      }

      try {
        const [created] = trx
          .insert(referrals)
          .values({
            referrerUserId: codeRow.userId,
            referredUserId: input.referredUserId,
            referredEmailHmac,
            status: "signed_up",
          })
          .returning({ id: referrals.id })
          .all();

        logEvent({
          "event.name": "referral.attributed",
          "user.id": input.referredUserId,
          "referral.id": created.id,
          "referral.referrer_user_id": codeRow.userId,
        });

        return { attributed: true, referralId: created.id };
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          return { attributed: false };
        }
        throw error;
      }
    },
    { behavior: "immediate" },
  );
}

/**
 * Transitions a referred user's `signed_up` row into `pending_hold` on their
 * first paid Stripe subscription invoice. Uses a single conditional UPDATE so
 * non-referred users never acquire a write transaction lock.
 */
export async function qualifyReferralOnPayment(
  db: Context["db"],
  input: {
    referredUserId: string;
    invoiceId: string;
    now?: Date;
  },
): Promise<{ qualified: boolean; referralId?: string }> {
  if (!serverConfig.referrals.enabled) {
    return { qualified: false };
  }

  const now = input.now ?? new Date();
  const eligibleAt = new Date(
    now.getTime() + REFERRAL_HOLD_DAYS * 24 * 60 * 60 * 1000,
  );

  const updated = await db
    .update(referrals)
    .set({
      status: "pending_hold",
      qualifyingInvoiceId: input.invoiceId,
      qualifiedAt: now,
      eligibleAt,
      modifiedAt: now,
    })
    .where(
      and(
        eq(referrals.referredUserId, input.referredUserId),
        eq(referrals.status, "signed_up"),
        isNotNull(referrals.referrerUserId),
        ne(referrals.referrerUserId, input.referredUserId),
      ),
    )
    .returning({ id: referrals.id });

  if (updated.length === 0) {
    return { qualified: false };
  }

  logEvent({
    "event.name": "referral.qualified",
    "user.id": input.referredUserId,
    "referral.id": updated[0].id,
  });

  return { qualified: true, referralId: updated[0].id };
}

/**
 * Voids a `pending_hold` referral when its qualifying payment is refunded,
 * disputed, or canceled. Always matches `qualifyingInvoiceId` so unrelated
 * charges on the same customer cannot void the referral.
 */
export async function voidPendingReferral(
  db: Context["db"],
  input: {
    referredUserId: string;
    reason: string;
    invoiceId: string;
    now?: Date;
  },
): Promise<{ voided: boolean; referralId?: string }> {
  const now = input.now ?? new Date();

  const updated = await db
    .update(referrals)
    .set({
      status: "voided",
      voidReason: input.reason,
      modifiedAt: now,
    })
    .where(
      and(
        eq(referrals.referredUserId, input.referredUserId),
        eq(referrals.status, "pending_hold"),
        eq(referrals.qualifyingInvoiceId, input.invoiceId),
      ),
    )
    .returning({ id: referrals.id });

  if (updated.length === 0) {
    return { voided: false };
  }

  logEvent({
    "event.name": "referral.voided",
    "user.id": input.referredUserId,
    "referral.id": updated[0].id,
    "referral.void_reason": input.reason,
  });

  return { voided: true, referralId: updated[0].id };
}

function getStripeSubscriptionEffectiveEnd(
  sub: Stripe.Subscription,
  now: Date,
): Date {
  const itemEnd = sub.items.data[0]?.current_period_end ?? 0;
  const trialEnd = sub.trial_end ?? 0;
  const maxUnix = Math.max(itemEnd, trialEnd, Math.floor(now.getTime() / 1000));
  return new Date(maxUnix * 1000);
}

function isChargeCompromised(charge: Stripe.Charge): boolean {
  return Boolean(
    charge.refunded || (charge.amount_refunded ?? 0) > 0 || charge.disputed,
  );
}

async function isQualifyingInvoiceStillValid(
  stripeClient: Stripe,
  invoiceId: string,
): Promise<boolean> {
  const invoice = await stripeClient.invoices.retrieve(invoiceId);
  if (invoice.status !== "paid" || (invoice.amount_paid ?? 0) <= 0) {
    return false;
  }

  const payments = await stripeClient.invoicePayments.list({
    invoice: invoiceId,
    status: "paid",
    expand: [
      "data.payment.payment_intent.latest_charge",
      "data.payment.charge",
    ],
  });

  for (const ip of payments.data) {
    if (ip.payment.type === "charge" && ip.payment.charge) {
      const charge =
        typeof ip.payment.charge === "string"
          ? await stripeClient.charges.retrieve(ip.payment.charge)
          : ip.payment.charge;
      if (isChargeCompromised(charge)) {
        return false;
      }
    } else if (
      ip.payment.type === "payment_intent" &&
      ip.payment.payment_intent
    ) {
      const pi =
        typeof ip.payment.payment_intent === "string"
          ? await stripeClient.paymentIntents.retrieve(
              ip.payment.payment_intent,
              { expand: ["latest_charge"] },
            )
          : ip.payment.payment_intent;
      if (pi.latest_charge) {
        const charge =
          typeof pi.latest_charge === "string"
            ? await stripeClient.charges.retrieve(pi.latest_charge)
            : pi.latest_charge;
        if (isChargeCompromised(charge)) {
          return false;
        }
      }
    }
  }

  return true;
}

export interface ProcessReferralsSummary {
  applied: number;
  deferred: number;
  voided: number;
  failed: number;
  expired: number;
}

export async function processMatureReferrals(
  db: Context["db"],
  opts: { stripe?: Stripe | null; now?: Date } = {},
): Promise<ProcessReferralsSummary> {
  const summary: ProcessReferralsSummary = {
    applied: 0,
    deferred: 0,
    voided: 0,
    failed: 0,
    expired: 0,
  };

  if (!serverConfig.referrals.enabled) {
    return summary;
  }

  const stripeClient = opts.stripe !== undefined ? opts.stripe : defaultStripe;
  if (!stripeClient) {
    return summary;
  }

  const now = opts.now ?? new Date();
  const staleThreshold = new Date(now.getTime() - STALE_APPLYING_TIMEOUT_MS);

  // Exclude fresh pending_hold rows whose referrer already has an applying or
  // retrying row so blocked rows can never fill the batch and starve recovery
  // or other referrers. Prioritize rows already mid-flight/retrying first.
  const blockedReferrerIds = db
    .select({ referrerUserId: referrals.referrerUserId })
    .from(referrals)
    .where(
      and(
        isNotNull(referrals.referrerUserId),
        or(
          eq(referrals.status, "applying"),
          and(
            eq(referrals.status, "pending_hold"),
            isNotNull(referrals.targetPeriodEnd),
          ),
        ),
      ),
    );

  const dueRetry = or(
    isNull(referrals.nextRetryAt),
    lte(referrals.nextRetryAt, now),
  );

  const candidates = await db.query.referrals.findMany({
    where: or(
      and(
        eq(referrals.status, "applying"),
        lte(referrals.modifiedAt, staleThreshold),
      ),
      and(
        eq(referrals.status, "pending_hold"),
        isNotNull(referrals.targetPeriodEnd),
        lte(referrals.eligibleAt, now),
        dueRetry,
      ),
      and(
        eq(referrals.status, "pending_hold"),
        isNull(referrals.targetPeriodEnd),
        lte(referrals.eligibleAt, now),
        dueRetry,
        or(
          isNull(referrals.referrerUserId),
          notInArray(referrals.referrerUserId, blockedReferrerIds),
        ),
      ),
    ),
    orderBy: [
      desc(
        sql`case when ${referrals.status} = 'applying' or ${referrals.targetPeriodEnd} is not null then 1 else 0 end`,
      ),
      asc(referrals.eligibleAt),
      asc(referrals.createdAt),
    ],
    limit: 50,
  });

  for (const candidate of candidates) {
    if (!candidate.referrerUserId || !candidate.referredUserId) {
      // If the referred user was deleted after a Stripe target was already
      // persisted, reconcile a completed extension before voiding.
      if (
        candidate.referrerUserId &&
        candidate.targetSubscriptionId &&
        candidate.targetPeriodEnd
      ) {
        try {
          const currentSub = await stripeClient.subscriptions.retrieve(
            candidate.targetSubscriptionId,
          );
          if (currentSub.metadata?.last_referral_reward_id === candidate.id) {
            const reconciled = await db
              .update(referrals)
              .set({
                status: "rewarded",
                nextRetryAt: null,
                rewardedAt: now,
                modifiedAt: now,
              })
              .where(
                and(
                  eq(referrals.id, candidate.id),
                  or(
                    eq(referrals.status, "pending_hold"),
                    and(
                      eq(referrals.status, "applying"),
                      lte(referrals.modifiedAt, staleThreshold),
                    ),
                  ),
                ),
              )
              .returning({ id: referrals.id });
            if (reconciled.length > 0) {
              logEvent({
                "event.name": "referral.reward_applied",
                "user.id": candidate.referrerUserId,
                "referral.id": candidate.id,
              });
              summary.applied++;
            }
            continue;
          }
        } catch {
          continue;
        }
      }

      const voided = await db
        .update(referrals)
        .set({
          status: "voided",
          voidReason: "user_deleted",
          modifiedAt: now,
        })
        .where(
          and(
            eq(referrals.id, candidate.id),
            or(
              eq(referrals.status, "pending_hold"),
              and(
                eq(referrals.status, "applying"),
                lte(referrals.modifiedAt, staleThreshold),
              ),
            ),
          ),
        )
        .returning({ id: referrals.id });
      if (voided.length > 0) {
        logEvent({
          "event.name": "referral.voided",
          "referral.id": candidate.id,
          "referral.void_reason": "user_deleted",
        });
        summary.voided++;
      }
      continue;
    }

    // Atomically claim the row AND serialize per referrerUserId so two workers
    // never concurrently compute the same trial_end for the same subscription.
    const claimed = await db.transaction(
      (trx) => {
        const row = trx
          .select()
          .from(referrals)
          .where(
            and(
              eq(referrals.id, candidate.id),
              or(
                and(
                  eq(referrals.status, "pending_hold"),
                  lte(referrals.eligibleAt, now),
                  or(
                    isNull(referrals.nextRetryAt),
                    lte(referrals.nextRetryAt, now),
                  ),
                ),
                and(
                  eq(referrals.status, "applying"),
                  lte(referrals.modifiedAt, staleThreshold),
                ),
              ),
            ),
          )
          .get();

        if (!row || !row.referrerUserId) {
          return null;
        }

        // Block sibling rewards while another reward for the same referrer is
        // actively applying OR retrying an already-persisted targetPeriodEnd so
        // a later reward cannot compute the same target and consume the earlier
        // reward's month.
        const siblingInFlight = trx
          .select({ id: referrals.id })
          .from(referrals)
          .where(
            and(
              eq(referrals.referrerUserId, row.referrerUserId),
              ne(referrals.id, row.id),
              or(
                eq(referrals.status, "applying"),
                and(
                  eq(referrals.status, "pending_hold"),
                  isNotNull(referrals.targetPeriodEnd),
                ),
              ),
            ),
          )
          .get();
        if (siblingInFlight) {
          return null;
        }

        trx
          .update(referrals)
          .set({
            status: "applying",
            modifiedAt: now,
          })
          .where(eq(referrals.id, row.id))
          .run();

        return row;
      },
      { behavior: "immediate" },
    );

    if (!claimed || !claimed.referrerUserId || !claimed.referredUserId) {
      continue;
    }

    const defer = async (clearTarget = false) => {
      const baseTime = (claimed.eligibleAt ?? claimed.createdAt).getTime();
      const targetReset = clearTarget
        ? { targetSubscriptionId: null, targetPeriodEnd: null }
        : {};
      if (now.getTime() - baseTime >= DEFERRED_REWARD_EXPIRY_MS) {
        await db
          .update(referrals)
          .set({
            status: "expired",
            nextRetryAt: null,
            ...targetReset,
            modifiedAt: now,
          })
          .where(eq(referrals.id, claimed.id));
        summary.expired++;
        return;
      }

      await db
        .update(referrals)
        .set({
          status: "pending_hold",
          nextRetryAt: new Date(now.getTime() + INELIGIBLE_DEFER_MS),
          ...targetReset,
          modifiedAt: now,
        })
        .where(eq(referrals.id, claimed.id));
      summary.deferred++;
    };

    try {
      let targetSubscriptionId = claimed.targetSubscriptionId;
      let targetPeriodEnd = claimed.targetPeriodEnd;
      let recoveredSub: Stripe.Subscription | null = null;

      // If a previous attempt persisted a Stripe target, check Stripe's
      // reward metadata receipt first so an already-applied extension is
      // reconciled even after Stripe prunes the 24-hour idempotency key,
      // without mistaking a normal paid renewal for a free month.
      if (targetSubscriptionId && targetPeriodEnd) {
        recoveredSub =
          await stripeClient.subscriptions.retrieve(targetSubscriptionId);
        if (recoveredSub.metadata?.last_referral_reward_id === claimed.id) {
          await db
            .update(referrals)
            .set({
              status: "rewarded",
              nextRetryAt: null,
              rewardedAt: now,
              modifiedAt: now,
            })
            .where(eq(referrals.id, claimed.id));
          logEvent({
            "event.name": "referral.reward_applied",
            "user.id": claimed.referrerUserId,
            "referral.id": claimed.id,
          });
          summary.applied++;
          continue;
        }
      }

      // Stripe has not applied this reward yet; verify the referred user's
      // payment is still active and unrefunded before extending.
      const referredSub = await db.query.subscriptions.findFirst({
        where: eq(subscriptions.userId, claimed.referredUserId),
        columns: { status: true },
      });
      const referredStillActive =
        referredSub?.status === "active" || referredSub?.status === "trialing";
      const invoiceValid = claimed.qualifyingInvoiceId
        ? await isQualifyingInvoiceStillValid(
            stripeClient,
            claimed.qualifyingInvoiceId,
          )
        : true;

      if (!referredStillActive || !invoiceValid) {
        const reason = !invoiceValid ? "refunded" : "canceled_during_hold";
        await db
          .update(referrals)
          .set({
            status: "voided",
            voidReason: reason,
            targetSubscriptionId: null,
            targetPeriodEnd: null,
            modifiedAt: now,
          })
          .where(eq(referrals.id, claimed.id));
        logEvent({
          "event.name": "referral.voided",
          "user.id": claimed.referredUserId,
          "referral.id": claimed.id,
          "referral.void_reason": reason,
        });
        summary.voided++;
        continue;
      }

      if (!targetSubscriptionId || !targetPeriodEnd) {
        const eligibility = await getReferrerEligibility(
          db,
          claimed.referrerUserId,
        );
        if (!eligibility.eligible) {
          await defer();
          continue;
        }

        const currentSub = await stripeClient.subscriptions.retrieve(
          eligibility.stripeSubscriptionId,
        );
        if (
          (currentSub.status !== "active" &&
            currentSub.status !== "trialing") ||
          currentSub.cancel_at_period_end
        ) {
          await defer();
          continue;
        }

        const currentEffectiveEnd = getStripeSubscriptionEffectiveEnd(
          currentSub,
          now,
        );
        const computedTarget = addMonthsUtc(
          currentEffectiveEnd,
          REFERRAL_REWARD_MONTHS,
        );
        if (
          computedTarget.getTime() - now.getTime() >
          MAX_STRIPE_TRIAL_EXTENSION_MS
        ) {
          await defer();
          continue;
        }

        // Persist the target subscription & absolute trial_end BEFORE calling
        // Stripe so any crash or retry resends the exact same parameters with
        // the same idempotency key.
        targetSubscriptionId = eligibility.stripeSubscriptionId;
        targetPeriodEnd = computedTarget;
        await db
          .update(referrals)
          .set({
            targetSubscriptionId,
            targetPeriodEnd,
            modifiedAt: now,
          })
          .where(eq(referrals.id, claimed.id));
      } else if (recoveredSub) {
        if (
          (recoveredSub.status !== "active" &&
            recoveredSub.status !== "trialing") ||
          recoveredSub.cancel_at_period_end
        ) {
          await defer(true);
          continue;
        }

        // If a regular paid renewal advanced current_period_end past our
        // unapplied target before this retry, advance targetPeriodEnd from the
        // new period end so the referrer still gets a full free month.
        const currentEffectiveEnd = getStripeSubscriptionEffectiveEnd(
          recoveredSub,
          now,
        );
        if (currentEffectiveEnd.getTime() >= targetPeriodEnd.getTime()) {
          const recomputedTarget = addMonthsUtc(
            currentEffectiveEnd,
            REFERRAL_REWARD_MONTHS,
          );
          if (
            recomputedTarget.getTime() - now.getTime() >
            MAX_STRIPE_TRIAL_EXTENSION_MS
          ) {
            await defer(true);
            continue;
          }
          targetPeriodEnd = recomputedTarget;
          await db
            .update(referrals)
            .set({
              targetPeriodEnd,
              modifiedAt: now,
            })
            .where(eq(referrals.id, claimed.id));
        }
      }

      const targetUnix = Math.floor(targetPeriodEnd.getTime() / 1000);
      await stripeClient.subscriptions.update(
        targetSubscriptionId,
        {
          trial_end: targetUnix,
          proration_behavior: "none",
          metadata: {
            last_referral_reward_id: claimed.id,
          },
        },
        {
          idempotencyKey: `referral_reward_${claimed.id}_${targetUnix}`,
        },
      );

      await db
        .update(referrals)
        .set({
          status: "rewarded",
          nextRetryAt: null,
          rewardedAt: now,
          modifiedAt: now,
        })
        .where(eq(referrals.id, claimed.id));

      logEvent({
        "event.name": "referral.reward_applied",
        "user.id": claimed.referrerUserId,
        "referral.id": claimed.id,
      });

      const referrerUser = await db.query.users.findFirst({
        where: eq(users.id, claimed.referrerUserId),
        columns: { email: true, name: true },
      });
      if (referrerUser) {
        void sendReferralRewardEmail(
          referrerUser.email,
          referrerUser.name,
          REFERRAL_REWARD_MONTHS,
          targetPeriodEnd,
        ).catch((error) => {
          console.error("Failed to send referral reward email:", error);
        });
      }

      summary.applied++;
    } catch (error) {
      const nextAttempt = claimed.attemptCount + 1;
      const exhausted = nextAttempt >= MAX_REWARD_ATTEMPTS;
      const backoffMs = 5 * 60 * 1000 * Math.pow(2, nextAttempt - 1);
      const errorCode =
        error &&
        typeof error === "object" &&
        "code" in error &&
        typeof error.code === "string"
          ? error.code
          : error instanceof Error
            ? error.name
            : "unknown";

      console.error(
        `Failed to apply referral reward ${claimed.id} (attempt ${nextAttempt}/${MAX_REWARD_ATTEMPTS}):`,
        error,
      );

      await db
        .update(referrals)
        .set({
          status: exhausted ? "failed" : "pending_hold",
          attemptCount: nextAttempt,
          nextRetryAt: exhausted ? null : new Date(now.getTime() + backoffMs),
          modifiedAt: now,
        })
        .where(eq(referrals.id, claimed.id));

      logEvent({
        "event.name": "referral.reward_failed",
        "user.id": claimed.referrerUserId,
        "referral.id": claimed.id,
        "referral.attempt_count": nextAttempt,
        "referral.exhausted": exhausted,
        "referral.error_code": errorCode,
      });

      summary.failed++;
    }
  }

  return summary;
}
