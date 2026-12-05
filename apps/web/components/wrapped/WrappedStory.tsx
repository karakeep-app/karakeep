"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeI18nLanguage } from "@/lib/date-format";
import { useTranslation } from "@/lib/i18n/client";
import { useUserSettings } from "@/lib/userSettings";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

import type { WrappedStats } from "./slides";
import { ShareButton } from "./ShareButton";
import { buildSlides, makeFormatters } from "./slides";
import { WRAPPED_COLORS, wrappedCssVars, wrappedFont } from "./theme";

// The pink pass of every Overprint sits a little off register, and slides
// into that spot when its card appears.
const STYLES = `
.kk-register { transform: translate(0.7cqw, 0.55cqw); }
@keyframes kk-register {
  from { transform: translate(3cqw, 2.2cqw); opacity: 0; }
  to { transform: translate(0.7cqw, 0.55cqw); opacity: 1; }
}
@media (prefers-reduced-motion: no-preference) {
  .kk-register { animation: kk-register 650ms cubic-bezier(0.2, 0.7, 0.2, 1) both; }
}
`;

// Paper grain, multiplied over the card. It's an element rather than a CSS
// background so the image export can render it.
function Grain() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full mix-blend-multiply"
    >
      <filter id="kk-grain">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.9"
          numOctaves="2"
          stitchTiles="stitch"
        />
        <feColorMatrix values="0 0 0 0 0.11 0 0 0 0 0.09 0 0 0 0 0.31 0 0 0 0.09 0" />
      </filter>
      <rect width="100%" height="100%" filter="url(#kk-grain)" />
    </svg>
  );
}

const iconButton =
  "inline-flex size-11 items-center justify-center rounded-full text-[var(--kk-paper)] transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kk-pink)] disabled:opacity-30 disabled:hover:bg-transparent";

export function WrappedFrame({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      style={wrappedCssVars}
      className={cn(
        wrappedFont.className,
        "fixed inset-0 z-50 flex items-center justify-center bg-[var(--kk-overprint)] text-[var(--kk-paper)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function WrappedStory({
  stats,
  userName,
  onClose,
}: {
  stats: WrappedStats;
  userName?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { timezone } = useUserSettings();
  const slides = useMemo(() => buildSlides(stats), [stats]);
  const fmt = useMemo(
    () => makeFormatters(normalizeI18nLanguage(i18n.language), timezone),
    [i18n.language, timezone],
  );
  const [index, setIndex] = useState(0);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const last = slides.length - 1;
  const go = useCallback(
    (to: number) => setIndex(Math.max(0, Math.min(last, to))),
    [last],
  );

  useEffect(() => {
    rootRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (e.key === "Escape") onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, index, onClose]);

  const slide = slides[index];

  return (
    <WrappedFrame>
      <style>{STYLES}</style>
      <div
        ref={rootRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t("wrapped.title", { year: stats.year })}
        className="flex items-center gap-4 outline-none"
      >
        <button
          type="button"
          onClick={() => go(index - 1)}
          disabled={index === 0}
          aria-label={t("wrapped.previous")}
          className={cn(iconButton, "max-md:hidden")}
        >
          <ChevronLeft className="size-6" />
        </button>

        <div className="w-[min(100vw,calc((100dvh-3.5rem)*0.5625),30rem)] md:w-[min(calc((100dvh-5.5rem)*0.5625),30rem)]">
          <div className="flex h-14 items-center gap-2 px-3 md:px-0">
            <ol className="flex flex-1 gap-1">
              {slides.map((s, i) => (
                <li key={s.key} className="flex-1">
                  <button
                    type="button"
                    onClick={() => go(i)}
                    aria-label={t("wrapped.go_to_card", {
                      number: i + 1,
                      total: slides.length,
                    })}
                    aria-current={i === index ? "step" : undefined}
                    className="group block w-full py-3 focus-visible:outline-none"
                  >
                    <span
                      className={cn(
                        "block h-1 rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-[var(--kk-pink)]",
                        i <= index ? "bg-[var(--kk-paper)]" : "bg-white/25",
                      )}
                    />
                  </button>
                </li>
              ))}
            </ol>
            <ShareButton
              contentRef={cardRef}
              year={stats.year}
              fileName={`karakeep-${stats.year}-wrapped-${slide.key}.png`}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label={t("wrapped.close")}
              title={t("wrapped.close")}
              className={iconButton}
            >
              <X className="size-5" />
            </button>
          </div>

          <div className="relative">
            <div
              ref={cardRef}
              // The colours are set on the card itself, not inherited, so the
              // exported image carries them.
              style={{
                ...wrappedCssVars,
                backgroundColor: WRAPPED_COLORS.paper,
              }}
              className="relative isolate aspect-[9/16] w-full overflow-hidden text-[var(--kk-blue)] [container-type:inline-size]"
            >
              <Grain />
              <div
                key={slide.key}
                aria-live="polite"
                className="relative h-full"
              >
                {slide.render({ stats, t, userName, fmt })}
              </div>
            </div>
            {/* Tap zones, outside the captured card. */}
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={() => go(index - 1)}
              className="absolute inset-y-0 left-0 w-1/3 cursor-w-resize focus:outline-none"
            />
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={() => (index === last ? undefined : go(index + 1))}
              className={cn(
                "absolute inset-y-0 right-0 w-2/3 focus:outline-none",
                index === last ? "cursor-default" : "cursor-e-resize",
              )}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => go(index + 1)}
          disabled={index === last}
          aria-label={t("wrapped.next")}
          className={cn(iconButton, "max-md:hidden")}
        >
          <ChevronRight className="size-6" />
        </button>
      </div>
    </WrappedFrame>
  );
}
