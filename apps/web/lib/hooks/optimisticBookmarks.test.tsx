// @vitest-environment jsdom

import type { PropsWithChildren } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createTRPCClient, TRPCClientError } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import type { AppRouter } from "@karakeep/trpc/routers/_app";
import { useUpdateBookmark } from "@karakeep/shared-react/hooks/bookmarks";
import {
  staysOnPage,
  useOptimisticBookmarks,
  useOptimisticUpdateBookmark,
} from "@karakeep/shared-react/hooks/optimistic-bookmarks";
import { TRPCProvider, useTRPC } from "@karakeep/shared-react/trpc";

const QUERY = { archived: false };

// The requests waiting for the test to answer them, oldest first
let requests: {
  path: string;
  succeed: (data: unknown) => void;
  fail: () => void;
}[] = [];

const page = (...ids: string[]) => ({
  bookmarks: ids.map((id) => ({ id, archived: false, favourited: false })),
  nextCursor: null,
});

function answer(path: string) {
  const index = requests.findIndex((r) => r.path === `bookmarks.${path}`);
  expect(index, `a pending ${path} request`).not.toBe(-1);
  return requests.splice(index, 1)[0];
}

async function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const trpcClient = createTRPCClient<AppRouter>({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            requests.push({
              path: op.path,
              succeed: (data) => {
                observer.next({ result: { data } });
                observer.complete();
              },
              fail: () => observer.error(new TRPCClientError("failed")),
            });
          }),
    ],
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const api = useTRPC();
      const { data, refetch } = useInfiniteQuery(
        api.bookmarks.getBookmarks.infiniteQueryOptions(QUERY, {
          initialCursor: null,
          getNextPageParam: (p) => p.nextCursor,
        }),
      );
      const bookmarks = useOptimisticBookmarks(
        data?.pages.flatMap((p) => p.bookmarks) ?? [],
      );
      return {
        api,
        queryClient: useQueryClient(),
        refetch,
        optimistic: useOptimisticUpdateBookmark(),
        regular: useUpdateBookmark(),
        ids: bookmarks.filter((b) => staysOnPage(b, QUERY)).map((b) => b.id),
      };
    },
    { wrapper },
  );
  await waitFor(() => answer("getBookmarks").succeed(page("a", "b", "c")));
  await waitFor(() => expect(result.current.ids).toEqual(["a", "b", "c"]));
  return result;
}

