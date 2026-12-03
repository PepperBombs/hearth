/**
 * A person's days ("2026-12-01", their own dates: docs/quantified.md, "Days,
 * weeks and units") as numbers, for placing them on a chart, and the days
 * around one. Weeks start on Monday.
 */

const DAY_MS = 86_400_000;

/** Days since 1 January 1970: one more for each day after. */
export function dayNumber(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY_MS;
}

/** The day a day number is. */
export function dayOfNumber(number: number): string {
  return new Date(number * DAY_MS).toISOString().slice(0, 10);
}

/** The day `count` days after a day (before it, for a negative count). */
export function addDays(day: string, count: number): string {
  return dayOfNumber(dayNumber(day) + count);
}

/** A day's place in its week: Monday 0 to Sunday 6. */
export function weekdayOf(day: string): number {
  return (new Date(dayNumber(day) * DAY_MS).getUTCDay() + 6) % 7;
}

/** A day's month, "2026-12". */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** A month's first day, "2026-12-01". */
export function monthStart(month: string): string {
  return `${month.slice(0, 7)}-01`;
}

/** The month `count` months after a month ("2026-12"), before it for a negative count. */
export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}
