import type { ClassValue } from "clsx";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export { formatBytes } from "@karakeep/shared/utils/formatBytes";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export type OS = "macos" | "ios" | "windows" | "android" | "linux" | null;

export function getOS() {
  if (typeof window === "undefined") return;
  const userAgent = window.navigator.userAgent.toLowerCase();
  const macosPlatforms = /(macintosh|macintel|macppc|mac68k|macos)/i;
  const windowsPlatforms = /(win32|win64|windows|wince)/i;
  const iosPlatforms = /(iphone|ipad|ipod)/i;
  let os: OS = null;

  if (macosPlatforms.test(userAgent)) {
    os = "macos";
  } else if (iosPlatforms.test(userAgent)) {
    os = "ios";
  } else if (windowsPlatforms.test(userAgent)) {
    os = "windows";
  } else if (/android/.test(userAgent)) {
    os = "android";
  } else if (!os && /linux/.test(userAgent)) {
    os = "linux";
  }
  return os;
}

export function match<T extends string | number | symbol, U>(
  val: T,
  options: Record<T, U>,
) {
  return options[val];
}

/**
 * A tab opened on a shared link has nothing of ours to go back to. The Navigation
 * API only counts this site's entries, where the history's length also counts the
 * new tab page that came before.
 */
export function canGoBackInApp() {
  const { navigation } = window as Window & {
    navigation?: { canGoBack: boolean };
  };
  return navigation ? navigation.canGoBack : window.history.length > 1;
}
