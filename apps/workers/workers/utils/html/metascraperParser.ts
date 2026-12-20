import type { Rules } from "metascraper";
import metascraper from "metascraper";
import metascraperAuthor from "metascraper-author";
import metascraperDate from "metascraper-date";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperPublisher from "metascraper-publisher";
import metascraperTitle from "metascraper-title";
import metascraperUrl from "metascraper-url";

import type { MetascraperSlot, SiteAdapter } from "./sites";
import metascraperSafeFavicon from "./metascraperSafeFavicon";

async function loadSlot(
  adapters: SiteAdapter[],
  slot: MetascraperSlot,
): Promise<Rules[]> {
  const loaded = await Promise.all(
    adapters.map((adapter) => adapter.metascraper?.[slot]?.() ?? []),
  );
  return loaded.flat();
}

/**
 * Builds the metascraper parser for a page: the generic rules, with the rules
 * of the site adapters matching the page's URL in their slots (see
 * `MetascraperSlot`). Site rules (and their heavy dependencies) are only
 * loaded when an adapter matches.
 */
export async function buildMetascraperParser(adapters: SiteAdapter[]) {
  const [beforeDate, afterDate, beforeImage] = await Promise.all([
    loadSlot(adapters, "before-date"),
    loadSlot(adapters, "after-date"),
    loadSlot(adapters, "before-image"),
  ]);

  return metascraper([
    ...beforeDate,
    metascraperDate({
      dateModified: true,
      datePublished: true,
    }),
    ...afterDate,
    metascraperAuthor(),
    metascraperPublisher(),
    metascraperTitle(),
    metascraperDescription(),
    ...beforeImage,
    metascraperImage(),
    metascraperSafeFavicon(),
    metascraperUrl(),
  ]);
}
