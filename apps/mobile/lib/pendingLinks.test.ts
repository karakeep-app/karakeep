import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sent: [] as string[],
  respond: (_url: string): Promise<unknown> => Promise.resolve({}),
  signedInKey: "key" as string | undefined,
}));

vi.mock("react-native-mmkv", async () => {
  const { createFakeMMKV } = await import("./testing/fakeMmkv");
  return { createMMKV: createFakeMMKV };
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
        mutate: (input: { url: string }) => {
          state.sent.push(input.url);
          return state.respond(input.url);
        },
      },
    },
  }),
}));

const {
  clearPendingLinks,
  flushPendingLinks,
  getPendingLinks,
  queuePendingLink,
} = await import("./pendingLinks");

const settings = {
  address: "https://keep.example.com",
  apiKey: "key",
  apiKeyId: "key-id",
} as Parameters<typeof flushPendingLinks>[0];
const scope = "https://keep.example.com|key-id";

function trpcError(code?: string) {
  return Object.assign(new Error("failed"), {
    data: code ? { code } : undefined,
  });
}

const queued = () => getPendingLinks(scope).map((link) => link.url);

beforeEach(() => {
  clearPendingLinks();
  state.sent = [];
  state.respond = () => Promise.resolve({});
  state.signedInKey = "key";
});

describe("pending links", () => {
  it("stops sending when the session signs out mid-flush", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    state.respond = () => {
      state.signedInKey = undefined;
      return Promise.resolve({});
    };

    await expect(flushPendingLinks(settings)).resolves.toBe(1);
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

    await expect(flushPendingLinks(settings)).resolves.toBe(2);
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

    await expect(flushPendingLinks(settings)).resolves.toBe(1);
    expect(queued()).toEqual(["https://b.example", "https://c.example"]);
  });

  it("drops a link the server rejects and carries on", async () => {
    queuePendingLink(settings, "https://a.example");
    queuePendingLink(settings, "https://b.example");
    state.respond = (url) =>
      url === "https://a.example"
        ? Promise.reject(trpcError("BAD_REQUEST"))
        : Promise.resolve({});

    await expect(flushPendingLinks(settings)).resolves.toBe(1);
    expect(queued()).toEqual([]);
  });

  it("sends each link once when flushes overlap", async () => {
    queuePendingLink(settings, "https://a.example");

    await Promise.all([
      flushPendingLinks(settings),
      flushPendingLinks(settings),
    ]);
    expect(state.sent).toEqual(["https://a.example"]);
  });
});
