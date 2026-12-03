/**
 * Streaks (docs/quantified.md, "Numbers", "Streaks and rest"), worked out
 * when read from a metric's days (./series.ts) and the person's rest days
 * (./store.ts), never stored, up to the person's today in their own zone:
 *
 * - A streak counts the periods of the metric's target that met it, where
 *   one way is better: days, weeks from Monday or months from the 1st by
 *   `targetPer`. Without a target, or where neither way is better, it
 *   counts the days that have a value.
 * - A period is judged by its days that are not rest days, its value made
 *   from theirs as a period's always is (`periodsOf`). One that did not
 *   meet its target is skipped, neither breaking a streak nor counting in
 *   it, when it holds a rest day or is the current one (today, this week,
 *   this month: today breaks nothing until it ends); any other breaks it.
 *   So a rest day itself is skipped, whatever was logged on it.
 * - Nothing after today counts, and a day logged later mends a run, since
 *   it is all worked out again at each read.
 *
 * A rest day is its person's, kept in their own space, for one metric or
 * for every one; a group's metric has none (migration 19's trigger).
 */
import type { Metric, Period, RestDay, Streak } from "@hearth/shared";
import { dayNumber } from "../days";
import type { Db } from "../db/database";
import { dayRows, dayValueOf, FIRST_DAY, meets, rounded, type DayRow } from "./series";

/** A run of rest days, both days included. */
export type RestRun = Pick<RestDay, "from" | "to">;

/** What a streak needs of its metric. */
type StreakMetric = Pick<Metric, "daily" | "better" | "target" | "targetPer">;

/** What a metric's streaks count: the periods of its target, where one way is better; else days. */
export function streakPer(metric: StreakMetric): Period {
  return metric.target !== null && metric.better !== "neither" ? metric.targetPer : "day";
}

/** The number of the period `day` is in, so that the next period's is one more: days, weeks from Monday, or months. */
function periodNumber(day: string, per: Period): number {
  if (per === "day") return dayNumber(day);
  // 1 January 1970, day 0, was a Thursday: its week's Monday was day -3.
  if (per === "week") return Math.floor((dayNumber(day) + 3) / 7);
  const [year, month] = day.split("-").map(Number) as [number, number];
  return year * 12 + month - 1;
}

/** The runs of a person's rest days that are for a metric: those for it, and those for every metric. */
export function restFor<Run extends Pick<RestDay, "metricId">>(restDays: readonly Run[], metricId: string): Run[] {
  return restDays.filter((run) => run.metricId === null || run.metricId === metricId);
}

/**
 * The periods up to `last` that hold a rest day, as runs of period
 * numbers, the earliest first, with runs that overlap or touch made one.
 */
function restingPeriods(rest: readonly RestRun[], per: Period, last: string): [number, number][] {
  const runs = rest
    .filter((run) => run.from <= last)
    .map((run): [number, number] => [periodNumber(run.from, per), periodNumber(run.to < last ? run.to : last, per)])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [from, to] of runs) {
    const previous = merged.at(-1);
    if (previous && from <= previous[1] + 1) previous[1] = Math.max(previous[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/**
 * A metric's streaks up to `today`, from its days with a value (`rows`,
 * the oldest first: days after today are left out) and the runs of rest
 * days that are its person's for it.
 */
export function streakOf(rows: readonly DayRow[], metric: StreakMetric, rest: readonly RestRun[], today: string): Streak {
  const per = streakPer(metric);
  const current = periodNumber(today, per);
  const resting = restingPeriods(rest, per, today);
  const restsOn = (day: string) => rest.some((run) => run.from <= day && day <= run.to);

  // Each period's values, of its days that are not rest days.
  const periods = new Map<number, number[]>();
  for (const row of rows) {
    if (row.day > today || restsOn(row.day)) continue;
    const number = periodNumber(row.day, per);
    const values = periods.get(number) ?? [];
    values.push(dayValueOf(row, metric.daily));
    periods.set(number, values);
  }

  // The periods that count: those that met the target where one way is better, else those that have a value.
  const target = metric.better === "neither" ? null : metric.target;
  const counted = [...periods]
    .filter(([, values]) => {
      if (target === null) return true;
      const total = values.reduce((sum, value) => sum + value, 0);
      return meets(rounded(metric.daily === "sum" ? total : total / values.length), target, metric.better) === true;
    })
    .map(([number]) => number)
    .sort((a, b) => a - b);

  /** Whether every period from `first` to `last` holds a rest day, so that none breaks a run across them. */
  const skipped = (first: number, last: number) => first > last || resting.some(([from, to]) => from <= first && last <= to);

  let best = 0;
  let run = 0;
  let previous: number | null = null;
  for (const number of counted) {
    run = previous !== null && skipped(previous + 1, number - 1) ? run + 1 : 1;
    best = Math.max(best, run);
    previous = number;
  }
  // The last run goes on while every period after it holds a rest day, but the current one, which breaks nothing.
  return { per, current: previous !== null && skipped(previous + 1, current - 1) ? run : 0, best };
}

/** A metric's streaks up to `today`, over its whole history. The caller has found the metric through `SEEN`. */
export function readStreak(
  db: Db,
  looking: { spaceId: string; metric: StreakMetric & Pick<Metric, "id">; rest: readonly RestRun[]; today: string },
): Streak {
  const { spaceId, metric, rest, today } = looking;
  return streakOf(dayRows(db, { spaceId, metricId: metric.id, from: FIRST_DAY, to: today }), metric, rest, today);
}
