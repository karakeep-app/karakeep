import type { SiteAdapter } from "../types";

const AMAZON_HOST_PATTERN = /(?:^|\.)(?:amazon|amzn)\.|(?:^|\.)a\.co$/i;

export const amazon: SiteAdapter = {
  id: "amazon",
  matches: (hostname) => AMAZON_HOST_PATTERN.test(hostname),

  metascraper: {
    // The improved rules go before metascraper-amazon so that their product
    // image wins, while metascraper-amazon still provides the other fields.
    "after-date": async () => {
      const [
        { default: metascraperAmazonImproved },
        { default: metascraperAmazon },
      ] = await Promise.all([
        import("./metascraper"),
        import("metascraper-amazon"),
      ]);
      return [metascraperAmazonImproved(), metascraperAmazon()];
    },
  },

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
