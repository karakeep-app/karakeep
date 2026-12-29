import type { SiteAdapter } from "../types";

const AMAZON_HOST_PATTERN = /(?:^|\.)(?:amazon|amzn)\.|(?:^|\.)a\.co$/i;

export const amazon: SiteAdapter = {
  id: "amazon",
  matches: (hostname) => AMAZON_HOST_PATTERN.test(hostname),

  metadata: async () => (await import("./metadata")).amazonMetadataRules,

  /**
   * Removes elements hidden by Amazon's `.aok-hidden` utility class (which
   * Defuddle's built-in hidden-element pass does not recognize and which often
   * wraps raw buybox JSON blobs that otherwise leak into reader view).
   */
  prepareDocument(document) {
    for (const el of document.querySelectorAll(".aok-hidden")) {
      if (
        el.tagName.toLowerCase() === "math" ||
        el.querySelector("math, [data-mathml], .katex-mathml")
      ) {
        continue;
      }
      el.remove();
    }
  },

  humanOnlyInterstitials: {
    // Amazon's soft-block interstitial ("Click the button below to continue
    // shopping") and classic captcha form.
    bodyMarkers: [
      "click the button below to continue shopping",
      "/errors/validatecaptcha",
      "/errors_page/validatecaptcha",
    ],
  },
};
