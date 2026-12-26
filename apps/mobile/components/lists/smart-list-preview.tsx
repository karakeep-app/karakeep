import { View } from "react-native";
import { Text } from "@/components/ui/Text";
import { useSharedTranslation } from "@/lib/i18n/hooks";
import { cn } from "@/lib/utils";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useDebounce } from "@karakeep/shared-react/hooks/use-debounce";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { parseSearchQuery } from "@karakeep/shared/searchQueryParser";

const DEBOUNCE_MS = 400;

/** The filters a smart list accepts, as opposed to one that's half typed. */
function isValidSmartQuery(query: string) {
  if (!query) return false;
  const { result, text } = parseSearchQuery(query);
  return result === "full" && text.length === 0;
}

/**
 * What a smart list would hold. Shows nothing until there's an answer, so
 * servers without this endpoint don't flash a loading state on every edit.
 */
export function SmartListPreview({ query }: { query: string }) {
  const api = useTRPC();
  const { t } = useSharedTranslation();
  const isValid = isValidSmartQuery(query);
  const debouncedQuery = useDebounce(isValid ? query : "", DEBOUNCE_MS);
  const { data, isFetching } = useQuery(
    api.lists.previewSmartQuery.queryOptions(
      { query: debouncedQuery },
      {
        enabled: debouncedQuery.length > 0,
        placeholderData: keepPreviousData,
        retry: false,
      },
    ),
  );

  if (!isValid || !data) return null;

  return (
    <View
      accessibilityLiveRegion="polite"
      className={cn(
        "mt-2 gap-1 rounded-xl bg-card px-4 py-3",
        (isFetching || query !== debouncedQuery) && "opacity-60",
      )}
      style={{ borderCurve: "continuous" }}
    >
      <Text>
        {data.count === 0
          ? t("lists.preview.no_matches")
          : t("lists.preview.count", { count: data.count })}
      </Text>
      {data.sample.map((bookmark) => (
        <Text
          key={bookmark.id}
          variant="footnote"
          color="tertiary"
          numberOfLines={1}
        >
          {bookmark.title ?? t("common.untitled")}
        </Text>
      ))}
    </View>
  );
}
