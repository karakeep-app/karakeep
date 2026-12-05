"use client";

import { useTranslation } from "@/lib/i18n/client";
import { useQuery } from "@tanstack/react-query";
import { Loader2, X } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { WrappedFrame, WrappedStory } from "./WrappedStory";

export function WrappedView({
  year,
  onClose,
}: {
  year: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const api = useTRPC();
  const stats = useQuery(api.users.wrapped.queryOptions());
  const whoami = useQuery(api.users.whoami.queryOptions());

  return (
    <WrappedFrame title={t("wrapped.title", { year })} onClose={onClose}>
      {stats.data ? (
        <WrappedStory
          stats={stats.data}
          userName={whoami.data?.name || undefined}
          onClose={onClose}
        />
      ) : (
        <>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("wrapped.close")}
            title={t("wrapped.close")}
            className="absolute right-3 top-3 inline-flex size-11 items-center justify-center rounded-full transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kk-pink)]"
          >
            <X className="size-5" />
          </button>
          {stats.isError ? (
            <div className="max-w-xs space-y-5 px-4 text-center">
              <p className="text-lg">{t("wrapped.failed_to_load", { year })}</p>
              <button
                type="button"
                onClick={() => stats.refetch()}
                className="rounded-full bg-[var(--kk-paper)] px-5 py-2.5 font-semibold text-[var(--kk-overprint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kk-pink)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--kk-overprint)]"
              >
                {t("wrapped.retry")}
              </button>
            </div>
          ) : (
            <div role="status" className="flex flex-col items-center gap-4">
              <Loader2 className="size-8 animate-spin" />
              <p className="text-lg">{t("wrapped.loading")}</p>
            </div>
          )}
        </>
      )}
    </WrappedFrame>
  );
}
