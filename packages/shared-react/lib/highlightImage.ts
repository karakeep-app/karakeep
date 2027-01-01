import { domToPng } from "modern-screenshot";

import type { ZHighlightColor } from "@karakeep/shared/types/highlights";
import {
  getDisplayDomain,
  isAllowedBookmarkUrl,
} from "@karakeep/shared/utils/url";

import { KARAKEEP_LOGO_SVG } from "./karakeepLogoSvg";

export interface HighlightImageOptions {
  text: string;
  color: ZHighlightColor;
  /** The bookmark's own title. Never one made up from its text, which could reveal more than was highlighted. */
  title: string | null;
  url: string | null;
  /** A CSS font stack, for the quote. */
  fontFamily: string;
}

const WIDTH = 1080;
const PADDING = 96;
const SQUARE = 1080;
const PORTRAIT = 1350;
const MAX_HEIGHT = 1920;

// The quote takes the first font size that fits: big type on a square, then
// smaller type on a taller image.
const LAYOUTS = [
  ...[120, 104, 88, 76, 66, 58, 52].map((fontSize) => ({
    fontSize,
    minHeight: SQUARE,
    maxHeight: SQUARE,
  })),
  ...[52, 46, 42, 38].map((fontSize) => ({
    fontSize,
    minHeight: PORTRAIT,
    maxHeight: PORTRAIT,
  })),
  { fontSize: 38, minHeight: PORTRAIT, maxHeight: MAX_HEIGHT },
];

// At this size and below, a word too long for the line breaks across two.
const BREAK_WORDS_FONT_SIZE = 52;

// More than the largest image holds, so that a huge quote is quick to lay out.
const MAX_GRAPHEMES = 4000;

const TITLE_MAX_HEIGHT = 90;

// What the reader paints behind highlighted text in light mode.
const MARKER_COLORS: Record<ZHighlightColor, string> = {
  yellow: "#fef08a",
  red: "#fecaca",
  green: "#bbf7d0",
  blue: "#bfdbfe",
};

const UI_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, system-ui, sans-serif";

function createElement(css: string, children: Node[] = []) {
  const element = document.createElement("div");
  element.style.cssText = css;
  element.append(...children);
  return element;
}

/** Drops what XML can't hold, as the image is drawn from an SVG. */
function cleanText(text: string) {
  // The round trip replaces halves of surrogate pairs.
  return new TextDecoder()
    .decode(new TextEncoder().encode(text))
    .replace(/(?![\t\n\r])[\p{Cc}\uFFFE\uFFFF]/gu, "");
}

/** Tidies up the whitespace and drops what's certain not to fit. */
function prepareQuote(text: string) {
  const lines = cleanText(text)
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let quote = "";
  let length = 0;
  // By grapheme, so that emoji aren't cut in half.
  for (const { segment } of new Intl.Segmenter().segment(lines.join("\n"))) {
    if (length++ === MAX_GRAPHEMES) {
      break;
    }
    quote += segment;
  }
  return quote;
}

/** Shortens the element's text until it fits, ending it with an ellipsis. */
function truncateToFit(element: HTMLElement, fits: () => boolean) {
  if (fits()) {
    return;
  }
  const graphemes = Array.from(
    new Intl.Segmenter().segment(element.textContent ?? ""),
    ({ segment }) => segment,
  );
  const shorten = (length: number) => {
    element.textContent =
      graphemes
        .slice(0, length)
        .join("")
        // Drops the word that was cut, in scripts that put spaces between words.
        .replace(/\s\S{0,20}$/u, "")
        .replace(/[\p{P}\s]+$/u, "") + "…";
  };
  let low = 0;
  let high = graphemes.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    shorten(middle);
    if (fits()) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  shorten(low);
}

