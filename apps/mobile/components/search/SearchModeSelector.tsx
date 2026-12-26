import { SearchOptionMenu } from "@/components/search/SearchOptionMenu";
import { useClientConfig } from "@/lib/client-config";
import { useTranslation } from "@/lib/i18n/hooks";
import { Blend, BrainCircuit, TextSearch } from "lucide-react-native";

import type { ZBookmarkSearchMode } from "@karakeep/shared/types/bookmarks";

const SEARCH_MODES = [
  {
    value: "fts",
    labelKey: "search.mode_keyword",
    descriptionKey: "search.mode_keyword_description",
    image: "text.magnifyingglass",
    Icon: TextSearch,
  },
  {
    value: "hybrid",
    labelKey: "search.mode_hybrid",
    descriptionKey: "search.mode_hybrid_description",
    image: "arrow.up.arrow.down",
    Icon: Blend,
  },
  {
    value: "semantic",
    labelKey: "search.mode_semantic",
    descriptionKey: "search.mode_semantic_description",
    image: "brain",
    Icon: BrainCircuit,
  },
] as const;

export type SearchModePlaceholderKey =
  | "search.search_bookmarks"
  | "search.placeholder_hybrid"
  | "search.placeholder_semantic";

export const SEARCH_MODE_PLACEHOLDER_KEYS: Record<
  ZBookmarkSearchMode,
  SearchModePlaceholderKey
> = {
  fts: "search.search_bookmarks",
  hybrid: "search.placeholder_hybrid",
  semantic: "search.placeholder_semantic",
};

export function SearchModeSelector({
  value,
  onValueChange,
}: {
  value: ZBookmarkSearchMode;
  onValueChange: (value: ZBookmarkSearchMode) => void;
}) {
  const { semanticSearchEnabled } = useClientConfig().search;
  const { t } = useTranslation();

  if (!semanticSearchEnabled) {
    return null;
  }

  const options = SEARCH_MODES.map((mode) => ({
    value: mode.value,
    label: t(mode.labelKey),
    description: t(mode.descriptionKey),
    image: mode.image,
    Icon: mode.Icon,
  }));
  const active = options.find((mode) => mode.value === value) ?? options[0];

  return (
    <SearchOptionMenu
      title={t("search.mode_title")}
      options={options}
      value={value}
      onValueChange={onValueChange}
      accessibilityLabel={t("search.mode_active_label", {
        mode: active.label,
      })}
      accessibilityHint={t("search.mode_hint")}
    />
  );
}
