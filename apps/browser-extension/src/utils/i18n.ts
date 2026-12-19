import enMessages from "./en.json";
import zhMessages from "./zh.json";
import zhtwMessages from "./zhtw.json";

const MESSAGES: Record<string, Record<string, string>> = {
  en: enMessages,
  zh: zhMessages,
  zhtw: zhtwMessages,
};

// Pick the catalog for the browser's languages: exact match first, then the
// primary subtag (zh-CN, zh-Hant, ... ), falling back to English.
function pickCatalog(): Record<string, string> {
  const langs = navigator.languages?.length
    ? navigator.languages
    : [navigator.language || "en"];
  for (const lang of langs) {
    const lower = lang.toLowerCase();
    if (MESSAGES[lower]) {
      return MESSAGES[lower];
    }
    if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-mo") {
      return MESSAGES["zhtw"];
    }
    if (lower.startsWith("zh")) {
      return MESSAGES["zh"];
    }
  }
  return MESSAGES["en"];
}

/** Translate a message key; falls back to the English catalog. */
export function t(key: string, substitutions?: string | string[]): string {
  const catalog = pickCatalog();
  const raw = catalog[key] ?? MESSAGES["en"][key] ?? key;
  if (substitutions === undefined) {
    return raw;
  }
  const subs = Array.isArray(substitutions) ? substitutions : [substitutions];
  return subs.reduce((acc, sub, i) => acc.replaceAll(`$${i + 1}`, sub), raw);
}

export default t;
