"use client";

import { useEffect } from "react";

export function ReferralRedirect({ continueUrl }: { continueUrl: string }) {
  useEffect(() => {
    window.location.replace(continueUrl);
  }, [continueUrl]);

  return null;
}
