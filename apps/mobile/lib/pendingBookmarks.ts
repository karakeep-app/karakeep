import { useSyncExternalStore } from "react";
import { createMMKV } from "react-native-mmkv";
import { z } from "zod";

import { getTRPCClient } from "@karakeep/shared-react/providers/trpc-provider";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { Settings } from "./settings";
import type { ConnectionStatus } from "./useConnectionStatus";
import { getOfflineLibraryScope } from "./offlineLibrary";
import { useSettings } from "./settings";

// Links and notes saved while the server couldn't be reached, waiting to be
// sent.
const zPendingBookmarks = z.array(
  z.union([
    z.object({
      type: z.literal("text"),
      text: z.string(),
      savedAt: z.number(),
    }),
    z.object({
      // Queued before notes could be, so stored without a type.
      type: z.literal("link").default("link"),
      url: z.string(),
      savedAt: z.number(),
    }),
  ]),
);
export type PendingBookmark = z.infer<typeof zPendingBookmarks>[number];
export type PendingBookmarkInput =
  | { type: "link"; url: string }
  | { type: "text"; text: string };

// The store id predates notes; renaming it would lose queued links.
const pendingBookmarksStorage = createMMKV({
  id: "karakeep-pending-links",
});

function queueKey(scope: string) {
  return `queue:${encodeURIComponent(scope)}`;
}

/** Identifies a queued item. The queue never holds two with the same one. */
export function pendingBookmarkKey(item: PendingBookmarkInput) {
  return item.type === "link" ? `link:${item.url}` : `text:${item.text}`;
}

