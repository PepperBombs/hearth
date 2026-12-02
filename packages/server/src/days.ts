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
