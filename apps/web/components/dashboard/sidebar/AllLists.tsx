"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import SidebarItem from "@/components/shared/sidebar/SidebarItem";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTriggerChevron,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/sonner";
import { BOOKMARK_DRAG_MIME } from "@/lib/bookmark-drag";
import { useTranslation } from "@/lib/i18n/client";
import { useUserSettings } from "@/lib/userSettings";
import { cn } from "@/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  MoreHorizontal,
  Plus,
} from "lucide-react";

import type { ZBookmarkList } from "@karakeep/shared/types/lists";
import {
  augmentBookmarkListsWithInitialData,
  useAddBookmarkToList,
  useBookmarkLists,
} from "@karakeep/shared-react/hooks/lists";
import { useTRPC } from "@karakeep/shared-react/trpc";
import type { ZSidebarListOrder } from "@karakeep/shared/types/users";
import { zSidebarListOrderSchema } from "@karakeep/shared/types/users";
import { ZBookmarkListTreeNode } from "@karakeep/shared/utils/listUtils";

import { CollapsibleBookmarkLists } from "../lists/CollapsibleBookmarkLists";
import type { RenderList } from "../lists/CollapsibleBookmarkLists";
import { EditListModal } from "../lists/EditListModal";
import { ListOptions } from "../lists/ListOptions";
import { moveList } from "../lists/listOrder";
import { InvitationNotificationBadge } from "./InvitationNotificationBadge";

function useDropTarget(listId: string, listName: string) {
  const { mutateAsync: addToList } = useAddBookmarkToList();
  const [dropHighlight, setDropHighlight] = useState(false);
  const dragCounterRef = useRef(0);
  const { t } = useTranslation();

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(BOOKMARK_DRAG_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const onDragEnter = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(BOOKMARK_DRAG_MIME)) {
      e.preventDefault();
      dragCounterRef.current++;
      setDropHighlight(true);
    }
  }, []);

  const onDragLeave = useCallback(() => {
    dragCounterRef.current--;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setDropHighlight(false);
    }
  }, []);

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      dragCounterRef.current = 0;
      setDropHighlight(false);
      const bookmarkId = e.dataTransfer.getData(BOOKMARK_DRAG_MIME);
      if (!bookmarkId) return;
      e.preventDefault();
      try {
        await addToList({ bookmarkId, listId });
        toast({
          description: t("lists.add_to_list_success", {
            list: listName,
            defaultValue: `Added to "${listName}"`,
          }),
        });
      } catch {
        toast({
          description: t("common.something_went_wrong", {
            defaultValue: "Something went wrong",
          }),
          variant: "destructive",
        });
      }
    },
    [addToList, listId, listName, t],
  );

  return { dropHighlight, onDragOver, onDragEnter, onDragLeave, onDrop };
}

