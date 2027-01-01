import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { ZSidebarListOrder } from "@karakeep/shared/types/users";
import type { ZBookmarkListTreeNode } from "@karakeep/shared/utils/listUtils";
import { mergeListOrder, moveList } from "@karakeep/shared/utils/listOrder";

import { useTRPC } from "../trpc";

const defaultOrder: ZSidebarListOrder = { mode: "asc", groups: {} };

export function useSidebarListOrder(
  saved: ZSidebarListOrder | null | undefined,
  onError: () => void,
) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const queryKey = api.users.settings.queryKey();
  const settingsQuery = () => queryClient.getQueryCache().find({ queryKey });
  const [draft, setDraft] = useState<ZSidebarListOrder>();
  const save = useMutation(
    api.users.updateSettings.mutationOptions({
      onMutate: settingsQuery,
      onSuccess: (_, { sidebarListOrder: update }, originalQuery) => {
        // Signing out clears the cache, but a previous save can still finish.
        if (!update || !originalQuery || originalQuery !== settingsQuery())
          return;

        // Keep the confirmed edits visible even if the background refresh fails.
        const interruptedRefresh = originalQuery.state.fetchStatus !== "idle";
        void queryClient.cancelQueries({ queryKey });
        queryClient.setQueryData(queryKey, (settings) =>
          settings
            ? {
                ...settings,
                sidebarListOrder: mergeListOrder(
                  settings.sidebarListOrder,
                  update,
                ),
              }
            : settings,
        );
        setDraft(undefined);
        // Pending saves normally refresh settings when they settle. A reader
        // save may already be awaiting the refresh we just cancelled.
        const mutationKey = api.users.updateSettings.mutationKey();
        if (
          interruptedRefresh ||
          queryClient.isMutating({ mutationKey }) === 1
        ) {
          void queryClient.invalidateQueries({ queryKey });
        }
      },
      onError,
    }),
  );

  // Older servers omit the field. New accounts receive null.
  const supported = saved !== undefined;
  const pending = save.isPending ? save.variables.sidebarListOrder : undefined;
  if (!supported && draft) {
    setDraft(undefined);
  }

  return {
    supported,
    order: mergeListOrder(saved, pending ?? draft) ?? defaultOrder,
    editing: supported && !!draft,
    saving: save.isPending,
    select(mode: ZSidebarListOrder["mode"]) {
      if (!supported || save.isPending) return;
      if (mode === "custom") {
        setDraft(draft ?? { mode, groups: {} });
      } else {
        save.mutate({ sidebarListOrder: { mode, groups: {} } });
      }
    },
    move(siblings: ZBookmarkListTreeNode[], index: number, offset: -1 | 1) {
      if (draft && !save.isPending) {
        setDraft(moveList(draft, siblings, index, offset));
      }
    },
    cancel() {
      setDraft(undefined);
    },
    done() {
      // Only send groups changed in this edit. Other groups may have
      // changed on another device since we started editing.
      if (supported && draft && !save.isPending) {
        save.mutate({ sidebarListOrder: draft });
      }
    },
  };
}
