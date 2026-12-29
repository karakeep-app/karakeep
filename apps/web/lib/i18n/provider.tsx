import { i18n, syncServerI18nResources } from "@/lib/i18n/client";
import { I18nextProvider } from "react-i18next";

const CustomI18nextProvider = ({
  lang,
  children,
}: {
  lang: string;
  children: React.ReactNode;
}) => {
  if (typeof window === "undefined") {
    syncServerI18nResources(lang);
  }
  if (i18n.language !== lang) {
    i18n.changeLanguage(lang);
  }

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
};

export default CustomI18nextProvider;
