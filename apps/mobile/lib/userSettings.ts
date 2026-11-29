import { useToast } from "@/components/ui/Toast";
import { useCommonStrings } from "@/lib/i18n/hooks";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { zUpdateUserSettingsSchema } from "@karakeep/shared/types/users";
import type { z } from "zod";
import { useTRPC } from "@karakeep/shared-react/trpc";

/**
 * Saves server-side user settings and shows the change straight away, so
 * switches and checkmarks don't snap back while the request is in flight.
 * Saves run one at a time, in the order they were made.
 */
export function useUpdateUserSettingsOptimistic() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const strings = useCommonStrings();
  const queryKey = api.users.settings.queryKey();
  const mutationKey = api.users.updateSettings.mutationKey();

  const { mutate } = useMutation(
    api.users.updateSettings.mutationOptions({
      scope: { id: "user-settings" },
      onError: () => {
        toast({ message: strings.somethingWentWrong, variant: "destructive" });
      },
      onSettled: () => {
        // A refetch while later saves are queued would undo their optimistic
        // values, so only the last one refetches.
        if (queryClient.isMutating({ mutationKey }) === 1) {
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
    const previous = queryClient.getQueryData(queryKey);
    queryClient.setQueryData(queryKey, (old) =>
      old ? { ...old, ...update } : old,
    );
    mutate(update, {
      onError: () => {
        if (!previous) return;
        // Undo only the fields this save changed, keeping queued later saves.
        const reverted = Object.fromEntries(
          Object.keys(update).map((key) => [
            key,
            previous[key as keyof typeof previous],
          ]),
        );
        queryClient.setQueryData(queryKey, (old) =>
          old ? { ...old, ...reverted } : old,
        );
      },
    });
  };
}
