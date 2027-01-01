"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import BookmarkSavedToast from "@/components/utils/BookmarkSavedToast";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import { useOnboardingStore } from "@/lib/store/useOnboardingStore";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  useCreateBookmark,
  useDeleteBookmark,
} from "@karakeep/shared-react/hooks/bookmarks";
import { useTRPC } from "@karakeep/shared-react/trpc";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { pickSampleBookmarkUrl } from "@karakeep/shared/utils/onboarding";

import {
  AppsIllustration,
  FirstBookmarkIllustration,
  ListsIllustration,
  SaveIllustration,
  SmartListsIllustration,
  TagsIllustration,
} from "./illustrations";

const APP_LINKS = [
  {
    name: "iOS",
    icon: "/icons/platforms/apple.svg",
    iconClassName: "dark:invert",
    url: "https://apps.apple.com/us/app/karakeep-app/id6479258022",
  },
  {
    name: "Android",
    icon: "/icons/platforms/google-play.svg",
    url: "https://play.google.com/store/apps/details?id=app.hoarder.hoardermobile",
  },
  {
    name: "Chrome",
    icon: "/icons/platforms/chrome.svg",
    url: "https://chromewebstore.google.com/detail/karakeep/kgcjekpmcjjogibpjebkhaanilehneje",
  },
  {
    name: "Firefox",
    icon: "/icons/platforms/firefox.svg",
    url: "https://addons.mozilla.org/firefox/addon/karakeep/",
  },
  {
    name: "Safari",
    icon: "/icons/platforms/safari.svg",
    url: "https://apps.apple.com/us/app/karakeep-app/id6479258022?platform=mac",
  },
];

function AppLinks() {
  return (
    <div className="mt-1 flex justify-center gap-1">
      {APP_LINKS.map(({ name, icon, iconClassName, url }) => (
        <a
          key={name}
          href={url}
          target="_blank"
          rel="noreferrer"
          className="flex w-16 flex-col items-center gap-1 rounded-lg py-1.5 text-xs font-medium hover:bg-foreground/10"
        >
          <Image
            src={icon}
            alt=""
            width={24}
            height={24}
            className={cn("size-6", iconClassName)}
          />
          {name}
        </a>
      ))}
    </div>
  );
}

function useSlides() {
  const { t } = useTranslation();
  const { inference } = useClientConfig();
  const api = useTRPC();
  // The admin pages, which also show the dialog, have no user settings context.
  const { data: userSettings } = useQuery(api.users.settings.queryOptions());
  const autoTagging =
    inference.isConfigured &&
    inference.enableAutoTagging &&
    userSettings?.autoTaggingEnabled !== false;

  return [
    {
      Illustration: SaveIllustration,
      background: "bg-[#FFEBC2] dark:bg-[#3F2B0B]",
      title: t("onboarding.save_title"),
      body: t("onboarding.save_body"),
    },
    {
      Illustration: TagsIllustration,
      background: "bg-[#D6E8FF] dark:bg-[#10264A]",
      title: autoTagging
        ? t("onboarding.auto_tags_title")
        : t("onboarding.tags_title"),
      body: autoTagging
        ? t("onboarding.auto_tags_body")
        : t("onboarding.tags_body"),
    },
    {
      Illustration: ListsIllustration,
      background: "bg-[#FFDDD1] dark:bg-[#43211A]",
      title: t("onboarding.lists_title"),
      body: t("onboarding.lists_body"),
    },
    {
      Illustration: SmartListsIllustration,
      background: "bg-[#D3F0E0] dark:bg-[#10352A]",
      title: t("onboarding.smart_lists_title"),
      body: t("onboarding.smart_lists_body"),
    },
    {
      Illustration: AppsIllustration,
      background: "bg-[#CDEFF5] dark:bg-[#0D333C]",
      title: t("onboarding.apps_title"),
      body: t("onboarding.apps_body"),
      footer: <AppLinks />,
    },
    {
      Illustration: FirstBookmarkIllustration,
      background: "bg-[#E6E0FF] dark:bg-[#2A2350]",
      title: t("onboarding.first_bookmark_title"),
      body: autoTagging
        ? t("onboarding.first_bookmark_auto_tags_body")
        : t("onboarding.first_bookmark_body"),
    },
  ];
}

