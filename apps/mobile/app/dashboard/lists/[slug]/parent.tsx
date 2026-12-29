import { router, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { ParentListPicker } from "@/components/lists/parent-list-picker";
import QueryPageState from "@/components/QueryPageState";
import { useToast } from "@/components/ui/Toast";
import {
  useCommonStrings,
  useSharedTranslation,
  useTranslation,
} from "@/lib/i18n/hooks";
import { useQuery } from "@tanstack/react-query";

import { useEditBookmarkList } from "@karakeep/shared-react/hooks/lists";
import { useTRPC } from "@karakeep/shared-react/trpc";

/**
 * Lets a collaborator nest a shared list under one of their own lists. Owners
 * change the parent from the edit screen.
 */
export default function ChangeParentListPage() {
  const { slug: listId } = useLocalSearchParams();
  if (typeof listId !== "string") {
    throw new Error("Unexpected param type");
  }
  const { t } = useTranslation();
  const { t: tShared } = useSharedTranslation();
  const strings = useCommonStrings();
  const { toast } = useToast();
  const api = useTRPC();
  const {
    data: list,
    error,
    refetch,
  } = useQuery(api.lists.get.queryOptions({ listId }));

  const {
    mutate: editList,
    isPending,
    variables,
  } = useEditBookmarkList({
    onSuccess: () =>
      toast({ message: tShared("toasts.lists.updated"), variant: "success" }),
    onError: (e) =>
      toast({
        message:
          e.data?.code === "FORBIDDEN"
            ? // Older servers only let the owner edit a list.
              t("profile.server_too_old")
            : e.data?.code === "BAD_REQUEST"
              ? e.message
              : strings.somethingWentWrong,
        variant: "destructive",
      }),
  });
  const disablePrevention = usePreventRemove(isPending);

  if (!list) {
    return <QueryPageState error={error} onRetry={() => refetch()} />;
  }

  return (
    <ParentListPicker
      selectedId={list.parentId}
      savingId={isPending ? variables.parentId : undefined}
      hideSubtreeOf={listId}
      description={tShared("lists.change_parent_description")}
      onSelect={(parentId) =>
        editList(
          { listId, parentId },
          {
            onSuccess: () => {
              disablePrevention();
              router.back();
            },
          },
        )
      }
    />
  );
}
