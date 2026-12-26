import { format, isValid, min, parse, setHours, startOfDay } from "date-fns";

const DAY_FORMAT = "yyyy-MM-dd";
const EARLIEST_DAY = new Date(1900, 0, 1);

export function formatDay(date: Date) {
  return format(date, DAY_FORMAT);
}

/**
 * Reads a day typed as YYYY-MM-DD in the device's time zone. Returns null when
 * it isn't a real day between 1900 and today.
 */
export function parseDay(text: string): Date | null {
  const now = new Date();
  const day = parse(text.trim(), DAY_FORMAT, now);
  if (!isValid(day) || day < EARLIEST_DAY || day > startOfDay(now)) {
    return null;
  }
  // Noon, so that it's still the same day when read in most other time zones.
  return min([setHours(day, 12), now]);
}
