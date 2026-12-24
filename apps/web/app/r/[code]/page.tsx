import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import KarakeepLogo from "@/components/KarakeepIcon";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getServerTranslation } from "@/lib/i18n/server";

import serverConfig from "@karakeep/shared/config";

import { ReferralRedirect } from "./ReferralRedirect";

const OG_TITLE = "You're invited to Karakeep";
const OG_DESCRIPTION =
  "Save links, notes, and images with AI tagging and full-text search. Accept your friend's invite and start organizing on Karakeep.";
const OG_IMAGE_ALT = "Karakeep — The Bookmark Everything App";

export async function generateMetadata(props: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  if (!serverConfig.referrals.enabled) {
    return { title: "Karakeep" };
  }

  const { code } = await props.params;
  const publicUrl = serverConfig.publicUrl;
  const pageUrl = `${publicUrl}/r/${encodeURIComponent(code)}`;
  const ogImageUrl = `${publicUrl}/og-image-v2.jpg`;

  return {
    title: OG_TITLE,
    description: OG_DESCRIPTION,
    robots: {
      index: false,
      follow: false,
    },
    openGraph: {
      type: "website",
      siteName: "Karakeep",
      url: pageUrl,
      title: OG_TITLE,
      description: OG_DESCRIPTION,
      images: [
        {
          url: ogImageUrl,
          width: 2400,
          height: 1260,
          type: "image/jpeg",
          alt: OG_IMAGE_ALT,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: OG_TITLE,
      description: OG_DESCRIPTION,
      images: [
        {
          url: ogImageUrl,
          alt: OG_IMAGE_ALT,
        },
      ],
    },
  };
}

export default async function ReferralLandingPage(props: {
  params: Promise<{ code: string }>;
}) {
  if (!serverConfig.referrals.enabled) {
    notFound();
  }

  const { code } = await props.params;
  const continueUrl = `/r/${encodeURIComponent(code)}/continue`;
  const { t } = await getServerTranslation();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <ReferralRedirect continueUrl={continueUrl} />
      <div className="w-full max-w-md space-y-8">
        <div className="flex items-center justify-center">
          <KarakeepLogo height={80} />
        </div>
        <Card className="w-full">
          <CardHeader className="text-center">
            <CardTitle className="text-xl font-semibold">
              {t("settings.subscription.referrals.invite_page_title")}
            </CardTitle>
            <CardDescription>
              {t("settings.subscription.referrals.invite_page_description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button asChild className="w-full">
              <Link href={continueUrl}>
                {t("settings.subscription.referrals.invite_page_cta")}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
