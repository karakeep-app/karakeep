import { TRPCError } from "@trpc/server";
import { count, eq, inArray, sum } from "drizzle-orm";
import type Stripe from "stripe";
import { z } from "zod";

import {
  assets,
  bookmarks,
  inAppSubscriptions,
  subscriptions,
  users,
} from "@karakeep/db/schema";
import { addLogFields } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";

import {
  createAdminScopedProcedure,
  createEventLogMiddleware,
  publicProcedure,
  router,
  createRateLimitMiddleware,
  createScopedAuthedProcedure,
} from "../index";
import {
  getRevenueCatWebhookAppUserIds,
  isValidRevenueCatWebhookAuthorization,
  syncRevenueCatDataToDatabase,
  zRevenueCatWebhookBody,
} from "../lib/revenueCat";
import {
  qualifyReferralOnPayment,
  voidPendingReferral,
} from "../lib/referrals";
import {
  extractStripeId,
  getStripe,
  isPaidSubscriptionInvoice,
  processStripeWebhookEvent,
  requireStripeConfig,
  syncStripeDataToDatabase,
} from "../lib/stripe";
import {
  applyUserTierQuotas,
  isPaidStatus,
} from "../lib/subscriptionEntitlements";

const subscriptionsProcedure = createScopedAuthedProcedure("subscriptions");
const adminSubscriptionsProcedure = createAdminScopedProcedure("subscriptions");

