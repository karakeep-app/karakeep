import type { ImageTransition } from "expo-image";

/**
 * Fades an image in the first time it's downloaded. Cached images show right
 * away, so they don't fade again when scrolling back or switching tabs. This has
 * to be "all": expo-image only uses its disk cache by default.
 */
export const IMAGE_FADE: ImageTransition = {
  duration: 200,
  skipOnCacheHit: "all",
};
