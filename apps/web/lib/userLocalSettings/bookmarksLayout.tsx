"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { parse, serialize } from "hono/utils/cookie";

import type { BookmarksLayoutTypes, UserLocalSettings } from "./types";
import {
  parseUserLocalSettings,
  USER_LOCAL_SETTINGS_COOKIE_NAME,
} from "./types";

const UserLocalSettingsCtx = createContext<{
  settings: UserLocalSettings;
  updateSettings: (changes: Partial<UserLocalSettings>) => boolean;
} | null>(null);

const settingsChanges = new EventTarget();

function subscribe(onChange: () => void) {
  settingsChanges.addEventListener("change", onChange);
  return () => settingsChanges.removeEventListener("change", onChange);
}

function readSettingsCookie() {
  const name = USER_LOCAL_SETTINGS_COOKIE_NAME;
  try {
    return parse(document.cookie, name)[name];
  } catch {
    // Cookie access can be denied by the browser.
    return undefined;
  }
}

export function UserLocalSettingsProvider({
  initialSettings,
  children,
}: {
  initialSettings: UserLocalSettings;
  children: React.ReactNode;
}) {
  const router = useRouter();
  // A refresh can pick up another tab's edits or arrive after a newer local edit.
  // Use the current cookie for display settings once hydration is complete.
  const cookie = useSyncExternalStore(
    subscribe,
    readSettingsCookie,
    () => undefined,
  );
  const displaySettings = cookie
    ? parseUserLocalSettings(cookie)
    : initialSettings;

  function updateSettings(changes: Partial<UserLocalSettings>) {
    // Merge with the latest cookie so consecutive edits and other tabs are preserved.
    const current = parseUserLocalSettings(readSettingsCookie());
    const value = JSON.stringify({ ...current, ...changes });
    try {
      document.cookie = serialize(USER_LOCAL_SETTINGS_COOKIE_NAME, value, {
        path: "/",
        maxAge: 34560000, // 400 days
        sameSite: "lax",
      });
    } catch {
      return false;
    }

    // Browsers can silently ignore a cookie write.
    if (readSettingsCookie() !== value) {
      return false;
    }

    settingsChanges.dispatchEvent(new Event("change"));
    if ("lang" in changes || "sortOrder" in changes) {
      router.refresh();
    }
    return true;
  }

  // Language and sort order must match the server-rendered translations and bookmarks.
  const { lang, sortOrder } = initialSettings;
  return (
    <UserLocalSettingsCtx.Provider
      value={{
        settings: { ...displaySettings, lang, sortOrder },
        updateSettings,
      }}
    >
      {children}
    </UserLocalSettingsCtx.Provider>
  );
}

export function useUserLocalSettings() {
  const context = useContext(UserLocalSettingsCtx);
  if (!context) {
    throw new Error("useUserLocalSettings requires UserLocalSettingsProvider");
  }
  return context;
}

export function useBookmarkDisplaySettings() {
  const { settings } = useUserLocalSettings();
  return {
    showNotes: settings.showNotes,
    showTags: settings.showTags,
    showTitle: settings.showTitle,
    showNewItemCard: settings.showNewItemCard,
    imageFit: settings.imageFit,
  };
}

export function useBookmarkLayout() {
  const { settings } = useUserLocalSettings();
  return settings.bookmarkGridLayout;
}

export function useGridColumns() {
  const { settings } = useUserLocalSettings();
  return settings.gridColumns;
}

export function useSortOrder() {
  const { settings } = useUserLocalSettings();
  return settings.sortOrder;
}

export function bookmarkLayoutSwitch<T>(
  layout: BookmarksLayoutTypes,
  data: Record<BookmarksLayoutTypes, T>,
) {
  return data[layout];
}

export function useBookmarkLayoutSwitch<T>(
  data: Record<BookmarksLayoutTypes, T>,
) {
  const layout = useBookmarkLayout();
  return data[layout];
}
