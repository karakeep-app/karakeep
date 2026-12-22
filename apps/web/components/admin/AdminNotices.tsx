"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/lib/i18n/client";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { AdminCard } from "./AdminCard";

interface AdminNotice {
  level: "info" | "warning" | "error";
  message: React.ReactNode;
  title: string;
}

export const MISCONFIGURATIONS_PATH = "/admin/misconfigurations";

function useAdminNotices() {
  const api = useTRPC();
  const { t } = useTranslation();
  const { data } = useQuery(api.admin.getAdminNoticies.queryOptions());
  if (!data) {
    return [];
  }
  const ret: AdminNotice[] = [];
  const numMisconfigurations = data.misconfigurations.length;
  if (numMisconfigurations > 0) {
    ret.push({
      level: "warning",
      title: t("admin.misconfigurations.title"),
      message: (
        <p>
          {t("admin.misconfigurations.notice", {
            count: numMisconfigurations,
          })}{" "}
          <Link href={MISCONFIGURATIONS_PATH} className="underline">
            {t("admin.misconfigurations.review")}
          </Link>
        </p>
      ),
    });
  }
  return ret;
}

export function AdminNotices() {
  const notices = useAdminNotices();
  const pathname = usePathname();

  // The misconfigurations page already lists the details.
  if (pathname === MISCONFIGURATIONS_PATH) {
    return null;
  }

  if (notices.length === 0) {
    return null;
  }
  return (
    <AdminCard>
      <div className="flex flex-col gap-2">
        {notices.map((n, i) => (
          <Alert key={i} variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>{n.title}</AlertTitle>
            <AlertDescription>{n.message}</AlertDescription>
          </Alert>
        ))}
      </div>
    </AdminCard>
  );
}

export function AdminNoticeBadge() {
  const notices = useAdminNotices();
  if (notices.length === 0) {
    return null;
  }
  return <Badge variant="destructive">{notices.length}</Badge>;
}
