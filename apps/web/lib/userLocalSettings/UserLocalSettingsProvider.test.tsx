// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  UserLocalSettingsProvider,
  useUserLocalSettings,
} from "./UserLocalSettingsProvider";
import {
  defaultUserLocalSettings,
  USER_LOCAL_SETTINGS_COOKIE_NAME,
} from "./types";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockClear();
  document.cookie = `${USER_LOCAL_SETTINGS_COOKIE_NAME}=; Max-Age=0; Path=/`;
});

function renderSettings() {
  let initialSettings = defaultUserLocalSettings();
  const { result, rerender } = renderHook(useUserLocalSettings, {
    wrapper: ({ children }) => (
      <UserLocalSettingsProvider initialSettings={initialSettings}>
        {children}
      </UserLocalSettingsProvider>
    ),
  });
  return {
    result,
    refreshWith(settings: typeof initialSettings) {
      initialSettings = settings;
      rerender();
    },
  };
}

it("merges consecutive display edits with the latest cookie without refreshing", () => {
  const { result } = renderSettings();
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
  const { result } = renderSettings();
  act(() => {
    result.current.updateSettings({ sortOrder: "asc" });
    result.current.updateSettings({ sortOrder: "desc" });
    result.current.updateSettings({ lang: "ar" });
  });

  expect(refresh).toHaveBeenCalledTimes(3);
  expect(result.current.settings.lang).toBe("en");
  expect(decodeURIComponent(document.cookie)).toContain('"lang":"ar"');
});

it("picks up another tab's layout on refresh and keeps newer edits over a late response", () => {
  const { result, refreshWith } = renderSettings();
  const fromOtherTab = {
    ...defaultUserLocalSettings(),
    bookmarkGridLayout: "list" as const,
  };
  const cookie = encodeURIComponent(JSON.stringify(fromOtherTab));
  document.cookie = `${USER_LOCAL_SETTINGS_COOKIE_NAME}=${cookie}; Path=/`;
  refreshWith(fromOtherTab);
  expect(result.current.settings.bookmarkGridLayout).toBe("list");

  act(() => {
    result.current.updateSettings({ bookmarkGridLayout: "compact" });
  });
  refreshWith({ ...fromOtherTab, sortOrder: "asc" });
  expect(result.current.settings).toMatchObject({
    bookmarkGridLayout: "compact",
    sortOrder: "asc",
  });
});

it("reports a rejected cookie write without refreshing", () => {
  const { result } = renderSettings();
  vi.spyOn(document, "cookie", "set").mockImplementation(() => undefined);

  expect(result.current.updateSettings({ lang: "ar" })).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
});
