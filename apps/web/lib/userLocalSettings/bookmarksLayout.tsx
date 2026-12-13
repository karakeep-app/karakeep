"use client";

import { createContext, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { parse, serialize } from "hono/utils/cookie";

import type { BookmarksLayoutTypes, UserLocalSettings } from "./types";
import {
  parseUserLocalSettings,
  USER_LOCAL_SETTINGS_COOKIE_NAME,
} from "./types";

const UserLocalSettingsCtx = createContext<{
  settings: UserLocalSettings;
  updateSettings: (changes: Partial<UserLocalSettings>) => void;
} | null>(null);

export function UserLocalSettingsProvider({
  initialSettings,
  children,
}: {
  initialSettings: UserLocalSettings;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [displaySettings, setDisplaySettings] = useState(initialSettings);

  function updateSettings(changes: Partial<UserLocalSettings>) {
    // Merge with the latest cookie so consecutive edits and other tabs are preserved.
    const name = USER_LOCAL_SETTINGS_COOKIE_NAME;
    const current = parseUserLocalSettings(parse(document.cookie, name)[name]);
    const updated = { ...current, ...changes };
    document.cookie = serialize(name, JSON.stringify(updated), {
      path: "/",
      maxAge: 34560000, // 400 days
      sameSite: "lax",
    });

    setDisplaySettings(updated);
    if ("lang" in changes || "sortOrder" in changes) {
      router.refresh();
    }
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
