import { useToast } from "@/components/ui/Toast";
import { useCommonStrings } from "@/lib/i18n/hooks";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { zUpdateUserSettingsSchema } from "@karakeep/shared/types/users";
import type { z } from "zod";
import { useTRPC } from "@karakeep/shared-react/trpc";

const SCOPE_ID = "user-settings";

/**
 * Saves server-side user settings and shows the change straight away, so
 * switches and checkmarks don't snap back while the request is in flight.
 * Saves run one at a time, in the order they were made, and the settings are
 * refetched once the last one settles, which also undoes any that failed.
 */
export function useUpdateUserSettingsOptimistic() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const strings = useCommonStrings();
  const queryKey = api.users.settings.queryKey();

  const { mutate } = useMutation(
    api.users.updateSettings.mutationOptions({
      scope: { id: SCOPE_ID },
      onError: () => {
        toast({ message: strings.somethingWentWrong, variant: "destructive" });
      },
      onSuccess: (_res, req) => {
        // List counts leave out archived bookmarks when they're hidden.
        if (req.archiveDisplayBehaviour !== undefined) {
          void queryClient.invalidateQueries(api.lists.stats.pathFilter());
        }
      },
      onSettled: () => {
        // A refetch while later saves are queued would undo their optimistic
        // values, so only the last one refetches. Other updateSettings
        // callers (e.g. the reader settings) run outside this queue.
        const pending = queryClient.isMutating({
          predicate: (mutation) => mutation.options.scope?.id === SCOPE_ID,
        });
        if (pending === 1) {
          void queryClient.invalidateQueries({ queryKey });
        }
      },
    }),
  );

  // The cache is updated here rather than in onMutate: a queued save only
  // runs onMutate once the one before it finishes, so a quick second tap
  // would otherwise build on stale values.
  return (update: z.infer<typeof zUpdateUserSettingsSchema>) => {
    void queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, (old) =>
      old ? { ...old, ...update } : old,
    );
    mutate(update);
  };
}
