import { useCallback, useMemo } from "react";
import { useUserSettings } from "@/lib/userSettings";
import { parseAsBoolean, useQueryState } from "nuqs";

import { isArchiveOnlyQuery } from "@karakeep/shared/searchQueryParser";

export function useShowArchived(query?: string | null) {
  const userSettings = useUserSettings();
  const showByDefault = useMemo(
    () =>
      userSettings.archiveDisplayBehaviour === "show" ||
      isArchiveOnlyQuery(query),
    [userSettings.archiveDisplayBehaviour, query],
  );
  const [showArchived, setShowArchived] = useQueryState(
    "includeArchived",
    parseAsBoolean
      .withOptions({
        shallow: false,
      })
      .withDefault(showByDefault),
  );

  const onClickShowArchived = useCallback(() => {
    setShowArchived((prev) => !prev);
  }, [setShowArchived]);

  return {
    showArchived,
    onClickShowArchived,
  };
}
