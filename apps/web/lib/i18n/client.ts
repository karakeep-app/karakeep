"use client";

import i18next from "i18next";
import resourcesToBackend from "i18next-resources-to-backend";
import {
  initReactI18next,
  Trans as TransOrg,
  useTranslation as useTranslationOrg,
} from "react-i18next";

import {
  defaultNS,
  fallbackLng,
  getOptions,
  resolveSupportedLang,
} from "./settings";

const runsOnServerSide = typeof window === "undefined";

// Server components populate this map with only the locales requested so SSR
// doesn't eagerly preload all 36 locale bundles into the server heap.
const SERVER_I18N_CACHE_KEY = "__karakeep_server_i18n_resources__";
type ServerI18nResourceCache = Map<string, Record<string, unknown>>;

function getServerResourceCache(): ServerI18nResourceCache | undefined {
  if (!runsOnServerSide) {
    return undefined;
  }
  return (
    globalThis as typeof globalThis & {
      [SERVER_I18N_CACHE_KEY]?: ServerI18nResourceCache;
    }
  )[SERVER_I18N_CACHE_KEY];
}

export function syncServerI18nResources(lang: string): void {
  const cache = getServerResourceCache();
  if (!cache) {
    return;
  }
  const resolved = resolveSupportedLang(lang);
  for (const lng of resolved === fallbackLng
    ? [fallbackLng]
    : [fallbackLng, resolved]) {
    if (!i18next.hasResourceBundle(lng, defaultNS)) {
      const resource = cache.get(`${lng}:${defaultNS}`);
      if (resource) {
        i18next.addResourceBundle(lng, defaultNS, resource, true, false);
      }
    }
  }
}

i18next
  .use(initReactI18next)
  .use(
    resourcesToBackend(
      (language: string, namespace: string) =>
        import(`./locales/${language}/${namespace}.json`),
    ),
  )
  .init({
    ...getOptions(),
    lng: undefined, // let detect the language on client side
    debug: false,
    interpolation: {
      escapeValue: false, // not needed for react as it escapes by default
    },
    preload: runsOnServerSide ? [fallbackLng] : [],
  });

export const useTranslation = useTranslationOrg;
export const Trans = TransOrg;
export const i18n = i18next;
