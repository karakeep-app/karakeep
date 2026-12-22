import cron from "node-cron";

import { db } from "@karakeep/db";
import { addLogFields, withEventLog } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { processMatureReferrals } from "@karakeep/trpc/lib/referrals";

let isProcessing = false;

async function runReferralRewardCheck() {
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
}

function buildIntervalWorker(intervalSec: number) {
  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    start() {
      if (timer) {
        return;
      }
      timer = setInterval(() => {
        void runReferralRewardCheck();
      }, intervalSec * 1000);
    },
    stop() {
      if (!timer) {
        return;
      }
      clearInterval(timer);
      timer = null;
    },
  };
}

// Run every 15 minutes to apply mature referral rewards, unless overridden by
// REFERRALS_REWARD_CHECK_INTERVAL_SEC (e.g. in E2E tests).
export const ReferralRewardWorker = serverConfig.referrals
  .rewardCheckIntervalSec
  ? buildIntervalWorker(serverConfig.referrals.rewardCheckIntervalSec)
  : cron.schedule("*/15 * * * *", runReferralRewardCheck, {
      runOnInit: false,
      scheduled: false,
    });
