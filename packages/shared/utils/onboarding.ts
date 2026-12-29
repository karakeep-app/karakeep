// Pages with a good picture and enough text to tag, which load without a
// browser.
const SAMPLE_BOOKMARK_URLS = [
  "https://en.wikipedia.org/wiki/Ramen",
  "https://en.wikipedia.org/wiki/Mount_Fuji",
  "https://en.wikipedia.org/wiki/Aurora",
  "https://en.wikipedia.org/wiki/Voyager_Golden_Record",
  "https://en.wikipedia.org/wiki/Antikythera_mechanism",
  "https://ciechanow.ski/mechanical-watch/",
];

/** The page saved from the last onboarding slide, a random one each time. */
export function pickSampleBookmarkUrl() {
  return SAMPLE_BOOKMARK_URLS[
    Math.floor(Math.random() * SAMPLE_BOOKMARK_URLS.length)
  ];
}
