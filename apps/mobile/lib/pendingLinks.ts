import { useSyncExternalStore } from "react";
import { createMMKV } from "react-native-mmkv";
import { z } from "zod";

import { getTRPCClient } from "@karakeep/shared-react/providers/trpc-provider";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { Settings } from "./settings";
import type { ConnectionStatus } from "./useConnectionStatus";
import { getOfflineLibraryScope } from "./offlineLibrary";
import { useSettings } from "./settings";

// Links saved while the server couldn't be reached, waiting to be sent.
const zPendingLinks = z.array(
  z.object({
    url: z.string(),
    savedAt: z.number(),
  }),
);
export type PendingLink = z.infer<typeof zPendingLinks>[number];

const pendingLinksStorage = createMMKV({
  id: "karakeep-pending-links",
});

function queueKey(scope: string) {
  return `queue:${encodeURIComponent(scope)}`;
}

export function getPendingLinks(scope: string): PendingLink[] {
  const raw = pendingLinksStorage.getString(queueKey(scope));
  if (!raw) {
    return [];
  }
  try {
    const result = zPendingLinks.safeParse(JSON.parse(raw));
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

function setPendingLinks(scope: string, links: PendingLink[]) {
  if (links.length === 0) {
    pendingLinksStorage.remove(queueKey(scope));
  } else {
    pendingLinksStorage.set(queueKey(scope), JSON.stringify(links));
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

/** Queues a link for the session in `settings`, if it's still signed in. */
export function queuePendingLink(settings: Settings, url: string) {
  if (!isCurrentSession(settings)) {
    return;
  }
  const scope = getOfflineLibraryScope(settings);
  const links = getPendingLinks(scope);
  if (links.some((link) => link.url === url)) {
    return;
  }
  setPendingLinks(scope, [...links, { url, savedAt: Date.now() }]);
}

export function clearPendingLinks() {
  pendingLinksStorage.clearAll();
}

function subscribeToPendingLinks(onStoreChange: () => void) {
  const listener = pendingLinksStorage.addOnValueChangedListener(() => {
    onStoreChange();
  });
  return () => listener.remove();
}

export function usePendingLinkCount(scope: string) {
  return useSyncExternalStore(
    subscribeToPendingLinks,
    () => getPendingLinks(scope).length,
  );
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
 * Sends queued links, oldest first, and resolves with how many were saved.
 * Stops at the first one the server can't take right now, keeping it and the
 * rest for the next attempt.
 */
export function flushPendingLinks(settings: Settings) {
  flushing ??= flush(settings).finally(() => {
    flushing = undefined;
  });
  return flushing;
}

async function flush(settings: Settings) {
  const scope = getOfflineLibraryScope(settings);
  const client = getTRPCClient(settings);
  let saved = 0;
  for (;;) {
    if (!isCurrentSession(settings)) {
      return saved;
    }
    // Re-read each time: links can be queued while a request is in flight.
    const [next] = getPendingLinks(scope);
    if (!next) {
      return saved;
    }
    try {
      await client.bookmarks.createBookmark.mutate({
        type: BookmarkTypes.LINK,
        url: next.url,
        source: "mobile",
        // Sort it where it was saved, not where the connection came back.
        createdAt: new Date(next.savedAt),
      });
      saved++;
    } catch (error) {
      // The server rejected the link itself, so retrying can't help and would
      // hold up everything queued behind it.
      if (errorCode(error) !== "BAD_REQUEST") {
        return saved;
      }
    }
    if (!isCurrentSession(settings)) {
      return saved;
    }
    setPendingLinks(
      scope,
      getPendingLinks(scope).filter((link) => link.url !== next.url),
    );
  }
}
