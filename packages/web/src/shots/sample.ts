/**
 * Made-up numbers for the screenshots' page (`page.tsx`): a person's own
 * metrics with their days, weeks and months to their today, the same on
 * every run. Values are in each kind's stored unit (minutes, kg, km), as the
 * server sends them; the page shows them in the person's units.
 */
import type { Better, Metric, Period } from "@hearth/shared";
import { addDays, dayNumber, weekdayOf } from "../numbers/days";
import type { NumberMetric } from "../numbers/sheet";
import type { NumberKind } from "../numbers/units";
import type { ColorName } from "../ui/palette";

/** The same numbers on every run, from a seed (mulberry32). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A metric of the person's own space. */
export function sampleMetric(
  kind: NumberKind,
  color: ColorName,
  rest: Partial<Pick<Metric, "name" | "unit" | "better" | "target" | "targetPer">> = {},
): NumberMetric {
  return {
    id: `k-${kind.replaceAll("_", "").slice(0, 10).padEnd(10, "0")}`,
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: "higher",
    target: null,
    targetPer: "day",
    color,
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2025-11-01T08:00:00.000Z",
    updatedAt: "2025-11-01T08:00:00.000Z",
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  };
}

/** A day, week or month with a value, by its first day. */
export type Value = { day: string; value: number };

/**
 * The `count` periods to the one `today` is in, oldest first, each with a value or none (null), the last
 * one's `last` where given. A week starts on Monday, a month on its first day.
 */
export function series(
  today: string,
  by: Period,
  count: number,
  seed: number,
  value: (random: () => number) => number | null,
  last?: number,
): Array<{ day: string; value: number | null }> {
  const random = seeded(seed);
  const starts: string[] = [];
  let start = by === "day" ? today : by === "week" ? addDays(today, -weekdayOf(today)) : `${today.slice(0, 7)}-01`;
  for (let index = 0; index < count; index++) {
    starts.unshift(start);
    start = by === "day" ? addDays(start, -1) : by === "week" ? addDays(start, -7) : previousMonth(start);
  }
  return starts.map((day, index) => ({ day, value: index === count - 1 && last !== undefined ? last : value(random) }));
}

function previousMonth(first: string): string {
  const year = Number(first.slice(0, 4));
  const month = Number(first.slice(5, 7));
  return month === 1 ? `${year - 1}-12-01` : `${year}-${String(month - 1).padStart(2, "0")}-01`;
}

/** The periods with a value. */
export const logged = (values: ReadonlyArray<{ day: string; value: number | null }>): Value[] =>
  values.flatMap(({ day, value }) => (value === null ? [] : [{ day, value }]));

/** Whether a value met a target, as a page says it: null where there is no target or no better way. */
export function metOf(value: number, target: { value: number; better: Better } | null): boolean | null {
  if (!target || target.better === "neither") return null;
  return target.better === "higher" ? value >= target.value : value <= target.value;
}

/** A value between `low` and `high`, rounded to `step`; none (null) one time in `gaps`. */
export const around = (low: number, high: number, step: number, gaps = 0) => (random: () => number) => {
  if (gaps > 0 && random() < 1 / gaps) return null;
  return Math.round((low + random() * (high - low)) / step) * step;
};

/** How many days from one day to another, both included. */
export const daysFrom = (from: string, to: string): number => dayNumber(to) - dayNumber(from) + 1;
