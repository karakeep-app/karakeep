import type { SiteAdapter } from "./types";

const YOUTUBE_HOST_PATTERN =
  /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;

export const youtube: SiteAdapter = {
  id: "youtube",
  matches: (hostname) => YOUTUBE_HOST_PATTERN.test(hostname),

  // The home page has no publisher, and its logo reads as the country code.
  metadata: () => ({ publisher: [() => "YouTube"] }),

  humanOnlyInterstitials: {
    // Google's EU/UK consent wall.
    titles: ["before you continue to youtube"],
  },
};
