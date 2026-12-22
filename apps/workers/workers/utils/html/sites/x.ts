import type { SiteAdapter } from "./types";

const X_HOST_PATTERN = /(?:^|\.)(?:twitter\.com|x\.com)$/i;

export const x: SiteAdapter = {
  id: "x",
  matches: (hostname) => X_HOST_PATTERN.test(hostname),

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
