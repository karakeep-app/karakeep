import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSet } from "@uidotdev/usehooks";
import { defaultFilter } from "cmdk";
import { Check, Plus } from "lucide-react";

import {
  useAutoRefreshingBookmarkQuery,
  useUpdateBookmarkTags,
} from "@karakeep/shared-react/hooks/bookmarks";

import { cn } from "../utils/css";
import { useTRPC } from "../utils/trpc";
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

const CREATE_TAG_VALUE = "create-tag";

// cmdk's asChild list expects a component rather than an intrinsic element.
function TagListbox(props: React.ComponentProps<"div">) {
  return <div {...props} />;
}

export function TagsSelector({ bookmarkId }: { bookmarkId: string }) {
  const api = useTRPC();
  const { data: allTags, isPending } = useQuery(api.tags.list.queryOptions({}));
  const { data: bookmark } = useAutoRefreshingBookmarkQuery({ bookmarkId });

  const existingTagIds = new Set(bookmark?.tags.map((t) => t.id) ?? []);

  const [input, setInput] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const optionIdPrefix = React.useId();
  const [selection, setSelection] = React.useState<{
    input: string;
    defaultValue: string;
    value: string;
  }>();
  const currentlyUpdating = useSet<string>();
  const query = input.trim();
  const matchingTags = (allTags?.tags ?? [])
    .map((tag) => ({ tag, score: query ? defaultFilter(tag.name, query) : 1 }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.tag.name.localeCompare(b.tag.name));
  const canCreate = Boolean(query && allTags);
  const defaultValue =
    matchingTags.find(({ tag }) => !currentlyUpdating.has(tag.id))?.tag.id ??
    (canCreate ? CREATE_TAG_VALUE : "");
  // A fresh query or a new best match takes precedence over a stale selection.
  const selectedValue =
    selection?.input === input &&
    selection.defaultValue === defaultValue &&
    (selection.value === CREATE_TAG_VALUE
      ? canCreate
      : matchingTags.some(
          ({ tag }) =>
            tag.id === selection.value && !currentlyUpdating.has(tag.id),
        ))
      ? selection.value
      : defaultValue;
  // cmdk does not sync aria-activedescendant when its controlled value changes.
  const activeOptionId = selectedValue
    ? `${optionIdPrefix}-${selectedValue}`
    : undefined;

  const { mutate } = useUpdateBookmarkTags({
    onMutate: (req) => {
      req.attach.forEach((t) => currentlyUpdating.add(t.tagId ?? ""));
      req.detach.forEach((t) => currentlyUpdating.add(t.tagId ?? ""));
    },
    onSettled: (_resp, _err, req) => {
      if (!req) {
        return;
      }
      req.attach.forEach((t) => currentlyUpdating.delete(t.tagId ?? ""));
      req.detach.forEach((t) => currentlyUpdating.delete(t.tagId ?? ""));
    },
  });

  const toggleTag = (tagId: string) => {
    mutate({
      bookmarkId,
      attach: existingTagIds.has(tagId) ? [] : [{ tagId }],
      detach: existingTagIds.has(tagId) ? [{ tagId }] : [],
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          className="h-7 gap-1 rounded-full border-dashed px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Plus className="size-3.5" />
          Add tag
        </Button>
      </PopoverTrigger>
      <DynamicPopoverContent
        align="start"
        collisionPadding={16}
        className="w-[320px] p-0"
      >
        <Command
          shouldFilter={false}
          value={selectedValue}
          onValueChange={(value) =>
            setSelection({ input, defaultValue, value })
          }
        >
          <CommandInput
            asChild
            value={input}
            onValueChange={setInput}
            placeholder="Search or create a tag…"
          >
            <input aria-activedescendant={activeOptionId} />
          </CommandInput>
          <CommandList asChild>
            <TagListbox aria-activedescendant={activeOptionId}>
              <CommandEmpty>
                {isPending
                  ? "Loading tags…"
                  : allTags
                    ? "Type a name to create a tag."
                    : "Could not load tags."}
              </CommandEmpty>
              <CommandGroup>
                {matchingTags.map(({ tag }) => (
                  <CommandItem
                    asChild
                    key={tag.id}
                    value={tag.id}
                    onSelect={toggleTag}
                    disabled={currentlyUpdating.has(tag.id)}
                  >
                    <div id={`${optionIdPrefix}-${tag.id}`}>
                      <Check
                        className={cn(
                          "mr-2 size-4",
                          existingTagIds.has(tag.id)
                            ? "opacity-100"
                            : "opacity-0",
                        )}
                      />
                      {tag.name}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
              {canCreate && (
                <CommandGroup>
                  <CommandItem
                    asChild
                    value={CREATE_TAG_VALUE}
                    onSelect={() =>
                      mutate({
                        bookmarkId,
                        attach: [{ tagName: query }],
                        detach: [],
                      })
                    }
                  >
                    <div id={`${optionIdPrefix}-${CREATE_TAG_VALUE}`}>
                      <Plus className="mr-2 size-4" />
                      Create &quot;{query}&quot;
                    </div>
                  </CommandItem>
                </CommandGroup>
              )}
            </TagListbox>
          </CommandList>
        </Command>
      </DynamicPopoverContent>
    </Popover>
  );
}
