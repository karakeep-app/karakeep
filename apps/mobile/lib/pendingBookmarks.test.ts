import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sent: [] as string[],
  respond: (_url: string): Promise<unknown> => Promise.resolve({}),
  signedInKey: "key" as string | undefined,
}));

vi.mock("react-native-mmkv", async () => {
  const { createFakeMMKV } = await import("./testing/fakeMmkv");
  // Shared by id, so a test can write what an older app version stored.
  const stores = new Map<string, ReturnType<typeof createFakeMMKV>>();
  return {
    createMMKV: ({ id }: { id: string }) => {
      const store = stores.get(id) ?? createFakeMMKV();
      stores.set(id, store);
      return store;
    },
  };
});

vi.mock("./offlineLibrary", () => ({
  getOfflineLibraryScope: (s: { address: string; apiKeyId?: string }) =>
    `${s.address}|${s.apiKeyId ?? "anon"}`,
}));

vi.mock("./settings", () => ({
  useSettings: {
    getState: () => ({
      settings: { settings: { apiKey: state.signedInKey } },
    }),
  },
}));

vi.mock("@karakeep/shared-react/providers/trpc-provider", () => ({
  getTRPCClient: () => ({
    bookmarks: {
      createBookmark: {
        mutate: (input: { url?: string; text?: string }) => {
          const sent = input.url ?? `note:${input.text}`;
          state.sent.push(sent);
          return state.respond(sent);
        },
      },
    },
  }),
}));

const {
  clearPendingBookmarks,
  flushPendingBookmarks,
  getPendingBookmarks,
  queuePendingBookmark,
  removePendingBookmark,
} = await import("./pendingBookmarks");
const { createMMKV } = await import("react-native-mmkv");

const settings = {
  address: "https://keep.example.com",
  apiKey: "key",
  apiKeyId: "key-id",
} as Parameters<typeof flushPendingBookmarks>[0];
const scope = "https://keep.example.com|key-id";

function trpcError(code?: string) {
  return Object.assign(new Error("failed"), {
    data: code ? { code } : undefined,
  });
}

const queuePendingLink = (s: typeof settings, url: string) =>
  queuePendingBookmark(s, { type: "link", url });

const queued = () =>
  getPendingBookmarks(scope).map((item) =>
    item.type === "link" ? item.url : `note:${item.text}`,
  );

beforeEach(() => {
  clearPendingBookmarks();
  state.sent = [];
  state.respond = () => Promise.resolve({});
  state.signedInKey = "key";
});

describe("pending bookmarks", () => {
  it("stops sending when the session signs out mid-flush", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    state.respond = () => {
      state.signedInKey = undefined;
      return Promise.resolve({});
    };

    await expect(flushPendingBookmarks(settings)).resolves.toBe(1);
    expect(state.sent).toEqual(["https://a.example"]);
  });

  it("ignores a save that fails after signing out", () => {
    state.signedInKey = undefined;
    queuePendingLink(settings, "https://a.example");
    expect(queued()).toEqual([]);
  });

  it("sends queued links oldest first and empties the queue", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    queuePendingLink(settings, "https://a.example");

    await expect(flushPendingBookmarks(settings)).resolves.toBe(2);
    expect(state.sent).toEqual(["https://a.example", "https://b.example"]);
    expect(queued()).toEqual([]);
  });

  it("keeps the rest when the server can't be reached", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    queuePendingLink(settings, "https://c.example");
    state.respond = (url) =>
      url === "https://b.example"
        ? Promise.reject(trpcError())
        : Promise.resolve({});

    await expect(flushPendingBookmarks(settings)).resolves.toBe(1);
    expect(queued()).toEqual(["https://b.example", "https://c.example"]);
  });

  it("drops a link the server rejects and carries on", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    state.respond = (url) =>
      url === "https://a.example"
        ? Promise.reject(trpcError("BAD_REQUEST"))
        : Promise.resolve({});

    await expect(flushPendingBookmarks(settings)).resolves.toBe(1);
    expect(queued()).toEqual([]);
  });

  it("sends each link once when flushes overlap", async () => {
    queuePendingLink(settings, "https://a.example");

    await Promise.all([
      flushPendingBookmarks(settings),
      flushPendingBookmarks(settings),
    ]);
    expect(state.sent).toEqual(["https://a.example"]);
  });

  it("sends queued notes in order with links", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingBookmark(settings, { type: "text", text: "remember this" });
    queuePendingBookmark(settings, { type: "text", text: "remember this" });

    await expect(flushPendingBookmarks(settings)).resolves.toBe(2);
    expect(state.sent).toEqual(["https://a.example", "note:remember this"]);
    expect(queued()).toEqual([]);
  });

  it("reads links queued before notes were supported", () => {
    createMMKV({ id: "karakeep-pending-links" }).set(
      `queue:${encodeURIComponent(scope)}`,
      JSON.stringify([{ url: "https://old.example", savedAt: 1 }]),
    );
    expect(getPendingBookmarks(scope)).toEqual([
      { type: "link", url: "https://old.example", savedAt: 1 },
    ]);
  });

  it("won't remove an item once it's being sent", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    let removed: boolean[] = [];
    state.respond = () => {
      removed = [
        removePendingBookmark(scope, {
          type: "link",
          url: "https://a.example",
        }),
        removePendingBookmark(scope, {
          type: "link",
          url: "https://b.example",
        }),
      ];
      return Promise.resolve({});
    };

    await expect(flushPendingBookmarks(settings)).resolves.toBe(1);
    expect(removed).toEqual([false, true]);
    expect(state.sent).toEqual(["https://a.example"]);
  });
});
