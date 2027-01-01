// Thanks to @t3dotgg for the recommendations (https://github.com/t3dotgg/stripe-recommendations)!

import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";

import { subscriptions, users } from "@karakeep/db/schema";
import { addLogFields, withEventLog } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";

import type { Context } from "../index";
import { applyUserTierQuotas, isPaidStatus } from "./subscriptionEntitlements";
import { createSyncQueue } from "./syncQueue";

function parseStripeApiBaseUrl(
  baseUrl: string | undefined,
): Pick<Stripe.StripeConfig, "host" | "port" | "protocol"> {
  if (!baseUrl) {
    return {};
  }
  const url = new URL(baseUrl);
  const protocol = url.protocol === "http:" ? "http" : "https";
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : protocol === "http" ? 80 : 443,
    protocol,
  };
}

let stripePromise: Promise<Stripe | null> | undefined;

export function getStripe(): Promise<Stripe | null> {
  if (!serverConfig.stripe.secretKey) {
    return Promise.resolve(null);
  }
  stripePromise ??= import("stripe")
    .then(
      ({ default: StripeCtor }) =>
        new StripeCtor(serverConfig.stripe.secretKey!, {
          // @ts-expect-error overrides the pinned API version
          apiVersion: "2025-06-30.basil; managed_payments_preview=v1",
          ...parseStripeApiBaseUrl(serverConfig.stripe.apiBaseUrl),
        }),
    )
    .catch((err) => {
      stripePromise = undefined;
      throw err;
    });
  return stripePromise;
}

export async function requireStripeConfig() {
  const stripe = await getStripe();
  if (!stripe || !serverConfig.stripe.priceId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Stripe is not configured. Please contact your administrator.",
    });
  }
  return {
    stripe,
    priceId: serverConfig.stripe.priceId,
    yearlyPriceId: serverConfig.stripe.yearlyPriceId,
  };
}

// Taken from https://github.com/t3dotgg/stripe-recommendations

const allowedEvents: Stripe.Event.Type[] = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.pending_update_applied",
  "customer.subscription.pending_update_expired",
  "customer.subscription.trial_will_end",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.payment_action_required",
  "invoice.upcoming",
  "invoice.marked_uncollectible",
  "invoice.payment_succeeded",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "payment_intent.canceled",
  "charge.refunded",
  "charge.dispute.created",
];

type SubscriptionTransition =
  | "upgrade"
  | "downgrade"
  | "renewed"
  | "scheduled_cancellation"
  | "resubscribe"
  | "payment_failed"
  | "no_change";

function computeSubscriptionTransition(
  prev: { tier?: string; status?: string | null; cancelAtPeriodEnd?: boolean },
  next: { tier: string; status: string; cancelAtPeriodEnd: boolean },
): SubscriptionTransition {
  const wasPaid = prev.tier === "paid";
  const isPaid = next.tier === "paid";
  if (!wasPaid && isPaid) {
    return prev.status === "past_due" ? "renewed" : "upgrade";
  }
  if (wasPaid && !isPaid) {
    return "downgrade";
  }
  if (prev.status !== "past_due" && next.status === "past_due") {
    return "payment_failed";
  }
  if (!prev.cancelAtPeriodEnd && next.cancelAtPeriodEnd) {
    return "scheduled_cancellation";
  }
  if (prev.cancelAtPeriodEnd && !next.cancelAtPeriodEnd) {
    return "resubscribe";
  }
  if (prev.status !== next.status) {
    return "renewed";
  }
  return "no_change";
}

const enqueueSync =
  createSyncQueue<Awaited<ReturnType<typeof fetchAndStoreStripeState>>>();

/**
 * Fetches the customer's subscriptions from Stripe (the source of truth) and
 * mirrors them into the database, updating the user's quotas accordingly.
 *
 * Syncs of the same customer are queued, see createSyncQueue.
 */
export function syncStripeDataToDatabase(
  customerId: string,
  db: Context["db"],
) {
  return enqueueSync(customerId, () =>
    fetchAndStoreStripeState(customerId, db),
  );
}