describe("optimistic bookmark updates", () => {
  beforeEach(() => {
    requests = [];
  });
  afterEach(cleanup);

  it("takes an archived bookmark off the page until the request fails", async () => {
    const result = await setup();
    act(() =>
      result.current.optimistic.mutate({ bookmarkId: "b", archived: true }),
    );
    await waitFor(() => expect(result.current.ids).toEqual(["a", "c"]));

    act(() => answer("updateBookmark").fail());
    await waitFor(() => expect(result.current.ids).toEqual(["a", "b", "c"]));
  });

  it("ignores refetches from before the update", async () => {
    const result = await setup();
    act(() =>
      result.current.optimistic.mutate({ bookmarkId: "b", archived: true }),
    );
    await waitFor(() => expect(result.current.ids).toEqual(["a", "c"]));

    // One lands while the update is pending
    act(() => void result.current.refetch());
    await waitFor(() => answer("getBookmarks").succeed(page("a", "b", "c")));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.ids).toEqual(["a", "c"]);

    // And another after it's done
    act(() => void result.current.refetch());
    await waitFor(() =>
      expect(requests.map((r) => r.path)).toContain("bookmarks.getBookmarks"),
    );
    const stale = answer("getBookmarks");
    act(() => answer("updateBookmark").succeed({ id: "b" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    act(() => stale.succeed(page("a", "b", "c")));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.ids).toEqual(["a", "c"]);
  });

  it("doesn't touch cached lists without the bookmark", async () => {
    const result = await setup();
    const { api, queryClient } = result.current;
    const { queryKey } = api.bookmarks.getBookmarks.infiniteQueryOptions({
      favourited: true,
    });
    queryClient.setQueryData(
      queryKey,
      { pages: [page("c")], pageParams: [null] } as never,
      { updatedAt: 1 },
    );
    act(() =>
      result.current.optimistic.mutate({ bookmarkId: "b", archived: true }),
    );
    await waitFor(() => answer("updateBookmark").succeed({ id: "b" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.ids).toEqual(["a", "c"]);
    // The mobile app stores each list again when this changes
    expect(queryClient.getQueryState(queryKey)?.dataUpdatedAt).toBe(1);
  });

  it("still refetches a bookmark that isn't on screen", async () => {
    const result = await setup();
    const { api, queryClient } = result.current;
    const { queryKey } = api.bookmarks.getBookmark.queryOptions({
      bookmarkId: "b",
    });
    queryClient.setQueryData(queryKey, page("b").bookmarks[0] as ZBookmark);
    act(() =>
      result.current.optimistic.mutate({ bookmarkId: "b", archived: true }),
    );
    await waitFor(() => answer("updateBookmark").succeed({ id: "b" }));
    await waitFor(() =>
      expect(queryClient.getQueryData(queryKey)?.archived).toBe(true),
    );
    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
  });

  it("ends on the last of several updates to a bookmark", async () => {
    const result = await setup();
    const update = (archived: boolean) =>
      act(() =>
        result.current.optimistic.mutate({ bookmarkId: "b", archived }),
      );
    const updates = () =>
      requests.filter((r) => r.path === "bookmarks.updateBookmark");
    update(true);
    update(false);
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(result.current.ids).toEqual(["a", "b", "c"]);

    // The second is only sent after the first, so they can't be swapped
    act(() => answer("updateBookmark").succeed({ id: "b" }));
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(result.current.ids).toEqual(["a", "b", "c"]);
    act(() => answer("updateBookmark").succeed({ id: "b" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.ids).toEqual(["a", "b", "c"]);
  });

  it("sends updates to different bookmarks together", async () => {
    const result = await setup();
    act(() => {
      result.current.optimistic.mutate({ bookmarkId: "a", archived: true });
      result.current.optimistic.mutate({ bookmarkId: "b", archived: true });
    });
    await waitFor(() =>
      expect(
        requests.filter((r) => r.path === "bookmarks.updateBookmark"),
      ).toHaveLength(2),
    );
    expect(result.current.ids).toEqual(["c"]);
  });

  it("ignores a fetch of a bookmark that left the page", async () => {
    const result = await setup();
    const { api, queryClient } = result.current;
    const options = api.bookmarks.getBookmark.queryOptions({ bookmarkId: "b" });
    const [bookmark] = page("b").bookmarks as ZBookmark[];
    queryClient.setQueryData(options.queryKey, bookmark);
    queryClient.fetchQuery(options).catch(() => undefined);
    await waitFor(() =>
      expect(requests.map((r) => r.path)).toContain("bookmarks.getBookmark"),
    );
    const stale = answer("getBookmark");

    act(() =>
      result.current.optimistic.mutate({ bookmarkId: "b", archived: true }),
    );
    await waitFor(() => answer("updateBookmark").succeed({ id: "b" }));
    await waitFor(() =>
      expect(queryClient.getQueryData(options.queryKey)?.archived).toBe(true),
    );
    act(() => stale.succeed(bookmark));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(queryClient.getQueryData(options.queryKey)?.archived).toBe(true);
  });

  it("leaves updates that wait for the server alone", async () => {
    const result = await setup();
    act(() =>
      result.current.regular.mutate({ bookmarkId: "b", archived: true }),
    );
    await waitFor(() => expect(result.current.regular.isPending).toBe(true));
    expect(result.current.ids).toEqual(["a", "b", "c"]);
  });
});
