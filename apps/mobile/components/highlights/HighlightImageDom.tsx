"use dom";

import { useEffect } from "react";

import type { HighlightImageOptions } from "@karakeep/shared-react/lib/highlightImage";
import { renderHighlightImage } from "@karakeep/shared-react/lib/highlightImage";

/** Draws the image once, in a web view nobody sees, and hands it back. */
export default function HighlightImageDom({
  options,
  onRendered,
}: {
  options: HighlightImageOptions;
  /** Gets a PNG data URL, or null if it couldn't be drawn. */
  onRendered: (dataUrl: string | null) => Promise<void>;
  dom?: import("expo/dom").DOMProps;
}) {
  useEffect(() => {
    void renderHighlightImage(options)
      .catch(() => null)
      .then(onRendered);
  }, []);
  return null;
}
