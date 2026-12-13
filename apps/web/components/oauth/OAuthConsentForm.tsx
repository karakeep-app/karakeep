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
import { AlertCircle, Check } from "lucide-react";

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  profile: "See your name and profile picture",
  email: "See your email address",
  offline_access: "Stay connected without asking you to sign in again",
};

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
  const [pending, setPending] = useState<"accept" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const respond = async (accept: boolean) => {
    setPending(accept ? "accept" : "deny");
    setError(null);
    const result = await respondToOAuthConsent(accept);
    // On success, better-auth navigates back to the client.
    if (!result.ok) {
      setError(result.error ?? "Something went wrong, please try again.");
      setPending(null);
    }
  };

  const permissions = [
    "Read and modify your bookmarks, lists, tags and highlights",
    ...scopes.flatMap((scope) => SCOPE_DESCRIPTIONS[scope] ?? []),
  ];

  return (
    <Card className="w-full">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl font-bold">
          Authorize {clientName}
        </CardTitle>
        <CardDescription>
          {clientName} wants to access your Karakeep account ({userEmail}).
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
          <p className="text-sm font-medium">This will allow it to:</p>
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
          {clientUri && <p className="break-all">Application: {clientUri}</p>}
          <p className="break-all">
            You will be sent back to: {describeRedirect(redirectUri)}
          </p>
          <p>Only allow applications you trust.</p>
        </div>
      </CardContent>
      <CardFooter className="flex gap-2">
        <Button
          variant="outline"
          className="flex-1"
          disabled={pending !== null}
          onClick={() => respond(false)}
        >
          {pending === "deny" ? "Denying..." : "Deny"}
        </Button>
        <Button
          className="flex-1"
          disabled={pending !== null}
          onClick={() => respond(true)}
        >
          {pending === "accept" ? "Allowing..." : "Allow"}
        </Button>
      </CardFooter>
    </Card>
  );
}
