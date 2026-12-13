"use client";

import { useState } from "react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { respondToOAuthConsent } from "@/lib/auth/client";
import { useTranslation } from "@/lib/i18n/client";
import { AlertCircle, Check } from "lucide-react";

const SCOPE_PERMISSIONS = ["profile", "email", "offline_access"] as const;

function describeRedirect(redirectUri: string) {
  try {
    const url = new URL(redirectUri);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.host
      : redirectUri;
  } catch {
    return redirectUri;
  }
}

export default function OAuthConsentForm({
  clientName,
  clientUri,
  redirectUri,
  scopes,
  userEmail,
}: {
  clientName: string;
  clientUri?: string;
  redirectUri: string;
  scopes: string[];
  userEmail: string;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<"accept" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const respond = async (accept: boolean) => {
    setPending(accept ? "accept" : "deny");
    setError(null);
    const result = await respondToOAuthConsent(accept);
    // On success, better-auth navigates back to the client.
    if (!result.ok) {
      setError(result.error ?? t("common.something_went_wrong"));
      setPending(null);
    }
  };

  const permissions = [
    t("oauth.permissions.karakeep"),
    ...SCOPE_PERMISSIONS.filter((scope) => scopes.includes(scope)).map(
      (scope) => t(`oauth.permissions.${scope}`),
    ),
  ];

  return (
    <Card className="w-full">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl font-bold">
          {t("oauth.authorize_client", { client: clientName })}
        </CardTitle>
        <CardDescription>
          {t("oauth.wants_access", { client: clientName, email: userEmail })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>{error}</AlertTitle>
          </Alert>
        )}
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("oauth.this_will_allow")}</p>
          <ul className="space-y-2">
            {permissions.map((permission) => (
              <li key={permission} className="flex items-start gap-2 text-sm">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
                {permission}
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-1 text-sm text-muted-foreground">
          {clientUri && (
            <p className="break-all">
              {t("oauth.application", { uri: clientUri })}
            </p>
          )}
          <p className="break-all">
            {t("oauth.redirect_to", { host: describeRedirect(redirectUri) })}
          </p>
          <p>{t("oauth.trust_warning")}</p>
        </div>
      </CardContent>
      <CardFooter className="flex gap-2">
        <Button
          variant="outline"
          className="flex-1"
          disabled={pending !== null}
          onClick={() => respond(false)}
        >
          {pending === "deny" ? t("oauth.denying") : t("oauth.deny")}
        </Button>
        <Button
          className="flex-1"
          disabled={pending !== null}
          onClick={() => respond(true)}
        >
          {pending === "accept" ? t("oauth.allowing") : t("oauth.allow")}
        </Button>
      </CardFooter>
    </Card>
  );
}
