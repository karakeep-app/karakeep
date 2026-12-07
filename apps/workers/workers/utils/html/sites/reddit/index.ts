import type { SiteAdapter } from "../types";
import { isRedditWallUrl } from "./wall";

const REDDIT_HOST_PATTERN = /(?:^|\.)reddit\.[^.]+$/i;

export const reddit: SiteAdapter = {
  id: "reddit",
  matches: (hostname) => REDDIT_HOST_PATTERN.test(hostname),

  metascraper: {
    // metascraper-date still wins dates; the post's JSON API wins the rest.
    "after-date": async () => {
      const { default: metascraperReddit } = await import("./metascraper");
      return [metascraperReddit()];
    },
  },

  provideContent: async (url) => {
    const { getRedditPostContent } = await import("./metascraper");
    return await getRedditPostContent(url);
  },

  provideFallbackContent: async (url) => {
    const { getRedditFallbackContent } = await import("./metascraper");
    return await getRedditFallbackContent(url);
  },

  isWallUrl: (url) => isRedditWallUrl(url),

  humanOnlyInterstitials: {
    titles: ["reddit - prove your humanity"],
    bodyMarkers: ["log in to use old reddit"],
  },
};
