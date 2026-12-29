import { cookies } from "next/headers";
import { redirect } from "next/dist/client/components/navigation";
import KarakeepLogo from "@/components/KarakeepIcon";
import SignUpForm from "@/components/signup/SignUpForm";
import { getServerAuthSession } from "@/server/auth";

import serverConfig from "@karakeep/shared/config";
import {
  normalizeReferralCode,
  REFERRAL_COOKIE_NAME,
} from "@karakeep/shared/types/referrals";
import {
  isMobileAppRedirect,
  validateRedirectUrl,
} from "@karakeep/shared/utils/redirectUrl";

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{
    redirectUrl?: string;
    skipSessionRedirect?: string;
    sig?: string;
  }>;
}) {
  const session = await getServerAuthSession();
  const {
    redirectUrl: rawRedirectUrl,
    skipSessionRedirect,
    sig,
  } = await searchParams;
  const redirectUrl = validateRedirectUrl(rawRedirectUrl) ?? "/";
  const shouldSkipSessionRedirect =
    isMobileAppRedirect(redirectUrl) && skipSessionRedirect === "1";

  // Same as on the sign in page: signed in users can get here while authorizing
  // an MCP client.
  const isAuthorizingClient = sig !== undefined;

  if (session && !shouldSkipSessionRedirect && !isAuthorizingClient) {
    redirect(redirectUrl);
  }

  const cookieStore = await cookies();
  const hasReferralCookie =
    serverConfig.referrals.enabled &&
    normalizeReferralCode(cookieStore.get(REFERRAL_COOKIE_NAME)?.value) !==
      null;

  return (
    <div className="flex min-h-screen justify-center bg-background px-4 py-12 sm:px-6 sm:pt-[12vh] lg:px-8">
      <div className="w-full max-w-md space-y-8">
        <div className="flex items-center justify-center">
          <KarakeepLogo height={80} />
        </div>
        <SignUpForm
          redirectUrl={redirectUrl}
          hasReferralCookie={hasReferralCookie}
        />
      </div>
    </div>
  );
}
