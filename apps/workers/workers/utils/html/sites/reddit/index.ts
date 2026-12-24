import type { SiteAdapter } from "../types";
import { isRedditWallUrl } from "./wall";

const REDDIT_HOST_PATTERN = /(?:^|\.)reddit\.[^.]+$/i;

export const reddit: SiteAdapter = {
  id: "reddit",
  matches: (hostname) => REDDIT_HOST_PATTERN.test(hostname),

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