function parsePendingBookmarks(raw: string | undefined): PendingBookmark[] {
  if (!raw) {
    return [];
  }
  try {
    const result = zPendingBookmarks.safeParse(JSON.parse(raw));
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

export function getPendingBookmarks(scope: string): PendingBookmark[] {
  return parsePendingBookmarks(
    pendingBookmarksStorage.getString(queueKey(scope)),
  );
}

function setPendingBookmarks(scope: string, items: PendingBookmark[]) {
  if (items.length === 0) {
    pendingBookmarksStorage.remove(queueKey(scope));
  } else {
    pendingBookmarksStorage.set(queueKey(scope), JSON.stringify(items));
  }
}

// API key sign-ins all share one scope per server, so a save or sync that
// outlives its session must not touch the queue of whoever signs in next.
function isCurrentSession(settings: Settings) {
  return (
    !!settings.apiKey &&
    useSettings.getState().settings.settings.apiKey === settings.apiKey
  );
}

/** Queues a link or note for the session in `settings`, if it's still signed in. */
export function queuePendingBookmark(
  settings: Settings,
  input: PendingBookmarkInput,
  savedAt = Date.now(),
) {
  if (!isCurrentSession(settings)) {
    return;
  }
  const scope = getOfflineLibraryScope(settings);
  const items = getPendingBookmarks(scope);
  const key = pendingBookmarkKey(input);
  if (items.some((item) => pendingBookmarkKey(item) === key)) {
    return;
  }
  setPendingBookmarks(scope, [...items, { ...input, savedAt }]);
}

function dropFromQueue(scope: string, item: PendingBookmarkInput) {
  const key = pendingBookmarkKey(item);
  setPendingBookmarks(
    scope,
    getPendingBookmarks(scope).filter(
      (other) => pendingBookmarkKey(other) !== key,
    ),
  );
}

// The item a flush is sending right now. Once its request is out, removing it
// locally can't stop the server from saving it.
let sendingKey: string | undefined;
const sendingListeners = new Set<() => void>();

function setSendingKey(key: string | undefined) {
  sendingKey = key;
  sendingListeners.forEach((listener) => listener());
}

function subscribeToSending(onChange: () => void) {
  sendingListeners.add(onChange);
  return () => {
    sendingListeners.delete(onChange);
  };
}

/** The key of the queued item being sent right now, if any. */
export function useSendingBookmarkKey() {
  return useSyncExternalStore(subscribeToSending, () => sendingKey);
}

/**
 * Takes an item off the queue before it's sent. Refuses, returning false, if
 * it's already being sent.
 */
export function removePendingBookmark(
  scope: string,
  item: PendingBookmarkInput,
) {
  if (pendingBookmarkKey(item) === sendingKey) {
    return false;
  }
  dropFromQueue(scope, item);
  return true;
}

export function clearPendingBookmarks() {
  pendingBookmarksStorage.clearAll();
}

function subscribeToPendingBookmarks(onStoreChange: () => void) {
  const listener = pendingBookmarksStorage.addOnValueChangedListener(() => {
    onStoreChange();
  });
  return () => listener.remove();
}

// useSyncExternalStore needs the same array back until the queue changes.
const snapshots = new Map<
  string,
  { raw: string | undefined; items: PendingBookmark[] }
>();

function getSnapshot(scope: string) {
  const raw = pendingBookmarksStorage.getString(queueKey(scope));
  const cached = snapshots.get(scope);
  if (cached && cached.raw === raw) {
    return cached.items;
  }
  const items = parsePendingBookmarks(raw);
  snapshots.set(scope, { raw, items });
  return items;
}

/** The queue for `scope`, oldest first. */
export function usePendingBookmarks(scope: string) {
  return useSyncExternalStore(subscribeToPendingBookmarks, () =>
    getSnapshot(scope),
  );
}

export function usePendingBookmarkCount(scope: string) {
  return usePendingBookmarks(scope).length;
}

/** Whether a save should skip the request and go straight to the queue. */
export function isKnownUnreachable(status: ConnectionStatus) {
  return status === "device-offline" || status === "server-unreachable";
}

function errorCode(error: unknown) {
  if (
    typeof error === "object" &&
    error !== null &&
    "data" in error &&
    typeof error.data === "object" &&
    error.data !== null &&
    "code" in error.data &&
    typeof error.data.code === "string"
  ) {
    return error.data.code;
  }
  return undefined;
}

/**
 * A tRPC error without a server error code never got an answer from the
 * server: no connection, a timeout, or something in between that isn't
 * Karakeep.
 */
export function isUnreachableError(error: unknown) {
  return errorCode(error) === undefined;
}

let flushing: Promise<number> | undefined;

/**
 * Sends queued items, oldest first, and resolves with how many were saved.
 * Stops at the first one the server can't take right now, keeping it and the
 * rest for the next attempt.
 */
export function flushPendingBookmarks(settings: Settings) {
  flushing ??= flush(settings).finally(() => {
    flushing = undefined;
  });
  return flushing;
}

async function flush(settings: Settings) {
  const scope = getOfflineLibraryScope(settings);
  const client = getTRPCClient(settings, "mobile");
  let saved = 0;
  for (;;) {
    if (!isCurrentSession(settings)) {
      return saved;
    }
    // Re-read each time: items can be queued or removed while a request is in
    // flight.
    const [next] = getPendingBookmarks(scope);
    if (!next) {
      return saved;
    }
    // Sort it where it was saved, not where the connection came back.
    const createdAt = new Date(next.savedAt);
    setSendingKey(pendingBookmarkKey(next));
    try {
      await client.bookmarks.createBookmark.mutate(
        next.type === "link"
          ? {
              type: BookmarkTypes.LINK,
              url: next.url,
              source: "mobile",
              createdAt,
            }
          : {
              type: BookmarkTypes.TEXT,
              text: next.text,
              source: "mobile",
              createdAt,
            },
      );
      saved++;
    } catch (error) {
      // The server rejected the item itself, so retrying can't help and would
      // hold up everything queued behind it.
      if (errorCode(error) !== "BAD_REQUEST") {
        return saved;
      }
    } finally {
      setSendingKey(undefined);
    }
    if (!isCurrentSession(settings)) {
      return saved;
    }
    dropFromQueue(scope, next);
  }
}
