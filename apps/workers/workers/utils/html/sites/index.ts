// The registry of site adapters. To teach the parser about a site, add (or
// extend) its adapter here rather than adding host checks to the generic
// pipeline stages.
import type { SiteAdapter } from "./types";
import { getHostname } from "../url";
import { amazon } from "./amazon";
import { google } from "./google";
import { facebook, threads } from "./meta";
import { reddit } from "./reddit";
import { wechat } from "./wechat";
import { x } from "./x";
import { youtube } from "./youtube";
import { zhihu } from "./zhihu";

export type { SiteAdapter } from "./types";

/**
 * In order: when several adapters match a URL, their metadata rules and
 * document fixups run in this order.
 */
export const SITE_ADAPTERS: readonly SiteAdapter[] = [
  amazon,
  youtube,
  reddit,
  x,
  facebook,
  threads,
  google,
  zhihu,
  wechat,
];

export function getSiteAdapters(url: string): SiteAdapter[] {
  const hostname = getHostname(url);
  if (!hostname) {
    return [];
  }
  return SITE_ADAPTERS.filter((adapter) => adapter.matches?.(hostname));
}

/** The environment variables that the adapters matching `url` read. */
export function getSiteEnv(url: string): Record<string, string | undefined> {
  const names = getSiteAdapters(url).flatMap(
    (adapter) => adapter.envVars ?? [],
  );
  return Object.fromEntries(names.map((name) => [name, process.env[name]]));
}

/**
 * Whether `url` is a login or verification wall of a known site (see
 * `SiteAdapter.isWallUrl`).
 */
export function isSiteWallUrl(url: string): boolean {
  return getSiteAdapters(url).some((adapter) => adapter.isWallUrl?.(url));
}

/** Every adapter's human-only interstitial titles, trimmed and lowercased. */
export const SITE_HUMAN_ONLY_TITLES: readonly string[] = SITE_ADAPTERS.flatMap(
  (adapter) => adapter.humanOnlyInterstitials?.titles ?? [],
).map((title) => title.trim().toLowerCase());

/** Every adapter's human-only interstitial markup markers, lowercased. */
export const SITE_HUMAN_ONLY_BODY_MARKERS: readonly string[] =
  SITE_ADAPTERS.flatMap(
    (adapter) => adapter.humanOnlyInterstitials?.bodyMarkers ?? [],
  ).map((marker) => marker.toLowerCase());
