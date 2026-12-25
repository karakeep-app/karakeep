"use client";

import * as React from "react";
import Link from "next/link";
import type { ButtonProps } from "@/components/ui/button";
import { Button, ButtonWithTooltip } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipPortal,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { MoreHorizontal } from "lucide-react";

const iconClass = "text-muted-foreground max-sm:size-11";

/**
 * Labelled delete controls read as destructive before you hover them. Goes on a
 * `variant="outline"` button, ghost buttons have `variant="ghostDestructive"`.
 */
export const destructiveTextClass =
  "text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20";
const destructiveHoverClass =
  "hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive dark:hover:bg-destructive/20";

/**
 * A neutral ghost icon for table and list rows. Red only appears on hover of
 * destructive actions, the confirmation dialog carries the actual warning.
 */
export const RowIconButton = React.forwardRef<
  HTMLButtonElement,
  ButtonProps & {
    label: string;
    destructive?: boolean;
    /** Shown as the tooltip while disabled, since disabled buttons can't hover. */
    disabledReason?: string;
  }
>(({ label, destructive, disabledReason, className, ...props }, ref) => {
  const classes = cn(
    iconClass,
    destructive && destructiveHoverClass,
    className,
  );
  if (props.disabled && disabledReason) {
    // Only marked as disabled, as a disabled button can't be hovered or focused
    // and the reason would be out of reach.
    const { disabled: _disabled, onClick: _onClick, ...rest } = props;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ref={ref}
            aria-label={label}
            aria-disabled
            variant="ghost"
            size="icon-sm"
            className={cn(
              classes,
              "cursor-not-allowed opacity-40 hover:bg-transparent hover:text-muted-foreground",
            )}
            {...rest}
          />
        </TooltipTrigger>
        <TooltipPortal>
          <TooltipContent>{disabledReason}</TooltipContent>
        </TooltipPortal>
      </Tooltip>
    );
  }
  return (
    <ButtonWithTooltip
      ref={ref}
      tooltip={label}
      aria-label={label}
      variant="ghost"
      size="icon-sm"
      className={classes}
      {...props}
    />
  );
});
RowIconButton.displayName = "RowIconButton";

export interface RowMenuItem {
  label: string;
  icon?: React.ReactNode;
  /**
   * Runs once the menu has closed, so a dialog it opens returns focus to the
   * menu's button.
   */
  onSelect?: () => void;
  href?: string;
  external?: boolean;
  download?: boolean;
  disabled?: boolean;
  destructive?: boolean;
}

/**
 * The one way to act on a row, at every width: a labelled "…" menu. At most one
 * common action may sit beside it, as a labelled button of its own.
 */
export function RowActionsMenu({
  items,
  label,
  disabledReason,
  className,
}: {
  items: RowMenuItem[];
  label?: string;
  /** Disables the whole menu, and says why in the tooltip, even with no items. */
  disabledReason?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  // Runs as the menu hands focus back to its button, so a dialog opened from the
  // menu returns focus there too, rather than to the item that's gone by then.
  const pendingAction = React.useRef<(() => void) | null>(null);
  const accessibleLabel = label ?? t("common.actions");
  if (disabledReason) {
    return (
      <RowIconButton
        label={accessibleLabel}
        disabled
        disabledReason={disabledReason}
        className={className}
      >
        <MoreHorizontal className="size-4" />
      </RowIconButton>
    );
  }
  if (items.length === 0) {
    return null;
  }
  return (
    <DropdownMenu>
      {/* The tooltip goes outside the menu's trigger, which cancels the pointer
          press the tooltip closes on, so it sees the press first. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={accessibleLabel}
              className={cn(iconClass, className)}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipPortal>
          <TooltipContent>{t("common.actions")}</TooltipContent>
        </TooltipPortal>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        className="max-w-80"
        onCloseAutoFocus={() => {
          // The menu focuses its button right after this, before the dialog
          // the action opens has rendered.
          pendingAction.current?.();
          pendingAction.current = null;
        }}
      >
        {items.map((item) => {
          const variant = item.destructive ? "destructive" : "default";
          return item.href ? (
            <DropdownMenuItem
              key={item.label}
              asChild
              disabled={item.disabled}
              variant={variant}
              className="max-sm:min-h-11"
            >
              <Link
                href={item.href}
                prefetch={false}
                download={item.download}
                target={item.external ? "_blank" : undefined}
                rel={item.external ? "noopener noreferrer" : undefined}
              >
                {item.icon}
                {item.label}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              key={item.label}
              disabled={item.disabled}
              variant={variant}
              className="max-sm:min-h-11"
              onSelect={() => {
                pendingAction.current = item.onSelect ?? null;
              }}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
