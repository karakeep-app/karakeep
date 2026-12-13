// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  UserLocalSettingsProvider,
  useUserLocalSettings,
} from "./bookmarksLayout";
import {
  defaultUserLocalSettings,
  USER_LOCAL_SETTINGS_COOKIE_NAME,
} from "./types";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  refresh.mockClear();
  document.cookie = `${USER_LOCAL_SETTINGS_COOKIE_NAME}=; Max-Age=0; Path=/`;
});

function renderSettings() {
  return renderHook(useUserLocalSettings, {
    wrapper: ({ children }) => (
      <UserLocalSettingsProvider initialSettings={defaultUserLocalSettings()}>
        {children}
      </UserLocalSettingsProvider>
    ),
  }).result;
}

it("merges consecutive display edits with the latest cookie without refreshing", () => {
  const result = renderSettings();
  const existing = encodeURIComponent(JSON.stringify({ gridColumns: 5 }));
  document.cookie = `${USER_LOCAL_SETTINGS_COOKIE_NAME}=${existing}; Path=/`;

  act(() => {
    result.current.updateSettings({ showNotes: true });
    result.current.updateSettings({ showTags: false });
  });

  expect(result.current.settings).toMatchObject({
    gridColumns: 5,
    showNotes: true,
    showTags: false,
  });
  expect(refresh).not.toHaveBeenCalled();
});

it("refreshes each sort and language edit, even when reversing a pending sort", () => {
  const result = renderSettings();
  act(() => {
    result.current.updateSettings({ sortOrder: "asc" });
    result.current.updateSettings({ sortOrder: "desc" });
    result.current.updateSettings({ lang: "ar" });
  });

  expect(refresh).toHaveBeenCalledTimes(3);
  expect(result.current.settings.lang).toBe("en");
  expect(decodeURIComponent(document.cookie)).toContain('"lang":"ar"');
});
