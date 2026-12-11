import { Bricolage_Grotesque } from "next/font/google";

// The recap is styled as a two-ink risograph print: blue and fluorescent pink
// on cool paper, with the inks multiplied where they overlap. It looks the
// same in light and dark mode, the way a printed card would.
export const wrappedFont = Bricolage_Grotesque({
  subsets: ["latin"],
  axes: ["wdth"],
  fallback: ["sans-serif"],
});

export const WRAPPED_COLORS = {
  paper: "#ECEEF1",
  blue: "#2F4FD8",
  pink: "#FF48B0",
  // What blue and pink multiply to. Used for the backdrop around the card.
  overprint: "#1C1650",
} as const;

export const wrappedCssVars = {
  "--kk-paper": WRAPPED_COLORS.paper,
  "--kk-blue": WRAPPED_COLORS.blue,
  "--kk-pink": WRAPPED_COLORS.pink,
  "--kk-overprint": WRAPPED_COLORS.overprint,
} as React.CSSProperties;