function DroppableListSidebarItem({
  node,
  level,
  open,
  numBookmarks,
  reorderControls,
  selectedListId,
  setSelectedListId,
}: {
  node: ZBookmarkListTreeNode;
  level: number;
  open: boolean;
  numBookmarks?: number;
  reorderControls?: React.ReactNode;
  selectedListId: string | null;
  setSelectedListId: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const canDrop =
    node.item.type === "manual" &&
    (node.item.userRole === "owner" || node.item.userRole === "editor");
  const { dropHighlight, onDragOver, onDragEnter, onDragLeave, onDrop } =
    useDropTarget(node.item.id, node.item.name);

  return (
    <SidebarItem
      collapseButton={
        node.children.length > 0 ? (
          <CollapsibleTriggerChevron
            className="size-4"
            open={open}
            aria-label={t(open ? "actions.collapse" : "actions.expand")}
          />
        ) : (
          <span className="size-4" />
        )
      }
      logo={
        <span className="flex">
          <span className="text-lg"> {node.item.icon}</span>
        </span>
      }
      name={node.item.name}
      path={`/dashboard/lists/${node.item.id}`}
      className="group"
      right={
        reorderControls ?? (
          <ListOptions
            onOpenChange={(isOpen) => {
              if (isOpen) {
                setSelectedListId(node.item.id);
              } else {
                setSelectedListId(null);
              }
            }}
            list={node.item}
          >
            <Button
              size="none"
              variant="ghost"
              className="relative"
              aria-label={t("actions.more_options")}
            >
              <MoreHorizontal
                className={cn(
                  "absolute inset-0 m-auto size-4 opacity-0 transition-opacity duration-100 group-hover:opacity-100",
                  selectedListId == node.item.id ? "opacity-100" : "opacity-0",
                )}
              />
              <span
                className={cn(
                  "px-2.5 text-xs font-light text-muted-foreground opacity-100 transition-opacity duration-100 group-hover:opacity-0",
                  selectedListId == node.item.id || numBookmarks === undefined
                    ? "opacity-0"
                    : "opacity-100",
                )}
              >
                {numBookmarks}
              </span>
            </Button>
          </ListOptions>
        )
      }
      linkClassName="py-0.5 px-1"
      style={{ marginLeft: `${level * 1}rem` }}
      dropHighlight={canDrop && dropHighlight}
      onDragOver={canDrop ? onDragOver : undefined}
      onDragEnter={canDrop ? onDragEnter : undefined}
      onDragLeave={canDrop ? onDragLeave : undefined}
      onDrop={canDrop ? onDrop : undefined}
    />
  );
}

function ListMoveButtons({
  siblings,
  index,
  onMove,
  disabled,
}: {
  disabled: boolean;
  siblings: ZBookmarkListTreeNode[];
  index: number;
  onMove: (offset: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  if (siblings.length < 2) return null;

  const list = siblings[index].item.name;
  return (
    <div className="flex shrink-0 items-center">
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={disabled || index === 0}
        aria-label={t("lists.move_up", { list })}
        onClick={() => onMove(-1)}
      >
        <ArrowUp />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={disabled || index === siblings.length - 1}
        aria-label={t("lists.move_down", { list })}
        onClick={() => onMove(1)}
      >
        <ArrowDown />
      </Button>
    </div>
  );
}

const defaultOrder: ZSidebarListOrder = { mode: "asc", groups: {} };

export default function AllLists({
  initialData,
}: {
  initialData: { lists: ZBookmarkList[] };
}) {
  const { t } = useTranslation();
  const pathName = usePathname();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { sidebarListOrder } = useUserSettings();
  const [draft, setDraft] = useState<ZSidebarListOrder>();
  const save = useMutation(
    api.users.updateSettings.mutationOptions({
      onSuccess: (_, { sidebarListOrder: update }) => {
        if (!update) return;

        // Keep the confirmed edits visible even if the background refresh fails.
        const queryKey = api.users.settings.queryKey();
        void queryClient.cancelQueries({ queryKey });
        queryClient.setQueryData(queryKey, (settings) =>
          settings
            ? {
                ...settings,
                sidebarListOrder: {
                  mode: update.mode,
                  groups: {
                    ...settings.sidebarListOrder?.groups,
                    ...update.groups,
                  },
                },
              }
            : settings,
        );
        setDraft(undefined);
        void queryClient.invalidateQueries({ queryKey });
      },
      onError: () => {
        toast({
          description: t("settings.save_failed"),
          variant: "destructive",
        });
      },
    }),
  );

  // Only send groups changed in this edit. Untouched groups can still
  // refresh from the server while the user is moving lists.
  const pending = save.isPending ? save.variables.sidebarListOrder : undefined;
  const saved = sidebarListOrder ?? defaultOrder;
  const order = {
    mode: pending?.mode ?? draft?.mode ?? saved.mode,
    groups: { ...saved.groups, ...draft?.groups },
  };

  const isNodeOpen = useCallback(
    (node: ZBookmarkListTreeNode) => pathName.includes(node.item.id),
    [pathName],
  );

  const [selectedListId, setSelectedListId] = useState<string | null>(null);

  // Fetch live lists data
  const { data: listsData } = useBookmarkLists(undefined, {
    initialData: { lists: initialData.lists },
  });
  const lists = augmentBookmarkListsWithInitialData(
    listsData,
    initialData.lists,
  );

  // Check if any shared list is currently being viewed
  const isViewingSharedList = useMemo(() => {
    return lists.data.some(
      (list) =>
        list.userRole !== "owner" &&
        !list.parentId &&
        pathName.includes(list.id),
    );
  }, [lists.data, pathName]);

  // Check if there are any shared lists that aren't nested under the user's
  // own lists
  const hasSharedLists = useMemo(() => {
    return lists.data.some(
      (list) => list.userRole !== "owner" && !list.parentId,
    );
  }, [lists.data]);

  const [sharedListsOpen, setSharedListsOpen] = useState(isViewingSharedList);

  // Auto-open shared lists if viewing one
  useEffect(() => {
    if (isViewingSharedList && !sharedListsOpen) {
      setSharedListsOpen(true);
    }
  }, [isViewingSharedList, sharedListsOpen]);

  const renderList: RenderList = ({
    node,
    level,
    open,
    numBookmarks,
    siblings,
    index,
  }) => (
    <DroppableListSidebarItem
      node={node}
      level={level}
      open={open}
      numBookmarks={numBookmarks}
      selectedListId={selectedListId}
      setSelectedListId={setSelectedListId}
      reorderControls={
        draft ? (
          <ListMoveButtons
            disabled={save.isPending}
            siblings={siblings}
            index={index}
            onMove={(offset) =>
              setDraft(moveList(draft, siblings, index, offset))
            }
          />
        ) : undefined
      }
    />
  );

  return (
    <ul className="sidebar-scrollbar max-h-full scroll-pt-8 gap-y-2 overflow-auto text-sm">
      <li className="sticky top-0 z-10 flex items-center justify-between bg-background pb-2 text-muted-foreground">
        <p className="pl-2 text-xs uppercase tracking-wider">
          {t("common.lists")}
        </p>
        <div className="flex items-center gap-1 pr-1">
          {/* Older servers omit the field. A new account receives null. */}
          {sidebarListOrder !== undefined && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={save.isPending}
                  aria-label={t("lists.sort")}
                  title={t("lists.sort")}
                >
                  <ArrowUpDown strokeWidth={1.5} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={order.mode}>
                  {zSidebarListOrderSchema.shape.mode.options.map((mode) => (
                    <DropdownMenuRadioItem
                      key={mode}
                      value={mode}
                      onSelect={() => {
                        if (mode === "custom") {
                          setDraft(draft ?? { mode, groups: {} });
                        } else {
                          save.mutate({
                            sidebarListOrder: { mode, groups: {} },
                          });
                        }
                      }}
                    >
                      {t(`lists.order.${mode}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {draft ? (
            <Button
              size="none"
              variant="ghost"
              className="h-6 px-2 text-xs text-foreground"
              disabled={save.isPending}
              onClick={() => save.mutate({ sidebarListOrder: draft })}
            >
              {t("lists.done")}
            </Button>
          ) : (
            <EditListModal>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("lists.new_list")}
              >
                <Plus strokeWidth={1.5} />
              </Button>
            </EditListModal>
          )}
        </div>
      </li>
      <SidebarItem
        collapseButton={<span className="size-4" />}
        logo={<span className="text-lg">📋</span>}
        name={t("lists.all_lists")}
        path={`/dashboard/lists`}
        linkClassName="py-0.5 px-1"
        right={<InvitationNotificationBadge />}
      />
      <SidebarItem
        collapseButton={<span className="size-4" />}
        logo={<span className="text-lg">⭐️</span>}
        name={t("lists.favourites")}
        path={`/dashboard/favourites`}
        linkClassName="py-0.5 px-1"
      />

      {/* Owned Lists */}
      <CollapsibleBookmarkLists
        listsData={lists}
        filter={(node) => node.item.userRole === "owner"}
        isOpenFunc={isNodeOpen}
        persistOpenState
        order={order}
        render={renderList}
      />

      {/* Shared Lists */}
      {hasSharedLists && (
        <Collapsible open={sharedListsOpen} onOpenChange={setSharedListsOpen}>
          <SidebarItem
            collapseButton={
              <CollapsibleTriggerChevron
                className="size-4"
                open={sharedListsOpen}
                aria-label={t(
                  sharedListsOpen ? "actions.collapse" : "actions.expand",
                )}
              />
            }
            logo={<span className="text-lg">👥</span>}
            name={t("lists.shared_lists")}
            path="#"
            linkClassName="py-0.5 px-1"
          />
          <CollapsibleContent>
            <CollapsibleBookmarkLists
              listsData={lists}
              filter={(node) => node.item.userRole !== "owner"}
              isOpenFunc={isNodeOpen}
              indentOffset={1}
              persistOpenState
              order={order}
              render={renderList}
            />
          </CollapsibleContent>
        </Collapsible>
      )}
    </ul>
  );
}
