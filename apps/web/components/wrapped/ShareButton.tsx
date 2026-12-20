"use client";

import { RefObject, useState } from "react";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { Download, Loader2, Share2 } from "lucide-react";
import { domToPng } from "modern-screenshot";

// Cards are exported at the size stories and phone wallpapers use.
const EXPORT_WIDTH = 1080;

function canShareFiles() {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share !== "undefined" &&
    typeof navigator.canShare !== "undefined"
  );
}

export function ShareButton({
  contentRef,
  year,
  fileName,
  className,
}: {
  contentRef: RefObject<HTMLDivElement | null>;
  year: number;
  fileName: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [isGenerating, setIsGenerating] = useState(false);
  const nativeShare = canShareFiles();
  const label = nativeShare ? t("wrapped.share") : t("wrapped.download");

  const handleShare = async () => {
    const node = contentRef.current;
    if (!node) return;
    setIsGenerating(true);
    try {
      const dataUrl = await domToPng(node, {
        // A hair over, so rounding down still lands on the full width.
        scale: (EXPORT_WIDTH + 0.5) / node.getBoundingClientRect().width,
      });

      if (nativeShare) {
        const blob = await (await fetch(dataUrl)).blob();
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: t("wrapped.share_text", { year }),
            });
          } catch (e) {
            // Dismissing the share sheet isn't an error worth reporting.
            if (!(e instanceof DOMException && e.name === "AbortError")) {
              throw e;
            }
          }
          return;
        }
      }

      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (error) {
      console.error("Failed to capture or share the card:", error);
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleShare}
      disabled={isGenerating}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-11 items-center justify-center rounded-full text-[var(--kk-paper)] transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kk-pink)] disabled:opacity-60",
        className,
      )}
    >
      {isGenerating ? (
        <Loader2 className="size-5 animate-spin" />
      ) : nativeShare ? (
        <Share2 className="size-5" />
      ) : (
        <Download className="size-5" />
      )}
    </button>
  );
}
