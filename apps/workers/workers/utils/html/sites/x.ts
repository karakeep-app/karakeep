import type { SiteAdapter } from "./types";

const X_HOST_PATTERN = /(?:^|\.)(?:twitter\.com|x\.com)$/i;
const X_POST_PATH_PATTERN = /^\/(?:\w+|i\/web)\/status\/\d+/;

export const x: SiteAdapter = {
  id: "x",
  matches: (hostname) => X_HOST_PATTERN.test(hostname),

  // X shows a splash screen with its logo until its scripts load, and sets the
  // title along with the content.
  readySelector:
    "html:not(:has(#loading-x-anim-svgs)) > head > title:not(:empty)",

  // Missing posts have no article element.
  isPost: (url, document) =>
    X_POST_PATH_PATTERN.test(new URL(url).pathname) &&
    !!document.querySelector("article"),

  metadata: () => ({
    // The post's own media, as `og:image` is often the author's avatar.
    image: [
      ({ $ }) => $("video[poster]").attr("poster"),
      ({ $ }) => $('[data-testid="tweetPhoto"] img').attr("src"),
      ({ $ }) => $('[data-testid="card.layoutLarge.media"] img').attr("src"),
      ({ metaTags }) =>
        metaTags.get("og:image")?.replace(/_200x200\.jpg$/, "_400x400.jpg"),
    ],
  }),
};
