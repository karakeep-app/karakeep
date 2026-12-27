import { Platform } from "react-native";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { z } from "zod";

import type { Settings } from "./settings";

// The iOS share extension saves without opening the app. It runs in its own
// process, so what they share goes through the app group that expo-share-intent
// sets up. The extension's side is plugins/share-extension/ShareExtension/AppGroup.swift.

const appGroup = `group.${Constants.expoConfig?.ios?.bundleIdentifier}`;

function sharedDirectory() {
  const container = Paths.appleSharedContainers[appGroup];
  return container && new Directory(container, "share-extension");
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
      JSON.stringify({ address, apiKey, customHeaders }),
      { keychainService: "share-extension", accessGroup: appGroup },
    );
  } catch (error) {
    // Sharing is a side feature: don't let it break signing in or out.
    console.warn("Couldn't update the share extension", error);
  }
}

const zQueuedShare = z.union([
  z.object({
    type: z.literal("link"),
    url: z.string(),
    savedAt: z.number(),
  }),
  z.object({
    type: z.literal("text"),
    text: z.string(),
    savedAt: z.number(),
  }),
]);

/** Takes over what the extension couldn't send, oldest first. */
export function takeQueuedShares() {
  const directory = sharedDirectory();
  const queue = directory && new Directory(directory, "queue");
  if (!queue?.exists) {
    return [];
  }
  return queue
    .list()
    .flatMap((file) => {
      if (!(file instanceof File)) {
        return [];
      }
      const share = zQueuedShare.safeParse(parseJson(file.textSync()));
      file.delete();
      return share.success ? [share.data] : [];
    })
    .sort((a, b) => a.savedAt - b.savedAt);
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
