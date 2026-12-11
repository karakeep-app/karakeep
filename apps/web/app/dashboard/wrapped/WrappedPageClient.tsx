"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { WrappedView } from "@/components/wrapped";

export default function WrappedPageClient({ year }: { year: number }) {
  const router = useRouter();
  const handleClose = useCallback(() => {
    if (window.history.length > 1) {
      router.back();
    } else {
      router.push("/dashboard/bookmarks");
    }
  }, [router]);

  return <WrappedView year={year} onClose={handleClose} />;
}
