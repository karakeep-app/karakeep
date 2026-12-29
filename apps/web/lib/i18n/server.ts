import { getUserLocalSettings } from "@/lib/userLocalSettings/userLocalSettings";
import {
  createInstance,
  FlatNamespace,
  i18n as I18nInstance,
  KeyPrefix,
} from "i18next";
import resourcesToBackend from "i18next-resources-to-backend";
import { FallbackNs } from "react-i18next";
import { initReactI18next } from "react-i18next/initReactI18next";

import {
  defaultNS,
  fallbackLng,
  getOptions,
  resolveLocaleChain,
  resolveSupportedLang,
} from "./settings";

const SERVER_I18N_CACHE_KEY = "__karakeep_server_i18n_resources__";
const SERVER_I18N_INSTANCE_KEY = "__karakeep_server_i18n_instance__";

type ServerI18nResourceCache = Map<string, Record<string, unknown>>;

const globalI18n = globalThis as typeof globalThis & {
  [SERVER_I18N_CACHE_KEY]?: ServerI18nResourceCache;
  [SERVER_I18N_INSTANCE_KEY]?: Promise<I18nInstance>;
};

const resourceCache: ServerI18nResourceCache = (globalI18n[
  SERVER_I18N_CACHE_KEY
] ??= new Map());

async function loadLocaleResource(
  language: string,
  namespace: string,
): Promise<Record<string, unknown>> {
  const safeLang = resolveSupportedLang(language);
  const key = `${safeLang}:${namespace}`;
  const cached = resourceCache.get(key);
  if (cached) {
    return cached;
  }
  const mod = (await import(`./locales/${safeLang}/${namespace}.json`)) as {
    default: Record<string, unknown>;
  };
  const data = mod.default ?? (mod as unknown as Record<string, unknown>);
  resourceCache.set(key, data);
  return data;
}

function getSharedServerI18n(): Promise<I18nInstance> {
  if (!globalI18n[SERVER_I18N_INSTANCE_KEY]) {
    globalI18n[SERVER_I18N_INSTANCE_KEY] = (async () => {
      const instance = createInstance();
      await instance
        .use(initReactI18next)
        .use(
          resourcesToBackend((language: string, namespace: string) =>
            loadLocaleResource(language, namespace),
          ),
        )
        .init(getOptions(fallbackLng, defaultNS));
      return instance;
    })().catch((err) => {
      globalI18n[SERVER_I18N_INSTANCE_KEY] = undefined;
      throw err;
    });
  }
  return globalI18n[SERVER_I18N_INSTANCE_KEY];
}

export async function ensureServerLocaleLoaded(lang: string): Promise<void> {
  const langs = resolveLocaleChain(lang);
  await Promise.all(langs.map((l) => loadLocaleResource(l, defaultNS)));
}

export async function getServerTranslation<
  Ns extends FlatNamespace,
  KPrefix extends KeyPrefix<FallbackNs<Ns>> = undefined,
>(ns?: Ns, options: { keyPrefix?: KPrefix } = {}) {
  const lng = resolveSupportedLang((await getUserLocalSettings()).lang);
  const i18nextInstance = await getSharedServerI18n();
  const namespaces = Array.isArray(ns)
    ? (ns as string[])
    : ns
      ? [ns as string]
      : [defaultNS];
  const langsToLoad = resolveLocaleChain(lng);
  await Promise.all([
    i18nextInstance.loadLanguages(langsToLoad),
    i18nextInstance.loadNamespaces(namespaces),
  ]);
  return {
    t: i18nextInstance.getFixedT(lng, ns as FlatNamespace, options.keyPrefix),
    i18n: i18nextInstance,
  };
}
