import { useState } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { Button, ButtonWithTooltip } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { X } from "lucide-react";

import { useEditBookmarkList } from "@karakeep/shared-react/hooks/lists";
import { ZBookmarkList } from "@karakeep/shared/types/lists";

import { BookmarkListSelector } from "./BookmarkListSelector";

/**
 * Lets a collaborator place a shared list under one of their own lists. It
 * only changes their own hierarchy, not the owner's.
 */
export function ChangeParentListModal({
  open,
  setOpen,
  list,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  list: ZBookmarkList;
}) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        {/* The content unmounts on close, so every open starts from the
            list's current parent. */}
        <ChangeParentListForm list={list} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ChangeParentListForm({
  list,
  onDone,
}: {
  list: ZBookmarkList;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [parentId, setParentId] = useState(list.parentId ?? "");

  const { mutate: editList, isPending } = useEditBookmarkList({
    onSuccess: () => {
      toast({ description: t("toasts.lists.updated") });
      onDone();
    },
    onError: (e) => {
      toast({
        variant: "destructive",
        description:
          e.data?.code === "BAD_REQUEST"
            ? e.message
            : t("common.something_went_wrong"),
      });
    },
  });

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    editList({ listId: list.id, parentId: parentId || null });
  };

  return (
    <form noValidate className="contents" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{t("lists.change_parent")}</DialogTitle>
        <DialogDescription>
          {t("lists.change_parent_description")}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="flex items-center gap-1">
          <BookmarkListSelector
            hideSubtreeOf={list.id}
            // Shared lists can only be nested under lists you own
            ownedOnly
            value={parentId}
            onChange={setParentId}
            placeholder={t("lists.no_parent")}
          />
          {parentId && (
            <ButtonWithTooltip
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 text-muted-foreground max-sm:size-11"
              tooltip={t("lists.clear_parent")}
              aria-label={t("lists.clear_parent")}
              onClick={() => setParentId("")}
            >
              <X className="size-4" />
            </ButtonWithTooltip>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            {t("actions.cancel")}
          </Button>
        </DialogClose>
        <ActionButton type="submit" loading={isPending}>
          {t("actions.save")}
        </ActionButton>
      </DialogFooter>
    </form>
  );
}
