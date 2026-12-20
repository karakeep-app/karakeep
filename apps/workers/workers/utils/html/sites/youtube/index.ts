import type { SiteAdapter } from "../types";

const YOUTUBE_HOST_PATTERN =
  /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;

export const youtube: SiteAdapter = {
  id: "youtube",
  matches: (hostname) => YOUTUBE_HOST_PATTERN.test(hostname),

  metascraper: {
    // Must win over metascraper-date, see createYoutubeDatePublishedRule.
    "before-date": async () => {
      const { createYoutubeDatePublishedRule } = await import("./metascraper");
      return [createYoutubeDatePublishedRule()];
    },
    "after-date": async () => {
      const { createYoutubeRules } = await import("./metascraper");
      return [await createYoutubeRules()];
    },
  },

  humanOnlyInterstitials: {
    // Google's EU/UK consent wall.
    titles: ["before you continue to youtube"],
  },
};
