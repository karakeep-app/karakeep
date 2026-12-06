import { useTranslation } from "@/lib/i18n/client";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import type { ZBookmarkList } from "@karakeep/shared/types/lists";
import {
  useAddBookmarkToList,
  useRemoveBookmarkFromList,
} from "@karakeep/shared-react/hooks/lists";

interface Move {
  bookmarkId: string;
  from: ZBookmarkList;
  to: ZBookmarkList;
  // Then it stays there when the move is undone
  wasInTarget: boolean;
}

const displayName = (list: ZBookmarkList) => `${list.icon} ${list.name}`;

/**
 * Moves a bookmark from one list to another and offers to undo it from the
 * toast. Like archiving, the move takes the card off the list it's shown in,
 * so the handlers live on the mutations rather than on the mutate() calls.
 */
export function useMoveBookmarkWithUndo() {
  const { t } = useTranslation();
  const { mutateAsync: add } = useAddBookmarkToList();
  const { mutateAsync: remove } = useRemoveBookmarkFromList();

  const onError = () => {
    toast.error(t("common.something_went_wrong"));
  };

  const { mutate: undo } = useMutation({
    mutationFn: async ({ bookmarkId, from, to, wasInTarget }: Move) => {
      await add({ bookmarkId, listId: from.id });
      if (!wasInTarget) {
        await remove({ bookmarkId, listId: to.id });
      }
    },
    onSuccess: (_res, { from }) => {
      toast.success(
        t("toasts.bookmarks.moved_back", { list: displayName(from) }),
      );
    },
    onError,
  });

  const { mutate: move } = useMutation({
    mutationFn: async ({ bookmarkId, from, to }: Move) => {
      // Adding first means a failure halfway leaves the bookmark in both lists
      // rather than in neither. It adds even when wasInTarget, which may be
      // stale, as adding it to a list it's already in does nothing.
      await add({ bookmarkId, listId: to.id });
      await remove({ bookmarkId, listId: from.id });
    },
    onSuccess: (_res, req) => {
      toast.success(
        t("toasts.bookmarks.moved_to_list", { list: displayName(req.to) }),
        { action: { label: t("actions.undo"), onClick: () => undo(req) } },
      );
    },
    onError,
  });

  return { move };
}
