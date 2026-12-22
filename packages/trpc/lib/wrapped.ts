export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  weekday: number; // 0 = Sunday
  dateKey: string; // YYYY-MM-DD
}

const WEEKDAYS: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function makeZonedPartsGetter(timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  return (date: Date): ZonedParts => {
    const parts: Record<string, string> = {};
    for (const p of formatter.formatToParts(date)) {
      parts[p.type] = p.value;
    }
    const year = Number(parts.year);
    const month = Number(parts.month);
    const day = Number(parts.day);
    return {
      year,
      month,
      day,
      hour: Number(parts.hour) % 24,
      minute: Number(parts.minute),
      weekday: WEEKDAYS[parts.weekday] ?? 0,
      dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    };
  };
}

// The instant at which `month`/`day` starts in `timeZone`.
export function startOfDayInTimeZone(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const getParts = makeZonedPartsGetter(timeZone);
  const target = Date.UTC(year, month - 1, day);
  // Guess, measure how far off the wall clock is, and correct. Twice is enough
  // to settle across an offset change.
  let guess = target;
  for (let i = 0; i < 2; i++) {
    const p = getParts(new Date(guess));
    const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += target - wall;
  }
  const targetDay = target / 86400000;
  const localDay = (date: Date) => {
    const p = getParts(date);
    return Date.UTC(p.year, p.month - 1, p.day) / 86400000;
  };
  if (localDay(new Date(guess)) < targetDay) {
    // Some zones begin DST at midnight, so 00:00 never happens and the
    // correction settles on the previous day. Find the first instant of the
    // target day instead.
    let low = guess;
    let high = guess + 86400000;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (localDay(new Date(mid)) >= targetDay) {
        high = mid;
      } else {
        low = mid + 1;
      }
    }
    guess = low;
  }
  return new Date(guess);
}

// The instant at which `year` starts in `timeZone`.
export function startOfYearInTimeZone(year: number, timeZone: string): Date {
  return startOfDayInTimeZone(year, 1, 1, timeZone);
}

// The longest run of consecutive calendar days in a set of YYYY-MM-DD keys.
export function longestStreak(dateKeys: string[]): number {
  const days = [...new Set(dateKeys)]
    .map((k) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)))
    .sort((a, b) => a - b);
  const DAY = 24 * 60 * 60 * 1000;
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] - days[i - 1] === DAY ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}
