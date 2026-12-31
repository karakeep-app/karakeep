import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSet } from "@uidotdev/usehooks";
import { Check, Plus } from "lucide-react";

import {
  useAddBookmarkToList,
  useBookmarkLists,
  useCreateBookmarkList,
  useRemoveBookmarkFromList,
} from "@karakeep/shared-react/hooks/lists";
import { MAX_LIST_NAME_LENGTH } from "@karakeep/shared/types/lists";

import { cn } from "../utils/css";
import { useTRPC } from "../utils/trpc";
import { byListPathName, ListPathLabel } from "./BookmarkLists";
import { Button } from "./ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./ui/command";
import { DynamicPopoverContent } from "./ui/dynamic-popover";
import { Popover, PopoverTrigger } from "./ui/popover";

const CREATE_LIST_VALUE = "create-list";

// Matches on the name only, as cmdk's default also matches the list ids. The
// create row always matches, but ranks last so Enter prefers an existing list.
function filterLists(value: string, search: string, keywords?: string[]) {
  if (value === CREATE_LIST_VALUE) {
    return 0.5;
  }
  const text = keywords?.join(" ").toLowerCase() ?? "";
  return text.includes(search.trim().toLowerCase()) ? 1 : 0;
}

export function ListsSelector({ bookmarkId }: { bookmarkId: string }) {
  const api = useTRPC();
  const currentlyUpdating = useSet<string>();
  const [open, setOpen] = React.useState(false);
  const [input, setInput] = React.useState("");

  const {
    mutate: addToList,
    error: addError,
    reset: resetAdd,
  } = useAddBookmarkToList({
    // Passed here rather than to `mutate`, whose callbacks are dropped when the
    // mutation is reset or called again.
    onSettled: (_resp, _err, req) => currentlyUpdating.delete(req.listId),
  });
  const { mutate: removeFromList } = useRemoveBookmarkFromList();
  const {
    mutate: createList,
    error: createError,
    reset: resetCreate,
  } = useCreateBookmarkList({
    onSuccess: (list, req) => {
      // Keep anything typed since the request was sent.
      setInput((current) => (current.trim() === req.name ? "" : current));
      addToList({ bookmarkId, listId: list.id });
    },
    onSettled: () => currentlyUpdating.delete(CREATE_LIST_VALUE),
  });
  const error = createError ?? addError;
  const { data: existingLists } = useQuery(
    api.lists.getListsOfBookmark.queryOptions({
      bookmarkId,
    }),
  );

  const { data: allLists } = useBookmarkLists();

  const existingListIds = new Set(existingLists?.lists.map((list) => list.id));

  const editablePaths = allLists?.allPaths
    .filter((path) => path[path.length - 1].userRole !== "viewer")
    // Smart lists are query-based; bookmarks can't be added by hand.
    .filter((path) => path[path.length - 1].type !== "smart")
    .sort(byListPathName);

  const newListName = input.trim();
  const canCreate =
    !!newListName &&
    !!editablePaths &&
    !editablePaths.some(
      (path) =>
        path[path.length - 1].name.trim().toLowerCase() ===
        newListName.toLowerCase(),
    );

  const createNewList = () => {
    // `disabled` only applies on the next render, so a quick second Enter could
    // otherwise create the list twice.
    if (currentlyUpdating.has(CREATE_LIST_VALUE)) {
      return;
    }
    currentlyUpdating.add(CREATE_LIST_VALUE);
    createList({ name: newListName, icon: "📁" });
  };

  const toggleList = (listId: string) => {
    currentlyUpdating.add(listId);
    if (existingListIds.has(listId)) {
      removeFromList(
        { bookmarkId, listId },
        {
          onSettled: (_resp, _err, req) => currentlyUpdating.delete(req.listId),
        },
      );
    } else {
      addToList({ bookmarkId, listId });
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setInput("");
          resetCreate();
          resetAdd();
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          role="combobox"
          aria-expanded={open}
          className="h-11 w-full justify-start gap-2 rounded-none px-3 font-normal text-muted-foreground hover:text-foreground"
        >
          <Plus className="size-4" />
          Add to list
        </Button>
      </PopoverTrigger>
      <DynamicPopoverContent
        align="start"
        collisionPadding={16}
        className="w-[--radix-popover-trigger-width] p-0"
      >
        <Command filter={filterLists}>
          <CommandInput
            value={input}
            onValueChange={setInput}
            maxLength={MAX_LIST_NAME_LENGTH}
            placeholder="Search or create a list…"
          />
          {error && (
            <p role="alert" className="px-3 pt-2 text-xs text-destructive">
              {error.message || "Something went wrong"}
            </p>
          )}
          <CommandList>
            <CommandEmpty>Type a name to create a list.</CommandEmpty>
            <CommandGroup>
              {editablePaths?.map((path) => {
                const lastItem = path[path.length - 1];

                return (
                  <CommandItem
                    key={lastItem.id}
                    value={lastItem.id}
                    keywords={[lastItem.name, lastItem.icon]}
                    onSelect={toggleList}
                    disabled={currentlyUpdating.has(lastItem.id)}
                  >
                    <Check
                      className={cn(
                        "mr-2 size-4 shrink-0",
                        existingListIds.has(lastItem.id)
                          ? "opacity-100"
                          : "opacity-0",
                      )}
                    />
                    <ListPathLabel path={path} />
                  </CommandItem>
                );
              })}
              {canCreate && (
                <CommandItem
                  value={CREATE_LIST_VALUE}
                  onSelect={createNewList}
                  disabled={currentlyUpdating.has(CREATE_LIST_VALUE)}
                >
                  <Plus className="mr-2 size-4 shrink-0" />
                  <span className="truncate">
                    Create &quot;{newListName}&quot;
                  </span>
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </DynamicPopoverContent>
    </Popover>
  );
}
