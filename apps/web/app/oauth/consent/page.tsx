import { headers } from "next/headers";
import { redirect } from "next/navigation";
import KarakeepLogo from "@/components/KarakeepIcon";
import OAuthConsentForm from "@/components/oauth/OAuthConsentForm";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useTranslation } from "@/lib/i18n/server";
import { auth, getServerAuthSession } from "@/server/auth";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";

function toSearchParams(
  params: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) {
      query.append(key, v);
    }
  }
  return query;
}

async function getClient(clientId: string) {
  try {
    return await auth.api.getOAuthClientPublic({
      query: { client_id: clientId },
      headers: await headers(),
    });
  } catch {
    return null;
  }
}

async function InvalidRequest() {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();
  return (
    <Card className="w-full">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl font-bold">
          {t("oauth.invalid_request")}
        </CardTitle>
        <CardDescription>
          {t("oauth.invalid_request_description")}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

// The authorization server sends users here to approve an OAuth (MCP) client's
// access to their account.
export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = toSearchParams(await searchParams);
  const session = await getServerAuthSession();
  if (!session) {
    // Signing in with the signed query continues this authorization.
    redirect(`/signin?${query.toString()}`);
  }

  const clientId = query.get("client_id");
  const redirectUri = query.get("redirect_uri");
  const { secret } = await auth.$context;
  const isValid =
    !!clientId &&
    !!redirectUri &&
    (await verifyOAuthQueryParams(query.toString(), secret));
  const client = isValid ? await getClient(clientId) : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8">
        <div className="flex items-center justify-center">
          <KarakeepLogo height={80} />
        </div>
        {client && redirectUri ? (
          <OAuthConsentForm
            clientName={client.client_name ?? client.client_id}
            clientUri={client.client_uri}
            redirectUri={redirectUri}
            scopes={(query.get("scope") ?? "").split(" ").filter(Boolean)}
            userEmail={session.user.email}
          />
        ) : (
          <InvalidRequest />
        )}
      </div>
    </div>
  );
}
