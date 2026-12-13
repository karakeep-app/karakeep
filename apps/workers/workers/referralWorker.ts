import cron from "node-cron";

import { db } from "@karakeep/db";
import { addLogFields, withEventLog } from "@karakeep/shared-server";
import logger from "@karakeep/shared/logger";
import { processMatureReferrals } from "@karakeep/trpc/lib/referrals";

let isProcessing = false;

// Run every 15 minutes to apply mature referral rewards.
export const ReferralRewardWorker = cron.schedule(
  "*/15 * * * *",
  async () => {
    if (isProcessing) {
      return;
    }
    isProcessing = true;
    try {
      await withEventLog("referralWorker.run", async () => {
        const summary = await processMatureReferrals(db);
        addLogFields<"referralWorker.run">({
          "referral.applied_count": summary.applied,
          "referral.deferred_count": summary.deferred,
          "referral.voided_count": summary.voided,
          "referral.failed_count": summary.failed,
          "referral.expired_count": summary.expired,
        });
      });
    } catch (error) {
      logger.error(`[referrals] Error processing referral rewards: ${error}`);
    } finally {
      isProcessing = false;
    }
  },
  {
    runOnInit: false,
    scheduled: false,
  },
);
