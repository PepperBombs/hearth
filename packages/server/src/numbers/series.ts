/**
 * A metric's values over time (docs/quantified.md, "Numbers"): each day's
 * value added up from its entries by one statement over the index
 * `entries_by_day`, then weeks (from Monday) and months (from the 1st) made
 * from the days, and whether each met the metric's target. Nothing is
 * stored beside the entries, so a new rule or target needs no rewrite.
 * Streaks are worked out from the days too, with the person's rest days
 * (./streaks.ts, step 10), and Today's tiles and "This week" from the
 * periods made here (./today.ts). Wealth reads its accounts' balances here
 * too (`balanceDays`), for src/wealth/worth.ts, and its spending and income
 * over a month (`flowTotals`), for src/wealth/month.ts. The chat's
 * `read_numbers` (src/model/tools.ts) reads a metric with `dayValues` and
 * its streaks, and one of Spending or Income by currency (`flowValues`).
 */
import type { Currency, DayValuePeriod, DayValues, DayValuesSummary, Metric, Period } from "@hearth/shared";
import { addDays, dayNumber, monthEnd, monthsBetween, monthStart, weekStart } from "../days";
import type { Db } from "../db/database";
import { SEEN, type Looking } from "./seen";

/** The most periods one read gives: ten years of days. */
export const MAX_PERIODS = 3700;

/** The first day a day can be ("0000-01-01"): a metric's whole history is read from it. */
export const FIRST_DAY = "0000-01-01";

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
export function meets(value: number, target: number, better: Metric["better"]): boolean | null {
  if (better === "higher") return value >= target;
  if (better === "lower") return value <= target;
  return null;
}

/** How many of some days' values met a target per day, when the metric has one and one way is better; else null. */
function daysMetOf(values: readonly number[], metric: Pick<Metric, "better" | "target" | "targetPer">): number | null {
  const { target, better, targetPer } = metric;
  if (target === null || targetPer !== "day" || better === "neither") return null;
  return values.filter((day) => meets(rounded(day), target, better)).length;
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
    return {
      start,
      value,
      mean: rounded(mean),
      days: values.length,
      met: target === null || targetPer !== by ? null : meets(value, target, better),
      daysMet: daysMetOf(values, metric),
    };
  });
}

/**
 * Days added up whole, rounded as a period is: the mean of their values,
 * how many they are, and how many met a target per day (null without one).
 */
export function summaryOf(rows: readonly DayRow[], metric: Pick<Metric, "daily" | "better" | "target" | "targetPer">): DayValuesSummary {
  const values = rows.map((row) => dayValueOf(row, metric.daily));
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    average: values.length === 0 ? null : rounded(total / values.length),
    days: values.length,
    daysMet: daysMetOf(values, metric),
  };
}

/**
 * A metric's values from `from` to `to` by day, week or month, and the
 * days read added up whole, as the days route answers them; the route adds
 * the streak (./streaks.ts).
 */
export function dayValues(
  db: Db,
  metric: Pick<Metric, "id" | "daily" | "better" | "target" | "targetPer">,
  range: { spaceId: string; from: string; to: string; by: Period },
): Omit<DayValues, "streak"> {
  const { from, to } = rangeFor(range.by, range.from, range.to);
  const rows = dayRows(db, { spaceId: range.spaceId, metricId: metric.id, from, to });
  return { by: range.by, from, to, periods: periodsOf(rows, metric, range.by), summary: summaryOf(rows, metric) };
}

/**
 * Each day's balance of every account of a space the person sees whole, up
 * to `@to`: the value written last that day (a balance's day is its last,
 * `KINDS.balance.daily`), and whether that one was Money's, moved by its
 * entries (`money_ledger`), which Wealth's line does not draw a slope to or
 * from (src/wealth/worth.ts).
 */
export const BALANCE_DAYS = `WITH seen AS (${SEEN}),
newest AS (
  SELECT e.metric_id, e.day, e.value, e.source,
         row_number() OVER (PARTITION BY e.metric_id, e.day ORDER BY e.created_at DESC, e.id DESC) AS n
    FROM entries e
    JOIN metrics x ON x.space_id = e.space_id AND x.id = e.metric_id
   WHERE e.space_id = @spaceId AND x.kind = 'balance' AND e.day <= @to
     AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = e.space_id AND s.metric_id = e.metric_id AND s.detail = 'all')
)
SELECT metric_id AS metricId, day, value, source = 'money_ledger' AS moved
  FROM newest WHERE n = 1 ORDER BY metric_id, day`;

/** One account's balance at the end of a day. */
export type BalanceDay = { day: string; value: number; moved: boolean };

/** Each account's balances by day up to `to`, the oldest first, by account, for the accounts of a space the person sees. */
export function balanceDays(db: Db, looking: Looking & { to: string }): Map<string, BalanceDay[]> {
  const rows = db.prepare(BALANCE_DAYS).all(looking) as { metricId: string; day: string; value: number; moved: 0 | 1 }[];
  const days = new Map<string, BalanceDay[]>();
  for (const { metricId, day, value, moved } of rows) {
    const list = days.get(metricId) ?? [];
    list.push({ day, value, moved: moved === 1 });
    days.set(metricId, list);
  }
  return days;
}

