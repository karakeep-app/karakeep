import type { SiteAdapter } from "./types";

const X_HOST_PATTERN = /(?:^|\.)(?:twitter\.com|x\.com)$/i;

export const x: SiteAdapter = {
  id: "x",
  matches: (hostname) => X_HOST_PATTERN.test(hostname),

  metascraper: {
    // The generic rules still win author, publisher, title and description.
    "before-image": async () => {
      const { default: metascraperX } = await import("metascraper-x");
      return [metascraperX()];
    },
  },
};
