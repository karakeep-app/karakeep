import { File } from "expo-file-system";
import { Image } from "expo-image";

/**
 * Reads an image into a data URI, for web views, which can't send our API key
 * or see the app's files. Goes through expo-image's cache, so a picture that
 * was already shown on a card is there right away, and offline.
 */
export async function loadImageDataUri(
  url: string,
  headers?: Record<string, string>,
): Promise<string | null> {
  let path = await Image.getCachePathAsync(url);
  if (!path) {
    await Image.prefetch(url, { cachePolicy: "disk", headers });
    path = await Image.getCachePathAsync(url);
  }
  if (!path) {
    return null;
  }
  const base64 = await new File(`file://${path}`).base64();
  // Browsers work out the actual image format from the data.
  return `data:image/png;base64,${base64}`;
}
