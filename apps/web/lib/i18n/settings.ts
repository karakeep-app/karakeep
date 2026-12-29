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
