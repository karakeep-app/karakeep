// Facebook and Threads.
import type { SiteAdapter } from "./types";

const FACEBOOK_HOST_PATTERN = /(?:^|\.)(?:facebook\.com|fb\.com)$/i;
const THREADS_HOST_PATTERN = /(?:^|\.)(?:threads\.net|threads\.com)$/i;

/**
 * Un-hides the main content container that Meta marks with
 * `aria-hidden="true"` when displaying a logged-out login/cookie modal.
 */
function unhideScrollview(document: Document): void {
  const scrollview = document.querySelector('#scrollview[aria-hidden="true"]');
  if (scrollview) {
    scrollview.removeAttribute("aria-hidden");
  }
}

export const facebook: SiteAdapter = {
  id: "facebook",
  matches: (hostname) => FACEBOOK_HOST_PATTERN.test(hostname),

  /**
   * Un-hides the main content behind the logged-out modal, and unwraps post
   * `[role="dialog"]` containers that wrap `[role="article"]` so Defuddle
   * doesn't strip the post itself as a popup overlay.
   */
  prepareDocument(document) {
    unhideScrollview(document);
    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (dialog.querySelector('[role="article"]')) {
        dialog.removeAttribute("role");
        dialog.removeAttribute("aria-modal");
      } else if (
        dialog.querySelector('input[type="password"], form[action*="login"]')
      ) {
        dialog.remove();
      }
    }
  },

  humanOnlyInterstitials: {
    // Login walls.
    titles: ["log in or sign up to view", "log into facebook"],
  },
};

export const threads: SiteAdapter = {
  id: "threads",
  matches: (hostname) => THREADS_HOST_PATTERN.test(hostname),
  prepareDocument: unhideScrollview,
};
