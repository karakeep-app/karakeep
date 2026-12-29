"use client";

import { AdminCard } from "@/components/admin/AdminCard";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslation } from "@/lib/i18n/client";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, ExternalLink, TriangleAlert } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";

const ENV_VARS_DOCS =
  "https://docs.karakeep.com/configuration/environment-variables";

const MISCONFIGURATIONS = {
  db_wal_mode: {
    fix: "DB_WAL_MODE=true",
    docsUrl: ENV_VARS_DOCS,
  },
} as const;

export default function Misconfigurations() {
  const api = useTRPC();
  const { t } = useTranslation();
  const { data } = useQuery(api.admin.getAdminNoticies.queryOptions());

  return (
    <AdminCard>
      <div className="mb-2 text-xl font-medium">
        {t("admin.misconfigurations.title")}
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("admin.misconfigurations.description")}
      </p>
      {!data ? (
        <Skeleton className="h-32 w-full" />
      ) : data.misconfigurations.length === 0 ? (
        <div className="flex items-center gap-2 text-sm">
          <CircleCheck className="size-4 text-green-600 dark:text-green-400" />
          {t("admin.misconfigurations.all_set")}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {data.misconfigurations.map((id) => (
            <div key={id} className="rounded-lg border p-4">
              <div className="mb-1 flex items-center gap-2 font-medium">
                <TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                {t(`admin.misconfigurations.${id}.title`)}
              </div>
              <p className="mb-3 text-sm text-muted-foreground">
                {t(`admin.misconfigurations.${id}.description`)}
              </p>
              <p className="mb-2 text-sm">
                {t("admin.misconfigurations.how_to_fix")}
              </p>
              <code className="mb-3 block whitespace-pre-wrap rounded-md bg-muted p-3 text-sm">
                {MISCONFIGURATIONS[id].fix}
              </code>
              <a
                href={MISCONFIGURATIONS[id].docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm underline"
              >
                {t("admin.misconfigurations.learn_more")}
                <ExternalLink className="size-3" />
              </a>
            </div>
          ))}
        </div>
      )}
    </AdminCard>
  );
}
