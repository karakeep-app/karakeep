import type { SiteAdapter } from "./types";

export const google: SiteAdapter = {
  id: "google",
  humanOnlyInterstitials: {
    // The EU/UK consent wall (see also the youtube adapter) and /sorry captcha.
    titles: ["before you continue to google"],
    bodyMarkers: ["our systems have detected unusual traffic"],
  },
};