async function fetchAndStoreStripeState(customerId: string, db: Context["db"]) {
  return withEventLog("subscription.synced", async () => {
    addLogFields<"subscription.synced">({
      "stripe.customer_id": customerId,
    });

    const stripe = await getStripe();
    if (!stripe) {
      throw new Error("Stripe is not configured");
    }

    const existingSubscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.stripeCustomerId, customerId),
    });
    const prevTier = existingSubscription?.tier;
    const prevStatus = existingSubscription?.status;
    const prevCancelAtPeriodEnd =
      existingSubscription?.cancelAtPeriodEnd ?? false;

    if (!existingSubscription) {
      console.warn(
        `Ignoring Stripe webhook for unknown customer ID ${customerId}`,
      );
      addLogFields<"subscription.synced">({
        "subscription.sync_skipped_reason": "unknown_customer",
      });
      return;
    }

    addLogFields<"subscription.synced">({
      "user.id": existingSubscription.userId,
      "subscription.prev_tier": prevTier,
      "subscription.prev_status": prevStatus ?? undefined,
    });

    const user = await db.query.users.findFirst({
      where: eq(users.id, existingSubscription.userId),
      columns: {
        manualTierName: true,
      },
    });
    const manualTierName = user?.manualTierName ?? null;

    try {
      const subscriptionsList = await stripe.subscriptions.list({
        customer: customerId,
        limit: 100,
        status: "all",
      });

      if (subscriptionsList.data.length === 0) {
        if (manualTierName) {
          // The user's entitlements were granted manually (e.g. through a
          // collaboration); don't downgrade them to the free tier.
          addLogFields<"subscription.synced">({
            "subscription.sync_skipped_reason": "manual_tier",
          });
          return;
        }
        await db.transaction((trx) => {
          trx
            .update(subscriptions)
            .set({
              status: "canceled",
              tier: "free",
              stripeSubscriptionId: null,
              priceId: null,
              cancelAtPeriodEnd: false,
              startDate: null,
              endDate: null,
            })
            .where(eq(subscriptions.stripeCustomerId, customerId))
            .run();

          // Moves the user to the free tier, unless they're still entitled to
          // the paid tier through an in-app purchase.
          applyUserTierQuotas(trx, existingSubscription.userId);
        });
        addLogFields<"subscription.synced">({
          "subscription.tier": "free",
          "subscription.status": "canceled",
          "subscription.cancel_at_period_end": false,
          "subscription.transition": computeSubscriptionTransition(
            {
              tier: prevTier,
              status: prevStatus,
              cancelAtPeriodEnd: prevCancelAtPeriodEnd,
            },
            { tier: "free", status: "canceled", cancelAtPeriodEnd: false },
          ),
        });
        return;
      }

      // A customer can have more than one subscription. For example, while
      // upgrading from a monthly to a yearly plan the old monthly subscription
      // lingers until its period ends. The subscription that reflects the
      // user's entitlement is the paid one whose period extends
      // furthest into the future: when the old monthly plan is finally
      // canceled it fires `customer.subscription.deleted`, and a naive
      // `data[0]` (or `limit: 1`) can pick up that canceled subscription and
      // wrongly downgrade a user who still has an active yearly plan. Prefer
      // the paid subscription with the latest end date, and only fall back to
      // the newest one when none are paid.
      const periodEnd = (sub: Stripe.Subscription) =>
        sub.items.data[0]?.current_period_end ?? 0;
      const activeSubscriptions = subscriptionsList.data.filter((sub) =>
        isPaidStatus(sub.status),
      );
      const subscription =
        activeSubscriptions.length > 0
          ? activeSubscriptions.reduce((latest, sub) =>
              periodEnd(sub) > periodEnd(latest) ? sub : latest,
            )
          : subscriptionsList.data[0];
      const subscriptionItem = subscription.items.data[0];

      const subData = {
        stripeSubscriptionId: subscription.id,
        status: subscription.status,
        tier: isPaidStatus(subscription.status)
          ? ("paid" as const)
          : ("free" as const),
        priceId: subscription.items.data[0]?.price.id || null,
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        startDate: subscriptionItem.current_period_start
          ? new Date(subscriptionItem.current_period_start * 1000)
          : null,
        endDate: subscriptionItem.current_period_end
          ? new Date(subscriptionItem.current_period_end * 1000)
          : null,
      };

      if (subData.tier === "free" && manualTierName) {
        // The user's entitlements were granted manually (e.g. through a
        // collaboration); don't downgrade them to the free tier.
        addLogFields<"subscription.synced">({
          "subscription.sync_skipped_reason": "manual_tier",
        });
        return;
      }

      await db.transaction((trx) => {
        trx
          .update(subscriptions)
          .set(subData)
          .where(eq(subscriptions.stripeCustomerId, customerId))
          .run();

        // An active subscription enables the paid tier quotas (and supersedes
        // a manually granted tier). Otherwise, the user goes back to the free
        // tier unless they have an active in-app purchase.
        applyUserTierQuotas(trx, existingSubscription.userId);
      });

      addLogFields<"subscription.synced">({
        "subscription.tier": subData.tier,
        "subscription.status": subData.status,
        "subscription.cancel_at_period_end": subData.cancelAtPeriodEnd,
        "subscription.transition": computeSubscriptionTransition(
          {
            tier: prevTier,
            status: prevStatus,
            cancelAtPeriodEnd: prevCancelAtPeriodEnd,
          },
          {
            tier: subData.tier,
            status: subData.status,
            cancelAtPeriodEnd: subData.cancelAtPeriodEnd,
          },
        ),
      });

      return subData;
    } catch (error) {
      console.error("Error syncing Stripe data:", error);
      throw error;
    }
  });
}

