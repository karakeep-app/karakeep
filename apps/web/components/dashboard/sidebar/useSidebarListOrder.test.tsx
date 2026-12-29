// @vitest-environment jsdom

import type { PropsWithChildren } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useReaderSettings } from "@karakeep/shared-react/hooks/reader-settings";
import { useSidebarListOrder } from "@karakeep/shared-react/hooks/sidebarListOrder";

const queryKey = ["users", "settings"];
const mutationKey = ["users", "updateSettings"];
const save = vi.fn();
const read = vi.fn();

vi.mock("@karakeep/shared-react/trpc", () => ({
  useTRPC: () => ({
    users: {
      settings: {
        queryKey: () => queryKey,
        pathFilter: () => ({ queryKey }),
        queryOptions: () => ({ queryKey, queryFn: read, staleTime: Infinity }),
      },
      updateSettings: {
        mutationKey: () => mutationKey,
        mutationOptions: (options: object) => ({
          ...options,
          mutationKey,
          mutationFn: save,
        }),
      },
    },
  }),
}));

function setup() {
  const client = new QueryClient();
  client.setQueryData(queryKey, { sidebarListOrder: null });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () => ({
      sorting: useSidebarListOrder(null, vi.fn()),
      preference: useMutation({ mutationKey, mutationFn: save }),
    }),
    { wrapper },
  );
  return { client, wrapper, ...hook };
}

function delayNextRequest(request: typeof save) {
  let finish!: () => void;
  request.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  return finish;
}

describe("useSidebarListOrder", () => {
  afterEach(() => {
    cleanup();
    save.mockReset();
    read.mockReset();
  });

  it("refreshes settings after the last save", async () => {
    const { client, result } = setup();
    await act(async () => result.current.sorting.select("desc"));
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
  });

  it("ignores a late save after sign-out replaces the settings cache", async () => {
    const { client, result, unmount } = setup();
    const finish = delayNextRequest(save);
    await act(async () => result.current.sorting.select("desc"));
    expect(save).toHaveBeenCalledOnce();

    unmount();
    client.clear();
    const nextUser = { sidebarListOrder: { mode: "count", groups: {} } };
    client.setQueryData(queryKey, nextUser);
    await act(async () => finish());

    expect(client.getQueryData(queryKey)).toEqual(nextUser);
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false);
  });

  it("keeps optimistic settings until the other save finishes", async () => {
    const { client, result } = setup();
    const finish = delayNextRequest(save);
    client.setQueryData(queryKey, {
      sidebarListOrder: null,
      archiveDisplayBehaviour: "hide",
    });
    await act(async () =>
      result.current.preference.mutate({ archiveDisplayBehaviour: "hide" }),
    );
    await act(async () => result.current.sorting.select("desc"));

    expect(client.isMutating({ mutationKey })).toBe(1);
    expect(client.getQueryData(queryKey)).toEqual({
      sidebarListOrder: { mode: "desc", groups: {} },
      archiveDisplayBehaviour: "hide",
    });
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false);
    await act(async () => finish());
  });

  it("replaces a reader settings refresh interrupted by a list save", async () => {
    const { client, wrapper, result } = setup();
    client.setQueryData(queryKey, {
      sidebarListOrder: null,
      readerFontSize: 22,
    });
    const options = {
      getLocalOverrides: () => ({}),
      saveLocalOverrides: vi.fn(),
    };
    const reader = renderHook(() => useReaderSettings(options), { wrapper });
    const finish = delayNextRequest(read);
    const saved = {
      sidebarListOrder: { mode: "desc", groups: {} },
      readerFontSize: null,
    };
    read.mockResolvedValueOnce(saved);

    await act(async () => reader.result.current.clearDefault("fontSize"));
    expect(client.isFetching({ queryKey })).toBe(1);
    expect(client.isMutating({ mutationKey })).toBe(1);
    await act(async () => result.current.sorting.select("desc"));
    await act(async () => finish());

    expect(client.getQueryData(queryKey)).toEqual(saved);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
