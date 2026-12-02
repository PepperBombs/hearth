/**
 * A metric's values over time (docs/quantified.md, "Numbers"): each day's
 * value added up from its entries by one statement over the index
 * `entries_by_day`, then weeks (from Monday) and months (from the 1st) made
 * from the days, and whether each met the metric's target. Nothing is
 * stored beside the entries, so a new rule or target needs no rewrite.
 * Streaks and rest days come with Today (step 10).
 */
import type { DayValuePeriod, DayValues, Metric, Period } from "@hearth/shared";
import { addDays, dayNumber, monthEnd, monthsBetween, monthStart, weekStart } from "../days";
import type { Db } from "../db/database";

/** The most periods one read gives: ten years of days. */
export const MAX_PERIODS = 3700;

/**
 * Each day's entries of one metric, added up every way a day can be: on a
 * day Apple Health sent a value, its entries alone count, so that the
 * phone and the hand never add up twice; the last value by a window, since
 * a bare column beside `min()` or `max()` takes an arbitrary row's in SQLite.
 */
export const DAY_VALUES = `WITH kept AS (
  SELECT metric_id, day, value, source, created_at, id,
         max(source = 'apple_health') OVER (PARTITION BY metric_id, day) AS from_phone
    FROM entries
   WHERE space_id = @spaceId AND metric_id = @metricId AND day BETWEEN @from AND @to
), counted AS (
  SELECT *, row_number() OVER (PARTITION BY metric_id, day ORDER BY created_at DESC, id DESC) AS newest
    FROM kept
   WHERE from_phone = 0 OR source = 'apple_health'
)
SELECT metric_id, day, count(*) AS n, sum(value) AS total, avg(value) AS mean,
       max(CASE WHEN newest = 1 THEN value END) AS last
  FROM counted GROUP BY metric_id, day ORDER BY metric_id, day`;

/** One day with entries, added up every way. */
export type DayRow = { day: string; n: number; total: number; mean: number; last: number };

/** The days from `from` to `to` that have entries that count, the oldest first. The caller has found the metric through `SEEN`. */
export function dayRows(db: Db, range: { spaceId: string; metricId: string; from: string; to: string }): DayRow[] {
  return db.prepare(DAY_VALUES).all(range) as DayRow[];
}

/** A day's value, the metric's way. */
export function dayValueOf(row: DayRow, daily: Metric["daily"]): number {
  return daily === "sum" ? row.total : daily === "mean" ? row.mean : row.last;
}

/** Rounded to a thousandth of the stored unit, so that 0.7 + 0.1 km is 0.8 km. */
export function rounded(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The days read for periods `by` from `from` to `to`, grown to whole weeks or months, and how many periods they hold. */
export function rangeFor(by: Period, from: string, to: string): { from: string; to: string; periods: number } {
  if (by === "week") {
    const first = weekStart(from);
    const last = addDays(weekStart(to), 6);
    return { from: first, to: last, periods: (dayNumber(last) - dayNumber(first) + 1) / 7 };
  }
  if (by === "month") {
    return { from: monthStart(from), to: monthEnd(to), periods: monthsBetween(from, to) + 1 };
  }
  return { from, to, periods: dayNumber(to) - dayNumber(from) + 1 };
}

/** Whether a value meets a target, the way that is better; null when neither way is. */
function meets(value: number, target: number, better: Metric["better"]): boolean | null {
  if (better === "higher") return value >= target;
  if (better === "lower") return value <= target;
  return null;
}

/**
 * The periods `by` that have a value, made from the days: a day's own
 * value; a week's or a month's total for a metric whose days are a sum,
 * else the mean of its days.
 */
export function periodsOf(
  rows: readonly DayRow[],
  metric: Pick<Metric, "daily" | "better" | "target" | "targetPer">,
  by: Period,
): DayValuePeriod[] {
  const startOf = by === "week" ? weekStart : by === "month" ? monthStart : (day: string) => day;
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    const start = startOf(row.day);
    const values = groups.get(start) ?? [];
    values.push(dayValueOf(row, metric.daily));
    groups.set(start, values);
  }

  const { target, better, targetPer } = metric;
  return [...groups].map(([start, values]) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    const mean = total / values.length;
    const value = rounded(metric.daily === "sum" ? total : mean);
    const daysMet =
      target === null || targetPer !== "day" || better === "neither"
        ? null
        : values.filter((day) => meets(rounded(day), target, better)).length;
    return {
      start,
      value,
      mean: rounded(mean),
      days: values.length,
      met: target === null || targetPer !== by ? null : meets(value, target, better),
      daysMet,
    };
  });
}

/** A metric's values from `from` to `to` by day, week or month, as the days route answers. */
export function dayValues(
  db: Db,
  metric: Pick<Metric, "id" | "daily" | "better" | "target" | "targetPer">,
  range: { spaceId: string; from: string; to: string; by: Period },
): DayValues {
  const { from, to } = rangeFor(range.by, range.from, range.to);
  const rows = dayRows(db, { spaceId: range.spaceId, metricId: metric.id, from, to });
  return { by: range.by, from, to, periods: periodsOf(rows, metric, range.by) };
}
