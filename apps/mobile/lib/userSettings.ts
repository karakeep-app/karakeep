import { useToast } from "@/components/ui/Toast";
import { useCommonStrings } from "@/lib/i18n/hooks";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type {
  ZUserSettings,
  zUpdateUserSettingsSchema,
} from "@karakeep/shared/types/users";
import type { z } from "zod";
import { useTRPC } from "@karakeep/shared-react/trpc";

// Saves share one app-wide queue, so its bookkeeping is module-wide too:
// the settings as the server last confirmed them, the fields the current run
// of queued saves touched, and whether any of those saves failed.
const queue: {
  confirmed?: ZUserSettings;
  touched: Set<keyof ZUserSettings>;
  hadFailure: boolean;
} = {
  touched: new Set(),
  hadFailure: false,
};
const SCOPE_ID = "user-settings";

/**
 * Saves server-side user settings and shows the change straight away, so
 * switches and checkmarks don't snap back while the request is in flight.
 * Saves run one at a time, in the order they were made. If any of them fails,
 * the settings fall back to what the server confirmed once the queue drains.
 */
export function useUpdateUserSettingsOptimistic() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const strings = useCommonStrings();
  const queryKey = api.users.settings.queryKey();
  // Only this queue's saves count: other updateSettings callers (e.g. the
  // reader settings) run outside it.
  const pendingInQueue = () =>
    queryClient.isMutating({
      predicate: (mutation) => mutation.options.scope?.id === SCOPE_ID,
    });

  // Mutation-level callbacks run for every save, even after a later save or
  // an unmount, unlike callbacks passed to mutate().
  const { mutate } = useMutation(
    api.users.updateSettings.mutationOptions({
      scope: { id: SCOPE_ID },
      onSuccess: (_res, update) => {
        if (queue.confirmed) {
          queue.confirmed = { ...queue.confirmed, ...update };
        }
      },
      onError: () => {
        queue.hadFailure = true;
        toast({ message: strings.somethingWentWrong, variant: "destructive" });
      },
      onSettled: () => {
        // Refetching or rolling back while later saves are queued would undo
        // their optimistic values, so only the last one does it.
        if (pendingInQueue() !== 1) return;
        const confirmed = queue.confirmed;
        if (queue.hadFailure && confirmed) {
          // Only this run's fields: others may have been saved meanwhile by
          // updateSettings callers outside the queue.
          const reverted = Object.fromEntries(
            [...queue.touched].map((key) => [key, confirmed[key]]),
          );
          queryClient.setQueryData(queryKey, (old) =>
            old ? { ...old, ...reverted } : old,
          );
        }
        queue.hadFailure = false;
        queue.touched.clear();
        queue.confirmed = undefined;
        void queryClient.invalidateQueries({ queryKey });
      },
    }),
  );

  // The cache is updated here rather than in onMutate: a queued save only
  // runs onMutate once the one before it finishes, so a quick second tap
  // would otherwise build on stale values.
  return (update: z.infer<typeof zUpdateUserSettingsSchema>) => {
    void queryClient.cancelQueries({ queryKey });
    if (pendingInQueue() === 0) {
      queue.confirmed = queryClient.getQueryData(queryKey);
      queue.hadFailure = false;
      queue.touched.clear();
    }
    for (const key of Object.keys(update)) {
      queue.touched.add(key as keyof ZUserSettings);
    }
    queryClient.setQueryData(queryKey, (old) =>
      old ? { ...old, ...update } : old,
    );
    mutate(update);
  };
}
