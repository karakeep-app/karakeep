import { Platform } from "react-native";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { z } from "zod";

import type { PendingBookmarkInput } from "./pendingBookmarks";
import type { Settings } from "./settings";

// The iOS share extension saves without opening the app. It runs in its own
// process, so what they share goes through the app group that expo-share-intent
// sets up. The extension's side is plugins/share-extension/ShareExtension/AppGroup.swift.

const appGroup = `group.${Constants.expoConfig?.ios?.bundleIdentifier}`;

function sharedDirectory() {
  const container = Paths.appleSharedContainers[appGroup];
  return container && new Directory(container, "share-extension");
}

function queueDirectory() {
  const directory = sharedDirectory();
  return directory && new Directory(directory, "queue");
}

/** The id in the API key, which isn't secret: "ak2_<id>_<secret>". */
function sessionId(settings: Settings) {
  return settings.apiKey?.split("_")[1];
}

/**
 * Hands the extension what it needs to reach the server. Without an API key it
 * knows that nobody is signed in.
 */
export async function updateShareExtension(settings: Settings) {
  if (Platform.OS !== "ios") {
    return;
  }
  const { address, apiKey, customHeaders } = settings;
  try {
    await SecureStore.setItemAsync(
      "credentials",
      JSON.stringify({
        address,
        apiKey,
        customHeaders,
        sessionId: sessionId(settings),
      }),
      { keychainService: "share-extension", accessGroup: appGroup },
    );
  } catch (error) {
    // Sharing is a side feature: don't let it break signing in or out.
    console.warn("Couldn't update the share extension", error);
  }
}

const zQueuedShare = z.object({
  share: z.union([
    z.object({ type: z.literal("link"), url: z.string() }),
    z.object({ type: z.literal("text"), text: z.string() }),
  ]),
  savedAt: z.number(),
  // Missing if it was saved before the extension got its credentials.
  sessionId: z.string().optional(),
  // Set while the extension is still trying to send it.
  sendingUntil: z.number().optional(),
});

/**
 * Passes on what the extension couldn't send, oldest first. Each share is only
 * deleted once `onShare` has stored it.
 */
export function takeQueuedShares(
  settings: Settings,
  onShare: (share: PendingBookmarkInput, savedAt: number) => void,
) {
  const queue = queueDirectory();
  if (!queue?.exists) {
    return;
  }
  const shares = queue.list().flatMap((file) => {
    const text = file instanceof File ? readText(file) : undefined;
    if (text === undefined) {
      return [];
    }
    const queued = zQueuedShare.safeParse(parseJson(text)).data;
    return (queued?.sendingUntil ?? 0) > Date.now() ? [] : [{ file, queued }];
  });
  shares.sort((a, b) => (a.queued?.savedAt ?? 0) - (b.queued?.savedAt ?? 0));
  for (const { file, queued } of shares) {
    // Anything else was left by an account that has since signed out.
    if (
      queued &&
      (queued.sessionId ?? sessionId(settings)) === sessionId(settings)
    ) {
      onShare(queued.share, queued.savedAt);
    }
    if (file.exists) {
      file.delete();
    }
  }
}

export function clearQueuedShares() {
  const queue = queueDirectory();
  if (queue?.exists) {
    queue.delete();
  }
}

/** The extension deletes a file once it's sent, which can be at any moment. */
function readText(file: File) {
  try {
    return file.textSync();
  } catch {
    return undefined;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Whether the extension saved anything since this was last called. */
export function takeShareExtensionUse() {
  const directory = sharedDirectory();
  const marker = directory && new File(directory, "used");
  if (!marker?.exists) {
    return false;
  }
  marker.delete();
  return true;
}
