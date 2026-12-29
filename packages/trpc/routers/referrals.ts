import { count, eq } from "drizzle-orm";

import { referrals } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";

import { createScopedAuthedProcedure, router } from "../index";
import {
  buildReferralShareUrl,
  getOrCreateReferralCode,
  getReferrerEligibility,
  REFERRAL_HOLD_DAYS,
  REFERRAL_REWARD_MONTHS,
} from "../lib/referrals";

const referralsProcedure = createScopedAuthedProcedure("subscriptions");

export const referralsAppRouter = router({
  getOverview: referralsProcedure.query(async ({ ctx }) => {
    if (!serverConfig.referrals.enabled) {
      return {
        enabled: false as const,
        eligible: false as const,
        ineligibleReason: "referrals_disabled" as const,
        shareUrl: null,
        freeMonthsEarned: 0,
        pendingCount: 0,
        holdDays: REFERRAL_HOLD_DAYS,
      };
    }

    const [eligibility, statusCounts] = await Promise.all([
      getReferrerEligibility(ctx.db, ctx.user.id),
      ctx.db
        .select({
          status: referrals.status,
          total: count(),
        })
        .from(referrals)
        .where(eq(referrals.referrerUserId, ctx.user.id))
        .groupBy(referrals.status),
    ]);

    const codeRow = eligibility.eligible
      ? await getOrCreateReferralCode(ctx.db, ctx.user.id)
      : null;

    let rewardedCount = 0;
    let pendingCount = 0;
    for (const row of statusCounts) {
      if (row.status === "rewarded") {
        rewardedCount = row.total;
      } else if (row.status === "pending_hold" || row.status === "applying") {
        pendingCount += row.total;
      }
    }

    return {
      enabled: true as const,
      eligible: eligibility.eligible,
      ineligibleReason: eligibility.eligible ? null : eligibility.reason,
      shareUrl: codeRow ? buildReferralShareUrl(codeRow.code) : null,
      freeMonthsEarned: rewardedCount * REFERRAL_REWARD_MONTHS,
      pendingCount,
      holdDays: REFERRAL_HOLD_DAYS,
    };
  }),
});
