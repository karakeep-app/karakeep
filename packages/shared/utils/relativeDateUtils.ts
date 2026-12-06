interface RelativeDate {
  direction: "newer" | "older";
  amount: number;
  unit: "day" | "week" | "month" | "year";
}

const parseRelativeDate = (date: string): RelativeDate => {
  const match = /^([<>])(\d+)([dwmy])$/.exec(date);
  if (!match) {
    throw new Error(`Invalid relative date format: ${date}`);
  }
  const direction = match[1] === "<" ? "newer" : "older";
  const amount = parseInt(match[2], 10);
  const unit = {
    d: "day",
    w: "week",
    m: "month",
    y: "year",
  }[match[3]] as "day" | "week" | "month" | "year";
  return { direction, amount, unit };
};

// setMonth and setFullYear roll excess days into the next month, so
// subtracting a month from March 31 would land on March 3. Clamp to the last
// day of the target month instead, otherwise the age filter skips the days in
// between.
const subtractCalendarMonths = (date: Date, months: number): void => {
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() - months);
  const lastDay = new Date(
    date.getFullYear(),
    date.getMonth() + 1,
    0,
  ).getDate();
  date.setDate(Math.min(day, lastDay));
};

const toAbsoluteDate = (relativeDate: RelativeDate): Date => {
  const date = new Date();
  switch (relativeDate.unit) {
    case "day":
      date.setDate(date.getDate() - relativeDate.amount);
      break;
    case "week":
      date.setDate(date.getDate() - relativeDate.amount * 7);
      break;
    case "month":
      subtractCalendarMonths(date, relativeDate.amount);
      break;
    case "year":
      subtractCalendarMonths(date, relativeDate.amount * 12);
      break;
  }
  return date;
};

export { parseRelativeDate, toAbsoluteDate };
