import { supportedLangs } from "@karakeep/shared/langs";

export const fallbackLng = "en";
export const languages = supportedLangs;
export const defaultNS = "translation";

const supportedLangSet = new Set(languages);

export function resolveSupportedLang(lang: string | undefined): string {
  if (!lang) {
    return fallbackLng;
  }
  if (supportedLangSet.has(lang)) {
    return lang;
  }
  const normalized = lang.replace("-", "_");
  if (supportedLangSet.has(normalized)) {
    return normalized;
  }
  const base = normalized.split("_")[0];
  if (base && supportedLangSet.has(base)) {
    return base;
  }
  return fallbackLng;
}

/**
 * Returns every supported locale in i18next's fallback chain for `lang`
 * (e.g. `pt_BR` -> `["en", "pt", "pt_BR"]`). Preloading the full chain lets
 * `i18next.changeLanguage(resolved)` complete synchronously during SSR.
 */
export function resolveLocaleChain(lang: string | undefined): string[] {
  const resolved = resolveSupportedLang(lang);
  const chain = [fallbackLng];
  const base = resolved.split("_")[0];
  if (base && base !== fallbackLng && supportedLangSet.has(base)) {
    chain.push(base);
  }
  if (!chain.includes(resolved)) {
    chain.push(resolved);
  }
  return chain;
}

export function getOptions(lng: string = fallbackLng, ns: string = defaultNS) {
  return {
    supportedLngs: languages,
    fallbackLng,
    lng,
    fallbackNS: defaultNS,
    defaultNS,
    ns,
  };
}
