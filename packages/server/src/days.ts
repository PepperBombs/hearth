/**
 * Each person's own day (docs/quantified.md, "Days, weeks and units"). A
 * person's days follow their time zone, `users.time_zone`, an IANA name the
 * server's Intl knows, or UTC's until it is set (`timeZoneOf` in
 * @hearth/shared). SQLite knows no zones, and the server's own zone is
 * nobody's: what an instant is where a person is, is worked out here, by
 * Intl in their zone.
 */

/** Whether the server's Intl knows a time zone by this name. */
export function knowsTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** What an instant is in one time zone: the date there, its weekday, and the time of day. */
export type LocalTime = {
  /** The date as text, as a day is kept: "2026-12-01". */
  day: string;
  year: number;
  /** 1 for January to 12. */
  month: number;
  /** The day of the month, 1 to 31. */
  date: number;
  /** 0 for Sunday to 6 for Saturday. */
  weekday: number;
  /** 0 to 23. */
  hour: number;
  minute: number;
};

const two = (value: number) => String(value).padStart(2, "0");

/** What `instant` is in the time zone `zone`, which must be one the server's Intl knows. */
export function localTime(zone: string, instant: Date): LocalTime {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((candidate) => candidate.type === type)?.value);
  const year = part("year");
  const month = part("month");
  const date = part("day");
  return {
    day: `${String(year).padStart(4, "0")}-${two(month)}-${two(date)}`,
    year,
    month,
    date,
    // The weekday of the date itself, which the calendar fixes whatever the zone.
    weekday: new Date(Date.UTC(year, month - 1, date)).getUTCDay(),
    hour: part("hour"),
    minute: part("minute"),
  };
}

/*
 * Days as entries keep them ("2026-12-01"), counted as whole days since
 * 1 January 1970, so that adding days, finding a week's Monday or a month's
 * first day needs no zone and no clock. Weeks start on Monday, months on
 * the 1st (docs/quantified.md, "Days, weeks and units").
 */

const MS_A_DAY = 86_400_000;

/** How many days `day` ("2026-12-01", a date that exists) is after 1 January 1970; negative before it. */
export function dayNumber(day: string): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const time = new Date(0);
  // setUTCFullYear, unlike Date.UTC, takes a year below 100 as it is.
  time.setUTCFullYear(year, month - 1, date);
  return Math.round(time.getTime() / MS_A_DAY);
}

/** The day `number` days after 1 January 1970, as text. */
export function dayOfNumber(number: number): string {
  const time = new Date(number * MS_A_DAY);
  return `${String(time.getUTCFullYear()).padStart(4, "0")}-${two(time.getUTCMonth() + 1)}-${two(time.getUTCDate())}`;
}

/** The day `count` days after `day` (before it, for a negative count). */
export function addDays(day: string, count: number): string {
  return dayOfNumber(dayNumber(day) + count);
}

/** The Monday of the week `day` is in: the day itself on a Monday. */
export function weekStart(day: string): string {
  const number = dayNumber(day);
  // 1 January 1970 was a Thursday: 3 days after a Monday.
  const sinceMonday = (((number + 3) % 7) + 7) % 7;
  return dayOfNumber(number - sinceMonday);
}

/** The first day of the month `day` is in. */
export function monthStart(day: string): string {
  return `${day.slice(0, 8)}01`;
}

/** The last day of the month `day` is in. */
export function monthEnd(day: string): string {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const next = month === 12 ? `${String(year + 1).padStart(4, "0")}-01-01` : `${day.slice(0, 5)}${two(month + 1)}-01`;
  return addDays(next, -1);
}

/** How many months from the month of `from` to the month of `to`: 0 within one month. */
export function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split("-").map(Number) as [number, number];
  const [toYear, toMonth] = to.split("-").map(Number) as [number, number];
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}