function useSaveSampleBookmark({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { mutate: deleteBookmark } = useDeleteBookmark({
    onSuccess: () => {
      toast.success(t("toasts.bookmarks.deleted"));
    },
    onError: () => {
      toast.error(t("common.something_went_wrong"));
    },
  });
  const { mutate, isPending } = useCreateBookmark({
    onSuccess: (bookmark) => {
      if (bookmark.alreadyExists) {
        toast.success(<BookmarkSavedToast bookmarkId={bookmark.id} />);
      } else {
        toast.success(t("toasts.bookmarks.saved"), {
          action: {
            label: t("actions.undo"),
            onClick: () => deleteBookmark({ bookmarkId: bookmark.id }),
          },
        });
      }
      onSaved();
    },
    onError: (e) => {
      toast.error(e.message);
    },
  });

  return {
    isPending,
    saveSampleBookmark: () =>
      mutate({
        type: BookmarkTypes.LINK,
        url: pickSampleBookmarkUrl(),
        source: "web",
      }),
  };
}

function Slides({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const slides = useSlides();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  // Slides animate in the first time they're shown, and stay in place after.
  const [furthest, setFurthest] = useState(0);
  const isLast = index === slides.length - 1;

  const { saveSampleBookmark, isPending } = useSaveSampleBookmark({
    onSaved: () => {
      onDone();
      // Home is where the new bookmark shows up, wherever the slides were
      // opened from.
      router.push("/dashboard");
    },
  });

  const goTo = (i: number) =>
    scrollRef.current?.children[i].scrollIntoView({
      inline: "start",
      block: "nearest",
    });

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col transition-colors duration-500",
        slides[index].background,
      )}
    >
      <div
        ref={scrollRef}
        // Scrolling, by swipe or from the buttons, is what changes the slide.
        onScroll={({ currentTarget: el }) => {
          // It's negative in right to left languages.
          const current = Math.round(Math.abs(el.scrollLeft) / el.clientWidth);
          setIndex(current);
          setFurthest((previous) => Math.max(previous, current));
        }}
        className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] motion-safe:scroll-smooth [&::-webkit-scrollbar]:hidden"
      >
        {slides.map(({ Illustration, title, body, footer }, i) => (
          <div
            key={i}
            aria-hidden={i !== index}
            className="flex w-full shrink-0 snap-start snap-always flex-col overflow-y-auto"
          >
            <div className="flex min-h-28 flex-1 px-4 pt-8">
              <Illustration shown={i <= furthest} />
            </div>
            {/* The height keeps titles level across slides. */}
            <div className="min-h-36 shrink-0 px-8 pt-4 text-center">
              <h2 className="text-balance text-2xl font-bold sm:text-[28px] sm:leading-9">
                {title}
              </h2>
              <p className="mx-auto mt-2 max-w-sm text-pretty text-foreground/70">
                {body}
              </p>
              {footer && (
                <div
                  // Being invisible keeps the links out of the tab order while
                  // another slide is showing. The dialog's focus trap doesn't
                  // support `inert`.
                  className={cn(
                    "transition-all duration-300",
                    i !== index && "invisible opacity-0",
                  )}
                >
                  {footer}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="shrink-0 px-6 pb-6 pt-3">
        <p className="sr-only" aria-live="polite">
          {t("onboarding.page_label", {
            page: index + 1,
            total: slides.length,
          })}
        </p>
        <div aria-hidden className="flex justify-center gap-1.5">
          {slides.map((_, i) => (
            <div
              key={i}
              className={cn(
                "h-2 rounded-full bg-foreground transition-all duration-300",
                i === index ? "w-[22px]" : "w-2 opacity-25",
              )}
            />
          ))}
        </div>
        <div className="mt-5 flex gap-2">
          {index > 0 && (
            <Button
              variant="ghost"
              className="h-11 hover:bg-foreground/10"
              onClick={() => goTo(index - 1)}
            >
              {t("onboarding.back")}
            </Button>
          )}
          <ActionButton
            className="h-11 flex-1 bg-foreground text-background hover:bg-foreground/90"
            loading={isPending}
            // Only the last slide saves anything.
            ignoreDemoMode={!isLast}
            onClick={() => (isLast ? saveSampleBookmark() : goTo(index + 1))}
          >
            {isLast ? t("onboarding.add_bookmark") : t("onboarding.continue")}
          </ActionButton>
        </div>
      </div>
    </div>
  );
}

export default function OnboardingDialog() {
  const { t } = useTranslation();
  const { open, setOpen } = useOnboardingStore();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        sheetOnPhone
        aria-describedby={undefined}
        className="flex h-[680px] max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 outline-none"
      >
        <DialogTitle className="sr-only">{t("onboarding.title")}</DialogTitle>
        <Slides onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
