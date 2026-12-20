import type { SiteAdapter } from "./types";

export const zhihu: SiteAdapter = {
  id: "zhihu",
  humanOnlyInterstitials: {
    // Security verification.
    titles: ["安全验证 - 知乎", "安全验证"],
  },
};
