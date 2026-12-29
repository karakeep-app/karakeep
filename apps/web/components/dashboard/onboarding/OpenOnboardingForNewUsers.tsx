"use client";

import { useEffect } from "react";
import { useOnboardingStore } from "@/lib/store/useOnboardingStore";
import { useUserLocalSettings } from "@/lib/userLocalSettings/UserLocalSettingsProvider";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

/**
 * Opens the onboarding slides once for people who haven't saved anything yet.
 * Everyone else already knows how Karakeep works, so they never see them.
 */
export default function OpenOnboardingForNewUsers() {
  const api = useTRPC();
  const { settings, updateSettings } = useUserLocalSettings();
  const setOpen = useOnboardingStore((s) => s.setOpen);
  const { data } = useQuery(
    api.bookmarks.getBookmarks.queryOptions(
      { limit: 1, useCursorV2: true },
      { enabled: !settings.onboardingSeen },
    ),
  );

  useEffect(() => {
    if (settings.onboardingSeen || !data) {
      return;
    }
    // If it can't be remembered, the slides would come back on every visit.
    const isRemembered = updateSettings({ onboardingSeen: true });
    if (isRemembered && data.bookmarks.length === 0) {
      setOpen(true);
    }
  }, [settings.onboardingSeen, data]);

  return null;
}
