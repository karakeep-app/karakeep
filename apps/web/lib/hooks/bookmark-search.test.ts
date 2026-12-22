// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useInBookmarkGridStore } from "@/lib/store/useInBookmarkGridStore";

import { useDoBookmarkSearch } from "./bookmark-search";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
}));

beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState(null, "", "/dashboard/favourites");
  useInBookmarkGridStore.getState().setInBookmarkGrid(true, {
    favourited: true,
    sortOrder: "desc",
    includeContent: false,
  });
});

afterEach(() => {
  cleanup();
  useInBookmarkGridStore.getState().setInBookmarkGrid(false);
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("cancels a pending search when dismissing an empty scope", () => {
  const { result } = renderHook(useDoBookmarkSearch);
  act(() => {
    result.current.debounceSearch("");
    result.current.removeScope("");
    vi.runAllTimers();
  });
  expect(result.current.scope).toBeUndefined();
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it("replaces the first search if the grid changed during the debounce", () => {
  const { result } = renderHook(useDoBookmarkSearch);
  act(() => result.current.doSearch("a"));
  act(() => {
    result.current.debounceSearch("ab");
    history.replaceState(null, "", "/dashboard/search?q=a&scope=favourites");
    useInBookmarkGridStore.getState().setInBookmarkGrid(false);
  });
  act(() => {
    vi.runAllTimers();
  });
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.replace).toHaveBeenCalledWith(
    "/dashboard/search?q=ab&scope=favourites",
  );
});
