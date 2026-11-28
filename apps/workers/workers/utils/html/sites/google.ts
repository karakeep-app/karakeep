import type { SiteAdapter } from "./types";

export const google: SiteAdapter = {
  id: "google",
  humanOnlyInterstitials: {
    // The EU/UK consent wall (see also the youtube adapter).
    titles: ["before you continue to google"],
  },
};
