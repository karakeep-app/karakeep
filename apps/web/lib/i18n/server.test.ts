import { describe, expect, it } from "vitest";

import { i18n, syncServerI18nResources } from "./client";
import { ensureServerLocaleLoaded } from "./server";
import { resolveLocaleChain, resolveSupportedLang } from "./settings";

describe("server i18n locale loading", () => {
  it("normalizes hyphenated and unsupported locales", () => {
    expect(resolveSupportedLang("pt_BR")).toBe("pt_BR");
    expect(resolveSupportedLang("pt-BR")).toBe("pt_BR");
    expect(resolveSupportedLang("nb-NO")).toBe("nb_NO");
    expect(resolveSupportedLang("en-US")).toBe("en_US");
    expect(resolveSupportedLang("fr-CA")).toBe("fr");
    expect(resolveSupportedLang("xx")).toBe("en");
    expect(resolveSupportedLang("")).toBe("en");
  });

  it("includes supported base locales in the preload chain", () => {
    expect(resolveLocaleChain("pt_BR")).toEqual(["en", "pt", "pt_BR"]);
    expect(resolveLocaleChain("pt-BR")).toEqual(["en", "pt", "pt_BR"]);
    expect(resolveLocaleChain("nb-NO")).toEqual(["en", "nb_NO"]);
    expect(resolveLocaleChain("de")).toEqual(["en", "de"]);
    expect(resolveLocaleChain("en")).toEqual(["en"]);
  });

  it("switches synchronously from de to pt_BR on the first SSR render", async () => {
    await ensureServerLocaleLoaded("de");
    syncServerI18nResources("de");
    void i18n.changeLanguage("de");
    expect(i18n.language).toBe("de");

    await ensureServerLocaleLoaded("pt_BR");
    syncServerI18nResources("pt_BR");
    // Do not await: React SSR renders synchronously right after calling changeLanguage.
    void i18n.changeLanguage("pt_BR");
    expect(i18n.language).toBe("pt_BR");
    expect(i18n.t("common.something_went_wrong")).not.toBe(
      i18n.getFixedT("de")("common.something_went_wrong"),
    );
  });

  it("switches synchronously for hyphenated nb-NO cookies", async () => {
    await ensureServerLocaleLoaded("nb-NO");
    const resolved = resolveSupportedLang("nb-NO");
    syncServerI18nResources(resolved);
    void i18n.changeLanguage(resolved);
    expect(i18n.language).toBe("nb_NO");
  });
});
