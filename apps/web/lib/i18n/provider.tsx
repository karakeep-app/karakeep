import { i18n, syncServerI18nResources } from "@/lib/i18n/client";
import { resolveSupportedLang } from "@/lib/i18n/settings";
import { I18nextProvider } from "react-i18next";

const CustomI18nextProvider = ({
  lang,
  children,
}: {
  lang: string;
  children: React.ReactNode;
}) => {
  const resolvedLang = resolveSupportedLang(lang);
  if (typeof window === "undefined") {
    syncServerI18nResources(resolvedLang);
  }
  if (i18n.language !== resolvedLang) {
    i18n.changeLanguage(resolvedLang);
  }

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
};

export default CustomI18nextProvider;
