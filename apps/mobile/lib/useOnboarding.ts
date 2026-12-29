import { useEffect } from "react";
import { router, useIsFocused } from "expo-router";
import useAppSettings from "@/lib/settings";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

/**
 * Opens the onboarding slides once for people who haven't saved anything yet.
 * Everyone else already knows how Karakeep works, so they never see them.
 */
export function useOnboarding() {
  const api = useTRPC();
  const isFocused = useIsFocused();
  const { settings, setSettings, isLoading } = useAppSettings();
  const isUndecided = !isLoading && !settings.onboardingSeen;
  const { data } = useQuery(
    api.bookmarks.getBookmarks.queryOptions(
      { limit: 1, useCursorV2: true },
      { enabled: isUndecided },
    ),
  );

  useEffect(() => {
    // Don't cover a screen opened while this was loading.
    if (!isFocused || !isUndecided || !data) {
      return;
    }
    void setSettings({ ...settings, onboardingSeen: true });
    if (data.bookmarks.length === 0) {
      router.push("/dashboard/onboarding");
    }
  }, [isFocused, isUndecided, data]);
}
