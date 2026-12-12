import type { SiteAdapter } from "../types";

const NCBI_HOSTS = new Set([
  "pubmed.ncbi.nlm.nih.gov",
  "pmc.ncbi.nlm.nih.gov",
  "www.ncbi.nlm.nih.gov",
  "ncbi.nlm.nih.gov",
]);

/**
 * PubMed and PubMed Central articles, from NCBI's E-utilities API. NCBI serves
 * headless browsers a bot check, so the API is the only reliable source; it
 * wins every field, and its abstract becomes the bookmark's content.
 */
export const pubmed: SiteAdapter = {
  id: "pubmed",
  matches: (hostname) => NCBI_HOSTS.has(hostname.toLowerCase()),

  metascraper: {
    "before-date": async () => {
      const { default: metascraperPubmed } = await import("./pubmed");
      return [metascraperPubmed()];
    },
  },

  provideContent: async (url) => {
    const { getPubmedContent } = await import("./pubmed");
    return await getPubmedContent(url);
  },
};
