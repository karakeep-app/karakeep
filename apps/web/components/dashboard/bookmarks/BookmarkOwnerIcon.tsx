import { ButtonWithTooltip } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { UserAvatar } from "@/components/ui/user-avatar";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { CARD_ICON_BUTTON_CLASS } from "./icons";

const avatarColors = [
  "bg-violet-100 text-violet-800 dark:bg-violet-400/20 dark:text-violet-200",
  "bg-teal-100 text-teal-800 dark:bg-teal-400/20 dark:text-teal-200",
  "bg-rose-100 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200",
  "bg-blue-100 text-blue-800 dark:bg-blue-400/20 dark:text-blue-200",
];

export default function BookmarkOwnerIcon({
  listId,
  userId,
}: {
  listId: string;
  userId: string;
}) {
  const { t } = useTranslation();
  const api = useTRPC();
  const { data } = useQuery(
    api.lists.getCollaborators.queryOptions(
      { listId },
      { refetchOnWindowFocus: false },
    ),
  );

  // Members can only add their own bookmarks to a list.
  const user =
    data?.owner?.id === userId
      ? data.owner
      : data?.collaborators.find((member) => member.userId === userId)?.user;
  if (!user) return null;

  const color = Array.from(user.name).reduce(
    (sum, char) => sum + char.charCodeAt(0),
    0,
  );
  const label = t("lists.collaborators.added_by", { name: user.name });
  const parts = user.name.trim().split(/\s+/);
  const initials = parts
    .filter((_, index) => index === 0 || index === parts.length - 1)
    .map((part) => Array.from(part)[0])
    .join("");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <ButtonWithTooltip
          tooltip={label}
          delayDuration={300}
          aria-label={label}
          variant="none"
          size="none"
          className={cn(CARD_ICON_BUTTON_CLASS, "shrink-0 rounded-full")}
        >
          <UserAvatar
            name={user.name}
            image={user.image}
            fallback={initials}
            className="size-[22px]"
            fallbackClassName={cn(
              "text-[10px] font-semibold uppercase",
              avatarColors[color % avatarColors.length],
            )}
          />
        </ButtonWithTooltip>
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={8}
        className="w-fit max-w-[calc(100vw-2rem)] break-words px-3 py-2 text-sm"
        aria-label={label}
      >
        {label}
      </PopoverContent>
    </Popover>
  );
}