export const subscriptionsRouter = router({
  getSubscriptionStatus: subscriptionsProcedure.query(async ({ ctx }) => {
    const [user, subscription, inAppSubscription] = await Promise.all([
      ctx.db.query.users.findFirst({
        where: eq(users.id, ctx.user.id),
        columns: {
          manualTierName: true,
        },
      }),
      ctx.db.query.subscriptions.findFirst({
        where: eq(subscriptions.userId, ctx.user.id),
      }),
      ctx.db.query.inAppSubscriptions.findFirst({
        where: eq(inAppSubscriptions.userId, ctx.user.id),
      }),
    ]);
    const manualTierName = user?.manualTierName ?? null;

    // Report the subscription that's currently granting the paid tier. If
    // none is, prefer reporting the Stripe one, as it has the richer status.
    const stripeActive = isPaidStatus(subscription?.status);
    const inAppActive = inAppSubscription?.status === "active";

    if (inAppSubscription && (inAppActive || !subscription) && !stripeActive) {
      return {
        tier: manualTierName
          ? ("custom" as const)
          : inAppActive
            ? ("paid" as const)
            : ("free" as const),
        manualTierName,
        status: inAppActive
          ? inAppSubscription.billingIssue
            ? ("past_due" as const)
            : ("active" as const)
          : ("canceled" as const),
        startDate: inAppSubscription.startDate,
        endDate: inAppSubscription.endDate,
        hasActiveSubscription: inAppActive,
        paymentFailed: inAppActive && inAppSubscription.billingIssue,
        cancelAtPeriodEnd: inAppSubscription.cancelAtPeriodEnd,
        provider: "in_app" as const,
        store: inAppSubscription.store,
      };
    }

    if (!subscription) {
      return {
        tier: manualTierName ? ("custom" as const) : ("free" as const),
        manualTierName,
        status: null,
        startDate: null,
        endDate: null,
        hasActiveSubscription: false,
        paymentFailed: false,
        cancelAtPeriodEnd: false,
        provider: null,
        store: null,
      };
    }

    return {
      tier: manualTierName ? ("custom" as const) : subscription.tier,
      manualTierName,
      status: subscription.status,
      startDate: subscription.startDate,
      endDate: subscription.endDate,
      hasActiveSubscription: stripeActive,
      paymentFailed: subscription.status === "past_due",
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd || false,
      provider: "stripe" as const,
      store: null,
    };
  }),

  getSubscriptionPrice: subscriptionsProcedure.query(async () => {
    const { stripe, priceId, yearlyPriceId } = await requireStripeConfig();

    const monthlyPrice = await stripe.prices.retrieve(priceId);

    const result: {
      monthly: { priceId: string; currency: string; amount: number | null };
      yearly: {
        priceId: string;
        currency: string;
        amount: number | null;
      } | null;
    } = {
      monthly: {
        priceId: monthlyPrice.id,
        currency: monthlyPrice.currency,
        amount: monthlyPrice.unit_amount,
      },
      yearly: null,
    };

    if (yearlyPriceId) {
      const yearlyPrice = await stripe.prices.retrieve(yearlyPriceId);
      result.yearly = {
        priceId: yearlyPrice.id,
        currency: yearlyPrice.currency,
        amount: yearlyPrice.unit_amount,
      };
    }

    return result;
  }),

  createCheckoutSession: subscriptionsProcedure
    .use(createEventLogMiddleware("subscription.checkout_started"))
    .input(
      z
        .object({
          billingPeriod: z.enum(["monthly", "yearly"]).default("monthly"),
        })
        .prefault({}),
    )
    .mutation(async ({ ctx, input }) => {
      addLogFields<"subscription.checkout_started">({
        "subscription.billing_period": input.billingPeriod,
      });
      const { stripe, priceId, yearlyPriceId } = await requireStripeConfig();

      const selectedPriceId =
        input.billingPeriod === "yearly" && yearlyPriceId
          ? yearlyPriceId
          : priceId;

      const user = await ctx.db.query.users.findFirst({
        where: eq(users.id, ctx.user.id),
        columns: {
          email: true,
        },
        with: {
          subscription: true,
          inAppSubscription: true,
        },
      });

      if (!user) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "User not found",
        });
      }

      const existingSubscription = user.subscription;

      if (isPaidStatus(existingSubscription?.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "User already has an active subscription",
        });
      }

      if (user.inAppSubscription?.status === "active") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "User already has an active subscription through the mobile app",
        });
      }

      let customerId = existingSubscription?.stripeCustomerId;

      if (!customerId) {
        const customer = await stripe.customers.create({
          email: user.email,
          metadata: {
            userId: ctx.user.id,
          },
        });
        customerId = customer.id;

        if (!existingSubscription) {
          await ctx.db.insert(subscriptions).values({
            userId: ctx.user.id,
            stripeCustomerId: customerId,
            status: "unpaid",
          });
        } else {
          await ctx.db
            .update(subscriptions)
            .set({ stripeCustomerId: customerId })
            .where(eq(subscriptions.userId, ctx.user.id));
        }
      }

      // managed_payments is a Stripe preview feature not yet in the SDK types.
      const sessionParams: Stripe.Checkout.SessionCreateParams & {
        managed_payments: { enabled: boolean };
      } = {
        customer: customerId,
        line_items: [
          {
            price: selectedPriceId,
            quantity: 1,
          },
        ],
        mode: "subscription",
        success_url: `${serverConfig.publicUrl}/settings/subscription?success=true`,
        cancel_url: `${serverConfig.publicUrl}/settings/subscription?canceled=true`,
        metadata: {
          userId: ctx.user.id,
        },
        customer_update: {
          address: "auto",
        },
        allow_promotion_codes: true,
        managed_payments: {
          enabled: true,
        },
      };
      const session = await stripe.checkout.sessions.create(sessionParams);

      return {
        sessionId: session.id,
        url: session.url,
      };
    }),

  syncWithStripe: subscriptionsProcedure.mutation(async ({ ctx }) => {
    const subscription = await ctx.db.query.subscriptions.findFirst({
      where: eq(subscriptions.userId, ctx.user.id),
    });

    if (!subscription?.stripeCustomerId) {
      // No Stripe customer found for user
      return { success: true };
    }

    await syncStripeDataToDatabase(subscription.stripeCustomerId, ctx.db);
    return { success: true };
  }),

  createPortalSession: subscriptionsProcedure
    .use(createEventLogMiddleware("subscription.portal_opened"))
    .mutation(async ({ ctx }) => {
      const { stripe } = await requireStripeConfig();

      const subscription = await ctx.db.query.subscriptions.findFirst({
        where: eq(subscriptions.userId, ctx.user.id),
      });

      if (!subscription?.stripeCustomerId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "No Stripe customer found",
        });
      }

      const session = await stripe.billingPortal.sessions.create({
        customer: subscription.stripeCustomerId,
        return_url: `${serverConfig.publicUrl}/settings/subscription`,
      });

      return {
        url: session.url,
      };
    }),

  getQuotaUsage: subscriptionsProcedure.query(async ({ ctx }) => {
    const user = await ctx.db.query.users.findFirst({
      where: eq(users.id, ctx.user.id),
      columns: {
        bookmarkQuota: true,
        storageQuota: true,
      },
    });

    if (!user) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "User not found",
      });
    }

    // Get current bookmark count
    const [{ bookmarkCount }] = await ctx.db
      .select({ bookmarkCount: count() })
      .from(bookmarks)
      .where(eq(bookmarks.userId, ctx.user.id));

    // Get current storage usage
    const [{ storageUsed }] = await ctx.db
      .select({ storageUsed: sum(assets.size) })
      .from(assets)
      .where(eq(assets.userId, ctx.user.id));

    return {
      bookmarks: {
        used: bookmarkCount,
        quota: user.bookmarkQuota,
        unlimited: user.bookmarkQuota === null,
      },
      storage: {
        used: Number(storageUsed) || 0,
        quota: user.storageQuota,
        unlimited: user.storageQuota === null,
      },
    };
  }),

  // Grants a manually-managed tier (e.g. a collaboration with another
  // company). While set, Stripe sync won't downgrade the user's entitlements;
  // it's cleared automatically when the user gets an active Stripe
  // subscription. Pass manualTierName: null to revoke the grant and restore
  // the configured free-tier entitlements.
  updateSubscriptionTier: adminSubscriptionsProcedure
    .input(
      z.object({
        email: z.string().trim().toLowerCase().email(),
        manualTierName: z.string().trim().min(1).max(100).nullable(),
        bookmarkQuota: z.number().int().min(0).nullable().optional(),
        storageQuota: z.number().int().min(0).nullable().optional(),
        browserCrawlingEnabled: z.boolean().nullable().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const user = await ctx.db.query.users.findFirst({
        where: eq(users.email, input.email),
        columns: {
          id: true,
          emailVerified: true,
        },
        with: {
          subscription: true,
          inAppSubscription: true,
        },
      });

      if (!user) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "User not found",
        });
      }

      if (
        input.manualTierName &&
        serverConfig.auth.emailVerificationRequired &&
        !user.emailVerified
      ) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "User email is not verified",
        });
      }

      if (input.manualTierName && isPaidStatus(user.subscription?.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "User already has an active Stripe subscription",
        });
      }

      if (input.manualTierName && user.inAppSubscription?.status === "active") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "User already has an active in-app subscription",
        });
      }

      if (input.manualTierName === null) {
        // Fall back to the quotas of the user's subscriptions, if any.
        await ctx.db.transaction((trx) => {
          trx
            .update(users)
            .set({ manualTierName: null })
            .where(eq(users.id, user.id))
            .run();
          applyUserTierQuotas(trx, user.id);
        });
        return;
      }

      const updateData: Partial<typeof users.$inferInsert> = {
        manualTierName: input.manualTierName,
      };
      if (input.bookmarkQuota !== undefined) {
        updateData.bookmarkQuota = input.bookmarkQuota;
      }

      if (input.storageQuota !== undefined) {
        updateData.storageQuota = input.storageQuota;
      }

      if (input.browserCrawlingEnabled !== undefined) {
        updateData.browserCrawlingEnabled = input.browserCrawlingEnabled;
      }

      await ctx.db.update(users).set(updateData).where(eq(users.id, user.id));
    }),

  // Called by the mobile app right after a purchase/restore so that the
  // entitlement is reflected without waiting for the RevenueCat webhook.
  syncWithRevenueCat: subscriptionsProcedure
    // Each sync makes two requests against RevenueCat's API, whose rate
    // limit is shared by all users and the webhook.
    .use(
      createRateLimitMiddleware({
        name: "subscriptions.syncWithRevenueCat",
        windowMs: 60 * 1000,
        maxRequests: 10,
      }),
    )
    .mutation(async ({ ctx }) => {
      if (!serverConfig.revenueCat.isConfigured) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "In-app purchases are not configured",
        });
      }

      const state = await syncRevenueCatDataToDatabase(ctx.user.id, ctx.db);
      return {
        success: true,
        hasActiveSubscription: state?.status === "active",
      };
    }),

  handleRevenueCatWebhook: publicProcedure
    .use(createEventLogMiddleware("subscription.in_app_webhook_received"))
    .input(
      z.object({
        body: z.string(),
        authorization: z.string().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (!serverConfig.revenueCat.isConfigured) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "RevenueCat is not configured",
        });
      }

      if (!isValidRevenueCatWebhookAuthorization(input.authorization)) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Invalid authorization",
        });
      }

      let event;
      try {
        event = zRevenueCatWebhookBody.parse(JSON.parse(input.body)).event;
      } catch {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid webhook body",
        });
      }

      addLogFields<"subscription.in_app_webhook_received">({
        "revenuecat.event_type": event.type,
      });

      // The event payload is only used as a trigger; the subscriber state is
      // always re-fetched from RevenueCat. Ignore IDs that aren't Karakeep
      // users (e.g. anonymous RevenueCat users).
      const appUserIds = getRevenueCatWebhookAppUserIds(event);
      const knownUsers =
        appUserIds.length > 0
          ? await ctx.db.query.users.findMany({
              where: inArray(users.id, appUserIds),
              columns: { id: true },
            })
          : [];

      try {
        for (const user of knownUsers) {
          await syncRevenueCatDataToDatabase(user.id, ctx.db);
        }
      } catch (error) {
        console.error("Error processing RevenueCat webhook:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Internal server error",
        });
      }

      addLogFields<"subscription.in_app_webhook_received">({
        "revenuecat.synced_users_count": knownUsers.length,
      });
      return { received: true };
    }),

  handleWebhook: publicProcedure
    .use(createEventLogMiddleware("subscription.webhook_received"))
    .input(
      z.object({
        body: z.string(),
        signature: z.string(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const stripe = await getStripe();
      if (!stripe || !serverConfig.stripe.webhookSecret) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Stripe is not configured",
        });
      }

      let event: Stripe.Event;

      try {
        event = stripe.webhooks.constructEvent(
          input.body,
          input.signature,
          serverConfig.stripe.webhookSecret,
        );
      } catch (err) {
        console.error("Webhook signature verification failed:", err);
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid signature",
        });
      }

      addLogFields<"subscription.webhook_received">({
        "stripe.event_type": event.type,
      });

      try {
        await processStripeWebhookEvent(event, ctx.db, {
          onEventProcessed: async ({
            customerId,
            invoiceId,
            paymentIntentId,
          }) => {
            if (
              !serverConfig.referrals.enabled ||
              (!isPaidSubscriptionInvoice(event) &&
                event.type !== "charge.refunded" &&
                event.type !== "charge.dispute.created")
            ) {
              return;
            }

            const subRow = await ctx.db.query.subscriptions.findFirst({
              where: eq(subscriptions.stripeCustomerId, customerId),
              columns: { userId: true },
            });
            if (!subRow) {
              return;
            }

            if (isPaidSubscriptionInvoice(event) && invoiceId) {
              await qualifyReferralOnPayment(ctx.db, {
                referredUserId: subRow.userId,
                invoiceId,
              });
            } else if (
              event.type === "charge.refunded" ||
              event.type === "charge.dispute.created"
            ) {
              let resolvedInvoiceId = invoiceId;
              if (!resolvedInvoiceId && paymentIntentId && stripe) {
                const payments = await stripe.invoicePayments.list({
                  payment: {
                    type: "payment_intent",
                    payment_intent: paymentIntentId,
                  },
                  limit: 1,
                });
                resolvedInvoiceId = extractStripeId(payments.data[0]?.invoice);
              }
              if (resolvedInvoiceId) {
                await voidPendingReferral(ctx.db, {
                  referredUserId: subRow.userId,
                  reason:
                    event.type === "charge.refunded" ? "refunded" : "disputed",
                  invoiceId: resolvedInvoiceId,
                });
              }
            }
          },
        });
        return { received: true };
      } catch (error) {
        console.error("Error processing webhook:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Internal server error",
        });
      }
    }),
});