/**
 * What the entries of the space's Spending and Income the person sees add
 * up to from `@from` to `@to`, by metric, currency and category (`tag`): a
 * sum, as a day of either adds up (`KINDS.spending.daily`). Money has no
 * phone of its own, so no source rule.
 */
export const FLOW_TOTALS = `WITH seen AS (${SEEN})
SELECT e.metric_id AS metricId, e.currency, e.tag AS category, sum(e.value) AS amount
  FROM entries e
  JOIN metrics x ON x.space_id = e.space_id AND x.id = e.metric_id
 WHERE e.space_id = @spaceId AND x.kind IN ('spending', 'income') AND e.day BETWEEN @from AND @to
   AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = e.space_id AND s.metric_id = e.metric_id AND s.detail = 'all')
 GROUP BY e.metric_id, e.currency, e.tag
 ORDER BY e.metric_id, e.currency, e.tag`;

/** One metric's entries in one currency and one category (null: none), added up. */
export type FlowTotal = { metricId: string; currency: Currency; category: string | null; amount: number };

/**
 * The totals of the space's Spending and Income the person sees, from
 * `from` to `to`. Every entry of either keeps its currency; one without
 * any, or with one Hearth does not keep, counts in US dollars, as an
 * unknown currency did in Money.
 */
export function flowTotals(db: Db, looking: Looking & { from: string; to: string }): FlowTotal[] {
  const rows = db.prepare(FLOW_TOTALS).all(looking) as { metricId: string; currency: string | null; category: string | null; amount: number }[];
  return rows.map((row) => ({ ...row, currency: row.currency === "CNY" ? "CNY" : "USD" }));
}

/**
 * Each day's entries of one metric of Spending or Income, added up by
 * currency and category (`tag`), the oldest first: a day of either holds
 * money in each currency it was spent or earned in, which no sum may join.
 * The caller has found the metric through `SEEN`.
 */
export const FLOW_DAYS = `SELECT e.day, e.currency, e.tag AS category, sum(e.value) AS amount
  FROM entries e
 WHERE e.space_id = @spaceId AND e.metric_id = @metricId AND e.day BETWEEN @from AND @to
 GROUP BY e.day, e.currency, e.tag
 ORDER BY e.day, e.currency, e.tag`;

/** An amount of money in one currency, in its cents or fen. */
export type CurrencyAmount = { currency: Currency; amount: number };

/** A period of a metric of Spending or Income: its first day, how many of its days have entries, and its totals by currency. */
export type FlowPeriod = { start: string; days: number; amounts: CurrencyAmount[] };

/** The days read of such a metric added up whole: how many have entries, the totals by currency, and by currency and category. */
export type FlowSummary = { days: number; amounts: CurrencyAmount[]; categories: (CurrencyAmount & { category: string | null })[] };

/** Totals by currency, the currencies in the order of their codes. */
function byCurrency(totals: ReadonlyMap<Currency, number>): CurrencyAmount[] {
  return [...totals].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * A metric of Spending or Income from `from` to `to` by day, week or month,
 * as `dayValues` reads any other, but kept apart by currency: an entry with
 * none, or one Hearth does not keep, counts in US dollars, as in
 * `flowTotals`. The range grows to whole weeks or months (`rangeFor`).
 */
export function flowValues(
  db: Db,
  metric: Pick<Metric, "id">,
  range: { spaceId: string; from: string; to: string; by: Period },
): { by: Period; from: string; to: string; periods: FlowPeriod[]; summary: FlowSummary } {
  const { from, to } = rangeFor(range.by, range.from, range.to);
  const rows = db.prepare(FLOW_DAYS).all({ spaceId: range.spaceId, metricId: metric.id, from, to }) as {
    day: string;
    currency: string | null;
    category: string | null;
    amount: number;
  }[];
  const startOf = range.by === "week" ? weekStart : range.by === "month" ? monthStart : (day: string) => day;
  const periods = new Map<string, { days: Set<string>; totals: Map<Currency, number> }>();
  const days = new Set<string>();
  const totals = new Map<Currency, number>();
  const categories = new Map<string, CurrencyAmount & { category: string | null }>();
  for (const row of rows) {
    const currency: Currency = row.currency === "CNY" ? "CNY" : "USD";
    const start = startOf(row.day);
    const period = periods.get(start) ?? { days: new Set<string>(), totals: new Map<Currency, number>() };
    period.days.add(row.day);
    period.totals.set(currency, (period.totals.get(currency) ?? 0) + row.amount);
    periods.set(start, period);
    days.add(row.day);
    totals.set(currency, (totals.get(currency) ?? 0) + row.amount);
    const key = JSON.stringify([currency, row.category]);
    const category = categories.get(key) ?? { currency, category: row.category, amount: 0 };
    category.amount += row.amount;
    categories.set(key, category);
  }
  return {
    by: range.by,
    from,
    to,
    periods: [...periods].map(([start, period]) => ({ start, days: period.days.size, amounts: byCurrency(period.totals) })),
    summary: {
      days: days.size,
      amounts: byCurrency(totals),
      categories: [...categories.values()].sort((a, b) => a.currency.localeCompare(b.currency) || b.amount - a.amount),
    },
  };
}
