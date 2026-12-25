import type { SiteAdapter } from "../types";
import { isRedditHost, isRedditWallUrl } from "./wall";

export const reddit: SiteAdapter = {
  id: "reddit",
  matches: isRedditHost,

  envVars: ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"],

  metadata: async () => (await import("./metadata")).redditMetadataRules,

  provideContent: async (url) => {
    const { getRedditPostContent } = await import("./metadata");
    return await getRedditPostContent(url);
  },

  provideFallbackContent: async (url) => {
    const { getRedditFallbackContent } = await import("./metadata");
    return await getRedditFallbackContent(url);
  },

  isWallUrl: (url) => isRedditWallUrl(url),

  humanOnlyInterstitials: {
    titles: ["reddit - prove your humanity"],
    bodyMarkers: ["log in to use old reddit"],
  },
};
