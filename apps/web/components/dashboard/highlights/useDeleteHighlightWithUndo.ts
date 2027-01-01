import { useTranslation } from "@/lib/i18n/client";
import { toast } from "sonner";

import {
  useCreateHighlight,
  useDeleteHighlight,
} from "@karakeep/shared-react/hooks/highlights";

/**
 * Deletes a highlight straight away and offers Undo in the toast. Undo recreates
 * it from the deleted row, so the restored highlight gets a new id and createdAt.
 *
 * The callbacks are registered on the hook rather than on mutate(): the card that
 * triggered the delete unmounts as soon as the list refetches, and react-query
 * drops per-call callbacks once their observer is gone.
 */
export function useDeleteHighlightWithUndo() {
  const { t } = useTranslation();
  const onError = () => {
    toast.error(t("common.something_went_wrong"));
  };

  const { mutate: restoreHighlight } = useCreateHighlight({
    onSuccess: () => {
      toast.success(t("toasts.highlights.restored"));
    },
    onError,
  });

  return useDeleteHighlight({
    onSuccess: (deleted) => {
      toast.success(t("toasts.highlights.deleted"), {
        // A modal dialog turns off pointer events on the body, which the toast
        // would inherit, leaving Undo unclickable inside the preview modal.
        style: { pointerEvents: "auto" },
        action: {
          label: t("actions.undo"),
          onClick: () =>
            restoreHighlight({
              bookmarkId: deleted.bookmarkId,
              startOffset: deleted.startOffset,
              endOffset: deleted.endOffset,
              color: deleted.color,
              text: deleted.text,
              prefix: deleted.prefix,
              suffix: deleted.suffix,
              note: deleted.note,
            }),
        },
      });
    },
    onError,
  });
}