function createCard({
  text,
  color,
  title,
  url,
  fontFamily,
}: HighlightImageOptions) {
  const words = document.createElement("span");
  words.textContent = prepareQuote(text);
  // Above the marker of every line, or each would cover the bottom of the one before.
  words.style.position = "relative";

  const mark = document.createElement("span");
  mark.append(words);
  // Shadows rather than padding, which WebKit misplaces in right-to-left lines
  // and Chrome lets run over the edge.
  const markerColor = MARKER_COLORS[color];
  mark.style.cssText = `background: ${markerColor}; box-shadow: 0.08em 0 0 0.1em ${markerColor}, -0.08em 0 0 0.1em ${markerColor}; border-radius: 0.02em; -webkit-box-decoration-break: clone; box-decoration-break: clone;`;

  const quote = createElement(
    "padding-inline: 0.18em; white-space: pre-line; line-break: strict; text-wrap: pretty;",
    [mark],
  );
  quote.style.fontFamily = fontFamily;
  quote.dir = "auto";
  // Korean puts spaces between words, unlike Chinese and Japanese.
  if (/\p{Script=Hangul}/u.test(text)) {
    quote.style.wordBreak = "keep-all";
  }
  // Otherwise iOS draws the kanji with a Chinese font that doesn't match the kana.
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) {
    quote.lang = "ja";
  }

  const source = createElement("flex: 1; min-width: 0;");
  // Without a title of its own, a link is titled with its URL. Only the domain
  // is shown, as the rest of a URL can be private.
  if (title && title !== url && !/^https?:\/\//i.test(title)) {
    const titleElement = createElement(
      "font-weight: 600; font-size: 32px; line-height: 1.35; overflow-wrap: anywhere;",
    );
    titleElement.textContent = cleanText(title);
    titleElement.dir = "auto";
    source.append(titleElement);
  }
  if (url && isAllowedBookmarkUrl(url)) {
    const domain = createElement(
      "margin-top: 4px; color: #71717a; font-size: 28px; line-height: 1.4; overflow-wrap: anywhere;",
    );
    domain.textContent = getDisplayDomain(url);
    domain.dir = "ltr";
    source.append(domain);
  }

  const logo = createElement("flex: none;");
  logo.innerHTML = KARAKEEP_LOGO_SVG;

  const card = createElement(
    // Starts from nothing, so that the page's own styles don't leak in.
    `all: initial; display: flex; flex-direction: column; box-sizing: border-box; width: ${WIDTH}px; padding: ${PADDING}px; background: #fff; color: #18181b; font-family: ${UI_FONT_FAMILY};`,
    [
      createElement(
        "flex: 1; display: flex; flex-direction: column; justify-content: center;",
        [quote],
      ),
      createElement(
        "display: flex; align-items: flex-end; gap: 64px; margin-top: 72px;",
        [source, logo],
      ),
    ],
  );
  return { card, quote, words, source };
}

function layoutCard({
  card,
  quote,
  words,
  source,
}: ReturnType<typeof createCard>) {
  // The whole image follows the direction of the quote.
  const { direction } = getComputedStyle(quote);
  card.dir = direction;
  source.style.textAlign = direction === "rtl" ? "right" : "left";

  for (const line of source.children) {
    const element = line as HTMLElement;
    truncateToFit(element, () => element.offsetHeight <= TITLE_MAX_HEIGHT);
  }

  let fits = () => true;
  for (const { fontSize, minHeight, maxHeight } of LAYOUTS) {
    quote.style.fontSize = `${fontSize}px`;
    quote.style.lineHeight = fontSize > 70 ? "1.38" : "1.5";
    quote.style.overflowWrap =
      fontSize <= BREAK_WORDS_FONT_SIZE ? "anywhere" : "normal";
    card.style.minHeight = `${minHeight}px`;
    fits = () =>
      card.offsetHeight <= maxHeight && quote.scrollWidth <= quote.clientWidth;
    if (fits()) {
      return;
    }
  }
  truncateToFit(words, fits);
}

/**
 * Draws a highlight as a PNG data URL, for sharing. Everything happens in the
 * page it's called from: nothing is loaded or sent anywhere.
 */
export async function renderHighlightImage(options: HighlightImageOptions) {
  const parts = createCard(options);
  const offscreen = createElement("position: fixed; top: 0; left: -10000px;", [
    parts.card,
  ]);
  offscreen.setAttribute("aria-hidden", "true");
  document.body.append(offscreen);
  try {
    layoutCard(parts);
    return await domToPng(parts.card, {
      scale: 1,
      // Its regex loses the "u" flag in Metro's build and then removes every
      // emoji. cleanText does the same job.
      features: { removeControlCharacter: false },
    });
  } finally {
    offscreen.remove();
  }
}