export function extractStripeId(
  val: string | { id?: string } | null | undefined,
): string | null {
  return typeof val === "string"
    ? val
    : val && typeof val.id === "string"
      ? val.id
      : null;
}

export function isPaidSubscriptionInvoice(event: Stripe.Event): boolean {
  if (event.type !== "invoice.paid") {
    return false;
  }
  const invoice = event.data.object as Stripe.Invoice & {
    subscription?: string | { id?: string } | null;
  };
  const hasSubscription = Boolean(
    invoice.subscription || invoice.parent?.subscription_details?.subscription,
  );
  return hasSubscription && (invoice.amount_paid ?? 0) > 0;
}

async function resolveStripeEventIds(event: Stripe.Event): Promise<{
  customerId: string | null;
  invoiceId: string | null;
  paymentIntentId: string | null;
}> {
  if (event.type === "charge.dispute.created") {
    const dispute = event.data.object;
    let customerId: string | null = null;
    let paymentIntentId = extractStripeId(dispute.payment_intent);

    if (typeof dispute.charge === "object") {
      customerId = extractStripeId(dispute.charge.customer);
      paymentIntentId =
        paymentIntentId ?? extractStripeId(dispute.charge.payment_intent);
    } else if (typeof dispute.charge === "string") {
      const stripe = await getStripe();
      if (stripe) {
        const charge = await stripe.charges.retrieve(dispute.charge);
        customerId = extractStripeId(charge.customer);
        paymentIntentId =
          paymentIntentId ?? extractStripeId(charge.payment_intent);
      }
    }

    return { customerId, invoiceId: null, paymentIntentId };
  }

  if (event.type === "charge.refunded") {
    const charge = event.data.object;
    return {
      customerId: extractStripeId(charge.customer),
      invoiceId: null,
      paymentIntentId: extractStripeId(charge.payment_intent),
    };
  }

  const obj = event.data.object as {
    id?: string;
    customer?: string | { id?: string } | null;
  };
  return {
    customerId: extractStripeId(obj.customer),
    invoiceId:
      event.type === "invoice.paid" && typeof obj.id === "string"
        ? obj.id
        : null,
    paymentIntentId: null,
  };
}

export async function processStripeWebhookEvent(
  event: Stripe.Event,
  db: Context["db"],
  hooks?: {
    onEventProcessed?: (info: {
      customerId: string;
      invoiceId: string | null;
      paymentIntentId: string | null;
    }) => Promise<void>;
  },
) {
  if (!allowedEvents.includes(event.type)) {
    return;
  }

  if (
    !serverConfig.referrals.enabled &&
    (event.type === "charge.refunded" ||
      event.type === "charge.dispute.created")
  ) {
    return;
  }

  const { customerId, invoiceId, paymentIntentId } =
    await resolveStripeEventIds(event);

  if (typeof customerId !== "string") {
    if (
      event.type === "charge.refunded" ||
      event.type === "charge.dispute.created"
    ) {
      return;
    }
    throw new Error(
      `[STRIPE HOOK] Customer ID isn't string. Event type: ${event.type}`,
    );
  }

  addLogFields<"subscription.webhook_received">({
    "stripe.customer_id": customerId,
  });

  const result = await syncStripeDataToDatabase(customerId, db);

  await hooks?.onEventProcessed?.({
    customerId,
    invoiceId,
    paymentIntentId,
  });

  return result;
}
