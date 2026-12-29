// @vitest-environment jsdom

import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSidebarListOrder } from "@karakeep/shared-react/hooks/sidebarListOrder";

const queryKey = ["users", "settings"];
const mutationKey = ["users", "updateSettings"];
const save = vi.fn();

vi.mock("@karakeep/shared-react/trpc", () => ({
  useTRPC: () => ({
    users: {
      settings: { queryKey: () => queryKey },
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
  const hook = renderHook(
    () => ({
      sorting: useSidebarListOrder(null, vi.fn()),
      preference: useMutation({ mutationKey, mutationFn: save }),
    }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  return { client, ...hook };
}

function delayNextSave() {
  let finish!: () => void;
  save.mockReturnValueOnce(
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
  });

  it("refreshes settings after the last save", async () => {
    const { client, result } = setup();
    await act(async () => result.current.sorting.select("desc"));
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
  });

  it("ignores a late save after sign-out replaces the settings cache", async () => {
    const { client, result, unmount } = setup();
    const finish = delayNextSave();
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
    const finish = delayNextSave();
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
});
