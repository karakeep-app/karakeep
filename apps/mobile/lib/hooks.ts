import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { isArchiveOnlyQuery } from "@karakeep/shared/searchQueryParser";

import useAppSettings from "./settings";
import { buildApiHeaders } from "./utils";

interface AssetSource {
  uri: string;
  headers: Record<string, string>;
}

export function useAssetUrl(assetId: string): AssetSource {
  const { settings } = useAppSettings();
  return {
    uri: `${settings.address}/api/assets/${assetId}`,
    headers: buildApiHeaders(settings.apiKey, settings.customHeaders),
  };
}

export function useServerVersion() {
  const { settings } = useAppSettings();

  return useQuery({
    queryKey: ["serverVersion", settings.address],
    queryFn: async () => {
      const response = await fetch(`${settings.address}/api/version`, {
        headers: buildApiHeaders(settings.apiKey, settings.customHeaders),
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch server version: ${response.status}`);
      }

      const data = await response.json();
      return data.version as string;
    },
    enabled: !!settings.address,
    staleTime: 1000 * 60 * 5, // Cache for 5 minutes
  });
}

/**
 * Whether a list or tag shows its archived bookmarks. Follows the user's
 * setting (or shows them, if that's all the list can match) until toggled for
 * the screen. `archived` is the matching bookmarks query filter.
 */
export function useShowArchived(listQuery?: string | null) {
  const api = useTRPC();
  const { data: userSettings, isLoading } = useQuery(
    api.users.settings.queryOptions(),
  );
  const [override, setOverride] = useState<boolean>();
  const showArchived =
    override ??
    (userSettings?.archiveDisplayBehaviour === "show" ||
      isArchiveOnlyQuery(listQuery));
  return {
    archived: showArchived ? undefined : (false as const),
    isLoading,
    showArchived,
    toggleShowArchived: () => setOverride(!showArchived),
  };
}
