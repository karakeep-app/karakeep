"use client";

import type { BookmarksLayoutTypes } from "@/lib/userLocalSettings/types";
import { createElement, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipPortal,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useTranslation } from "@/lib/i18n/client";
import { useUserLocalSettings } from "@/lib/userLocalSettings/UserLocalSettingsProvider";
import {
  Check,
  Heading,
  Image,
  LayoutDashboard,
  LayoutGrid,
  LayoutList,
  List,
  LucideIcon,
  NotepadText,
  Settings,
  SquarePlus,
  Tag,
} from "lucide-react";

const iconMap: Record<BookmarksLayoutTypes, LucideIcon> = {
  masonry: LayoutDashboard,
  grid: LayoutGrid,
  list: LayoutList,
  compact: List,
};

export default function ViewOptions() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useUserLocalSettings();
  const { bookmarkGridLayout: layout, gridColumns, imageFit } = settings;
  const [tempColumns, setTempColumns] = useState<number | null>(null);
  const showColumnSlider = layout === "grid" || layout === "masonry";

  return (
    <DropdownMenu>
      {/* The tooltip goes outside the menu's trigger, which cancels the pointer
          press the tooltip closes on, so it sees the press first. */}
      <Tooltip delayDuration={100}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" aria-label={t("view_options.title")}>
              <Settings className="size-[18px]" size={18} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipPortal>
          <TooltipContent>{t("view_options.title")}</TooltipContent>
        </TooltipPortal>
      </Tooltip>
      <DropdownMenuContent className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {t("view_options.layout")}
        </DropdownMenuLabel>
        {(Object.keys(iconMap) as BookmarksLayoutTypes[]).map((key) => (
          <DropdownMenuItem
            key={key}
            className="cursor-pointer"
            onSelect={(e) => {
              e.preventDefault();
              updateSettings({ bookmarkGridLayout: key });
            }}
          >
            {createElement(iconMap[key])}
            <span>{t(`layouts.${key}`)}</span>
            {layout === key && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}

        {showColumnSlider && (
          <>
            <DropdownMenuSeparator />
            <div className="px-2 pb-3 pt-1.5">
              <div className="mb-3 flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t("view_options.columns")}</span>
                <span>{tempColumns ?? gridColumns}</span>
              </div>
              <Slider
                value={[tempColumns ?? gridColumns]}
                onValueChange={([value]) => setTempColumns(value)}
                onValueCommit={([value]) => {
                  setTempColumns(null);
                  updateSettings({ gridColumns: value });
                }}
                min={1}
                max={6}
                step={1}
                className="w-full"
              />
            </div>
          </>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {t("view_options.display_options")}
        </DropdownMenuLabel>
        <div className="flex items-center justify-between px-2 py-1.5 max-sm:min-h-11">
          <Label
            htmlFor="show-notes"
            className="flex flex-1 cursor-pointer items-center gap-2 font-normal leading-normal"
          >
            <NotepadText className="size-4 text-muted-foreground" />
            <span>{t("view_options.show_note_previews")}</span>
          </Label>
          <Switch
            id="show-notes"
            checked={settings.showNotes}
            onCheckedChange={(showNotes) => updateSettings({ showNotes })}
          />
        </div>
        <div className="flex items-center justify-between px-2 py-1.5 max-sm:min-h-11">
          <Label
            htmlFor="show-tags"
            className="flex flex-1 cursor-pointer items-center gap-2 font-normal leading-normal"
          >
            <Tag className="size-4 text-muted-foreground" />
            <span>{t("view_options.show_tags")}</span>
          </Label>
          <Switch
            id="show-tags"
            checked={settings.showTags}
            onCheckedChange={(showTags) => updateSettings({ showTags })}
          />
        </div>
        <div className="flex items-center justify-between px-2 py-1.5 max-sm:min-h-11">
          <Label
            htmlFor="show-title"
            className="flex flex-1 cursor-pointer items-center gap-2 font-normal leading-normal"
          >
            <Heading className="size-4 text-muted-foreground" />
            <span>{t("view_options.show_title")}</span>
          </Label>
          <Switch
            id="show-title"
            checked={settings.showTitle}
            onCheckedChange={(showTitle) => updateSettings({ showTitle })}
          />
        </div>
        <div className="flex items-center justify-between px-2 py-1.5 max-sm:min-h-11">
          <Label
            htmlFor="show-new-item-card"
            className="flex flex-1 cursor-pointer items-center gap-2 font-normal leading-normal"
          >
            <SquarePlus className="size-4 text-muted-foreground" />
            <span>{t("view_options.show_new_item_card")}</span>
          </Label>
          <Switch
            id="show-new-item-card"
            checked={settings.showNewItemCard}
            onCheckedChange={(showNewItemCard) =>
              updateSettings({ showNewItemCard })
            }
          />
        </div>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {t("view_options.image_options")}
        </DropdownMenuLabel>
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={(e) => {
            e.preventDefault();
            updateSettings({ imageFit: "cover" });
          }}
        >
          <Image />
          <span>{t("view_options.image_fit_cover")}</span>
          {imageFit === "cover" && <Check className="ml-auto" />}
        </DropdownMenuItem>
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={(e) => {
            e.preventDefault();
            updateSettings({ imageFit: "contain" });
          }}
        >
          <Image />
          <span>{t("view_options.image_fit_contain")}</span>
          {imageFit === "contain" && <Check className="ml-auto" />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
