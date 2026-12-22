import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@karakeep/db";
import { referralCodes } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import {
  normalizeReferralCode,
  REFERRAL_COOKIE_NAME,
} from "@karakeep/shared/types/referrals";
import { getReferrerEligibility } from "@karakeep/trpc/lib/referrals";

const REFERRAL_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const { code } = await context.params;
  const signupUrl = new URL("/signup", serverConfig.publicUrl);
  const response = NextResponse.redirect(signupUrl);

  if (!serverConfig.referrals.enabled) {
    return response;
  }

  const normalized = normalizeReferralCode(code);
  if (normalized) {
    const codeRow = await db.query.referralCodes.findFirst({
      where: eq(referralCodes.code, normalized),
      columns: { userId: true },
    });
    if (codeRow) {
      const eligibility = await getReferrerEligibility(db, codeRow.userId);
      if (eligibility.eligible) {
        response.cookies.set(REFERRAL_COOKIE_NAME, normalized, {
          httpOnly: true,
          sameSite: "lax",
          secure: serverConfig.publicUrl.startsWith("https://"),
          path: "/",
          maxAge: REFERRAL_COOKIE_MAX_AGE_SEC,
        });
      }
    }
  }

  return response;
}
