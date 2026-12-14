import { useRef, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import LoadingSpinner from "@/components/ui/spinner";
import { useClientConfig } from "@/lib/clientConfig";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Plus } from "lucide-react";

import type { ZBookmarkList } from "@karakeep/shared/types/lists";
import {
  useAddBookmarkToList,
  useBookmarkLists,
  useRemoveBookmarkFromList,
} from "@karakeep/shared-react/hooks/lists";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { listNameFromPath } from "@karakeep/shared/utils/listUtils";

import { EditListModal } from "../lists/EditListModal";
import { useMoveBookmarkWithUndo } from "./useMoveBookmarkWithUndo";

/** Matches on list names only, as an item's value is its id. */
function filterByName(_value: string, search: string, keywords?: string[]) {
  const name = keywords?.join(" ").toLowerCase() ?? "";
  return name.includes(search.trim().toLowerCase()) ? 1 : 0;
}

/**
 * The same search and check list as the preview's lists field. Given a list to
 * move the bookmark out of, it picks a single list to move it to instead.
 */
export default function ManageListsModal({
  bookmarkId,
  open,
  setOpen,
  moveFrom,
  createListOpen,
  setCreateListOpen,
  createListName,
  setCreateListName,
}: {
  bookmarkId: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  moveFrom?: ZBookmarkList;
  createListOpen: boolean;
  setCreateListOpen: (open: boolean) => void;
  createListName: string;
  setCreateListName: (name: string) => void;
}) {
  const api = useTRPC();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const demoMode = !!useClientConfig().demoMode;
  const isTouch = useMediaQuery("(pointer: coarse)");
  const [search, setSearch] = useState("");

  const { data: allLists, isPending: isAllListsPending } = useBookmarkLists(
    undefined,
    { enabled: open },
  );

  const membershipKey = api.lists.getListsOfBookmark.queryKey({ bookmarkId });
  const { data: membership, isPending: isMembershipPending } = useQuery(
    api.lists.getListsOfBookmark.queryOptions(
      { bookmarkId },
      { enabled: open },
    ),
  );

  const onError = (e: { data?: { code?: string } | null; message: string }) => {
    // Takes back the optimistic change.
    queryClient.invalidateQueries({ queryKey: membershipKey });
    if (e.data?.code === "BAD_REQUEST") {
      toast({ variant: "destructive", description: e.message });
    } else {
      toast({
        variant: "destructive",
        title: t("common.something_went_wrong"),
      });
    }
  };
  // A list's next toggle waits for its last one, or a quick check then uncheck
  // could reach the server out of order and leave the bookmark in the list.
  const pendingListIds = useRef(new Set<string>());
  const onSettled = (_res: unknown, _err: unknown, req: { listId: string }) => {
    pendingListIds.current.delete(req.listId);
  };
  const { mutate: addToList } = useAddBookmarkToList({ onError, onSettled });
  const { mutate: removeFromList } = useRemoveBookmarkFromList({
    onError,
    onSettled,
  });

  const { move } = useMoveBookmarkWithUndo();

  const memberIds = new Set(membership?.lists.map((list) => list.id));

  // Only manual lists take bookmarks by hand, and viewers can't change them.
  const editablePaths = allLists?.allPaths.filter((path) => {
    const list = path[path.length - 1];
    return (
      list.type === "manual" &&
      list.userRole !== "viewer" &&
      list.id !== moveFrom?.id
    );
  });

  const select = (list: ZBookmarkList) => {
    if (!moveFrom) {
      toggle(list);
      return;
    }
    setOpen(false);
    move({
      bookmarkId,
      from: moveFrom,
      to: list,
      wasInTarget: memberIds.has(list.id),
    });
  };

  const toggle = (list: ZBookmarkList) => {
    if (pendingListIds.current.has(list.id)) {
      return;
    }
    pendingListIds.current.add(list.id);
    const isMember = memberIds.has(list.id);
    queryClient.setQueryData(membershipKey, (old) =>
      old
        ? {
            ...old,
            lists: isMember
              ? old.lists.filter((l) => l.id !== list.id)
              : [...old.lists, list],
          }
        : old,
    );
    const mutate = isMember ? removeFromList : addToList;
    mutate({ bookmarkId, listId: list.id });
  };

  const trimmedSearch = search.trim();
  const createListLabel = trimmedSearch
    ? t("lists.create_named", { name: trimmedSearch })
    : t("lists.create_new");

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) {
            setSearch("");
          }
        }}
      >
        <DialogContent
          className="gap-0 overflow-hidden p-0 sm:max-w-sm"
          // The search takes the focus once it's there, rather than the close button
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader className="p-4 pr-12">
            <DialogTitle>
              {moveFrom ? t("actions.move_to_list") : t("actions.manage_lists")}
            </DialogTitle>
            {moveFrom && (
              <DialogDescription>
                {t("lists.move_from", {
                  list: `${moveFrom.icon} ${moveFrom.name}`,
                })}
              </DialogDescription>
            )}
          </DialogHeader>
          {isAllListsPending || isMembershipPending ? (
            <LoadingSpinner className="my-4" />
          ) : (
            <Command filter={filterByName} className="bg-transparent">
              <div className="border-t">
                <CommandInput
                  placeholder={t("preview.lists_search")}
                  value={search}
                  onValueChange={setSearch}
                  // On touch screens the keyboard would cover the list to pick from
                  autoFocus={!isTouch}
                />
              </div>
              <CommandList className="max-h-72">
                <CommandEmpty>{t("preview.lists_none_found")}</CommandEmpty>
                <CommandGroup>
                  {editablePaths?.map((path) => {
                    const list = path[path.length - 1];
                    const name = listNameFromPath(path);
                    const isMember = memberIds.has(list.id);
                    return (
                      <CommandItem
                        key={list.id}
                        value={list.id}
                        keywords={[name]}
                        aria-checked={moveFrom ? undefined : isMember}
                        disabled={demoMode}
                        className="group cursor-pointer max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
                        onSelect={() => select(list)}
                      >
                        {!moveFrom && (
                          <span
                            aria-hidden
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input",
                              isMember && "border-primary bg-primary",
                            )}
                          >
                            {isMember && (
                              <Check className="!size-3 text-primary-foreground" />
                            )}
                          </span>
                        )}
                        <span className="min-w-0 truncate">{name}</span>
                        {moveFrom &&
                          (isMember ? (
                            <span className="ml-auto shrink-0 rounded-full border px-1.5 text-xs text-muted-foreground">
                              {t("lists.already_in")}
                            </span>
                          ) : (
                            <ArrowRight className="ml-auto opacity-0 group-data-[selected=true]:opacity-100" />
                          ))}
                      </CommandItem>
                    );
                  })}
                  {!moveFrom && (
                    // The value must track the search, otherwise cmdk keeps stale keywords and filters this row out.
                    <CommandItem
                      value={createListLabel}
                      keywords={[createListLabel, trimmedSearch]}
                      disabled={demoMode}
                      className="cursor-pointer max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
                      onSelect={() => {
                        setCreateListName(trimmedSearch);
                        setOpen(false);
                        setCreateListOpen(true);
                      }}
                    >
                      <Plus className="size-4 shrink-0" />
                      <span className="min-w-0 truncate">
                        {createListLabel}
                      </span>
                    </CommandItem>
                  )}
                </CommandGroup>
              </CommandList>
            </Command>
          )}
        </DialogContent>
      </Dialog>
      <EditListModal
        open={createListOpen}
        setOpen={setCreateListOpen}
        prefill={{ name: createListName || undefined, type: "manual" }}
        manualOnly
        onCreated={(list) => {
          setSearch("");
          setCreateListName("");
          // Smart lists don't take bookmarks by hand, so only add the manual ones.
          if (list.type === "manual") {
            addToList({ bookmarkId, listId: list.id });
          }
        }}
      />
    </>
  );
}

export function useManageListsModal(
  bookmarkId: string,
  moveFrom?: ZBookmarkList,
) {
  const [open, setOpen] = useState(false);
  // Kept here rather than in the modal so it stays mounted while the create
  // dialog takes over, and the list editor inside it can open.
  const [createListOpen, setCreateListOpen] = useState(false);
  const [createListName, setCreateListName] = useState("");

  return {
    open,
    setOpen,
    content: (open || createListOpen) && (
      <ManageListsModal
        bookmarkId={bookmarkId}
        open={open}
        setOpen={setOpen}
        moveFrom={moveFrom}
        createListOpen={createListOpen}
        setCreateListOpen={setCreateListOpen}
        createListName={createListName}
        setCreateListName={setCreateListName}
      />
    ),
  };
}
