/**
 * The person's numbers as the stand-in server (./fixtures.ts) works them
 * out (docs/quantified.md, "Numbers" and "Routes", step 10): each day's
 * value from its entries, the metric's way; periods by day, week or month,
 * with their targets; streaks, which count the periods that met a target,
 * or the days with a value, and skip rest days and the current period;
 * Today in one answer, in the person's own zone; and a sample of numbers
 * for pages that should look lived in; and the file "Download my numbers"
 * gives (step 12). A plain copy of the server's src/numbers/series.ts,
 * streaks.ts, today.ts and your-data.ts, enough for the web app's pages to
 * be drawn and logged to: the server's own tests try the rules.
 */
import {
  KINDS,
  MAX_WEEK_LINES,
  METRIC_COLORS,
  NUMBERS_CSV_COLUMNS,
  WEALTH_KINDS,
  currencyOf,
  timeZoneOf,
  todaySchema,
  type DayValuePeriod,
  type DayValues,
  type Entry,
  type Metric,
  type MetricColor,
  type MetricKind,
  type Period,
  type RestDay,
  type Streak,
  type Today,
  type TodayTile,
  type User,
  type Wealth,
  type WeekLine,
} from "../packages/shared/src/index.ts";

const DAY_MS = 86_400_000;

/** A person's date at an instant in their zone, as the server works it out: "2026-12-03". */
export function dayIn(zone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
const dayOfNumber = (number: number) => new Date(number * DAY_MS).toISOString().slice(0, 10);

/** The day `count` days after `day` (before, when negative). */
export const addDays = (day: string, count: number) => dayOfNumber(dayNumber(day) + count);

/** Monday 0 to Sunday 6. */
const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
const weekStart = (day: string) => addDays(day, -weekdayOf(day));
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const monthEnd = (day: string) => {
  const first = new Date(`${monthStart(day)}T00:00:00Z`);
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};
const startOf = (day: string, by: Period) => (by === "week" ? weekStart(day) : by === "month" ? monthStart(day) : day);

/** The days read for periods `by` from `from` to `to`, grown to whole weeks or months, as the days route grows them. */
export function grown(by: Period, from: string, to: string): { from: string; to: string } {
  if (by === "week") return { from: weekStart(from), to: addDays(weekStart(to), 6) };
  if (by === "month") return { from: monthStart(from), to: monthEnd(to) };
  return { from, to };
}

/** One day with entries, added up every way. */
type DayRow = { day: string; total: number; mean: number; last: number };

/** The days from `from` to `to` that have entries, the oldest first. */
function dayRows(entries: readonly Entry[], from: string, to: string): DayRow[] {
  const byDay = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (entry.day < from || entry.day > to) continue;
    byDay.set(entry.day, [...(byDay.get(entry.day) ?? []), entry]);
  }
  return [...byDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, list]) => {
      const total = list.reduce((sum, entry) => sum + entry.value, 0);
      // The value written last that day.
      const newest = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]!;
      return { day, total, mean: total / list.length, last: newest.value };
    });
}

const rounded = (value: number) => Math.round(value * 1000) / 1000;
const valueOf = (row: DayRow, daily: Metric["daily"]) => (daily === "sum" ? row.total : daily === "mean" ? row.mean : row.last);

function meets(value: number, target: number, better: Metric["better"]): boolean | null {
  if (better === "higher") return value >= target;
  if (better === "lower") return value <= target;
  return null;
}

/** How many of some days' values met a target per day, when the metric has one and one way is better; else null. */
function daysMetOf(values: readonly number[], metric: Metric): number | null {
  const { target, better, targetPer } = metric;
  if (target === null || targetPer !== "day" || better === "neither") return null;
  return values.filter((value) => meets(rounded(value), target, better)).length;
}

/** The periods `by` that have a value: a day's own; a week's or a month's total where a day is a sum, else its days' mean. */
function periodsOf(rows: readonly DayRow[], metric: Metric, by: Period): DayValuePeriod[] {
  const groups = new Map<string, number[]>();
  for (const row of rows) groups.set(startOf(row.day, by), [...(groups.get(startOf(row.day, by)) ?? []), valueOf(row, metric.daily)]);
  return [...groups].map(([start, values]) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    const value = rounded(metric.daily === "sum" ? total : total / values.length);
    return {
      start,
      value,
      mean: rounded(total / values.length),
      days: values.length,
      met: metric.target === null || metric.targetPer !== by ? null : meets(value, metric.target, metric.better),
      daysMet: daysMetOf(values, metric),
    };
  });
}

/** The number of the period a day is in, so that the next period's is one more. */
function periodNumber(day: string, per: Period): number {
  if (per === "day") return dayNumber(day);
  // 1 January 1970, day 0, was a Thursday: its week's Monday was day -3.
  if (per === "week") return Math.floor((dayNumber(day) + 3) / 7);
  const [year, month] = day.split("-").map(Number) as [number, number];
  return year * 12 + month - 1;
}

/**
 * A metric's streaks up to `today`: the periods of its target that met it,
 * where one way is better, else the days with a value; a period is judged
 * by its days that are not rest days, and one that did not count is
 * skipped when it holds a rest day or is the current one, else it breaks
 * the run.
 */
function streakOf(rows: readonly DayRow[], metric: Metric, rest: readonly RestDay[], today: string): Streak {
  const per: Period = metric.target !== null && metric.better !== "neither" ? metric.targetPer : "day";
  const current = periodNumber(today, per);
  const restsOn = (day: string) => rest.some((run) => run.from <= day && day <= run.to);
  const resting = new Set<number>();
  for (const run of rest) {
    for (let day = run.from; day <= run.to && day <= today; day = addDays(day, 1)) resting.add(periodNumber(day, per));
  }
  const periods = new Map<number, number[]>();
  for (const row of rows) {
    if (row.day > today || restsOn(row.day)) continue;
    const number = periodNumber(row.day, per);
    periods.set(number, [...(periods.get(number) ?? []), valueOf(row, metric.daily)]);
  }
  const target = metric.better === "neither" ? null : metric.target;
  const counted = [...periods]
    .filter(([, values]) => {
      if (target === null) return true;
      const total = values.reduce((sum, value) => sum + value, 0);
      return meets(rounded(metric.daily === "sum" ? total : total / values.length), target, metric.better) === true;
    })
    .map(([number]) => number)
    .sort((a, b) => a - b);
  const skipped = (first: number, last: number) => {
    for (let number = first; number <= last; number += 1) if (!resting.has(number)) return false;
    return true;
  };
  let best = 0;
  let run = 0;
  let previous: number | null = null;
  for (const number of counted) {
    run = previous !== null && skipped(previous + 1, number - 1) ? run + 1 : 1;
    best = Math.max(best, run);
    previous = number;
  }
  return { per, current: previous !== null && skipped(previous + 1, current - 1) ? run : 0, best };
}

/** The runs of a person's rest days that are for a metric: those for it, and those for every metric. */
const restFor = (rest: readonly RestDay[], metricId: string) => rest.filter((run) => run.metricId === null || run.metricId === metricId);

/** GET .../metrics/:metricId/days, from a metric's entries, with the person's rest days for it (none for a group's). */
export function dayValuesOf(
  metric: Metric,
  entries: readonly Entry[],
  asked: { from: string; to: string; by: Period },
  rest: readonly RestDay[],
  today: string,
): DayValues {
  const { from, to } = grown(asked.by, asked.from, asked.to);
  const rows = dayRows(entries, from, to);
  const values = rows.map((row) => valueOf(row, metric.daily));
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    by: asked.by,
    from,
    to,
    periods: periodsOf(rows, metric, asked.by),
    summary: { average: values.length === 0 ? null : rounded(total / values.length), days: values.length, daysMet: daysMetOf(values, metric) },
    streak: streakOf(dayRows(entries, "0000-01-01", today), metric, restFor(rest, metric.id), today),
  };
}

const between = (rows: readonly DayRow[], from: string, to: string) => rows.filter((row) => row.day >= from && row.day <= to);

/**
 * GET /api/today, for the person: a tile for each open metric of their own
 * space but Wealth's kinds, "Not logged yet", their own net worth from the
 * space's Wealth (`wealth`, none where a test set none) and "This week".
 * Checked against the contract.
 */
export function todayOf(input: {
  user: User;
  spaceId: string;
  metrics: readonly Metric[];
  entries: Readonly<Record<string, readonly Entry[]>>;
  rest: readonly RestDay[];
  wealth: Wealth | undefined;
  at?: Date;
}): Today {
  const { user, spaceId, wealth } = input;
  const today = dayIn(timeZoneOf(user), input.at);
  const open = input.metrics.filter((metric) => metric.archivedAt === null && !(WEALTH_KINDS as readonly MetricKind[]).includes(metric.kind));
  const lines: WeekLine[] = [];
  const tiles = open.map((metric): TodayTile => {
    const rows = dayRows(input.entries[metric.id] ?? [], "0000-01-01", today);
    const latest = rows.at(-1);
    const monday = weekStart(today);
    const [week] = periodsOf(between(rows, monday, today), metric, "week");
    if (week) {
      const [lastWeek] = periodsOf(between(rows, addDays(monday, -7), addDays(monday, -1)), metric, "week");
      lines.push({ kind: "average", metricId: metric.id, mean: week.mean, lastWeek: lastWeek?.mean ?? null });
      if (week.daysMet !== null) lines.push({ kind: "onTarget", metricId: metric.id, daysMet: week.daysMet, days: week.days });
    }
    return {
      metric,
      value: latest?.day === today ? rounded(valueOf(latest, metric.daily)) : null,
      days: periodsOf(between(rows, addDays(today, -6), today), metric, "day"),
      period: metric.target === null ? null : (periodsOf(between(rows, startOf(today, metric.targetPer), today), metric, metric.targetPer)[0] ?? null),
      last: latest?.last ?? null,
      streak: streakOf(rows, metric, restFor(input.rest, metric.id), today),
    };
  });
  const currency = currencyOf(user);
  return todaySchema.parse({
    today,
    spaceId,
    tiles,
    notLogged: tiles.filter((tile) => tile.value === null).map((tile) => tile.metric.id),
    wealth: wealth
      ? { accounts: wealth.accounts.length, rate: wealth.rate, worth: wealth.worth, line: wealth.line }
      : { accounts: 0, rate: null, worth: { currency, assets: 0, debts: 0, total: 0, approximate: false }, line: { range: "3m", currency, points: [] } },
    thisWeek: lines.slice(0, MAX_WEEK_LINES),
  });
}

/** The colour fewest of some open metrics have, the kit's first among equals, as the server gives a new metric. */
export function freeColor(metrics: readonly Metric[]): MetricColor {
  const used = (color: MetricColor) => metrics.filter((metric) => metric.archivedAt === null && metric.color === color).length;
  return [...METRIC_COLORS].sort((a, b) => used(a) - used(b))[0] ?? "blue";
}

/** A metric of the person's own space as the server keeps one, with its kind's ways where nothing else is said. */
export function metricOf(id: string, kind: MetricKind, rest: Partial<Metric> = {}): Metric {
  const at = "2026-09-01T08:00:00.000Z";
  return {
    id,
    kind,
    name: null,
    unit: null,
    daily: KINDS[kind].daily ?? "sum",
    better: KINDS[kind].better,
    target: null,
    targetPer: "day",
    color: "blue",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  };
}

/** One entry logged by hand by `userId` on `day`, written at 08:00 that day (UTC) and `order` minutes after. */
export function entryOf(id: string, metricId: string, day: string, value: number, userId: string, order = 0): Entry {
  const at = new Date(Date.parse(`${day}T08:00:00Z`) + order * 60_000).toISOString();
  return { id, metricId, day, at: null, value, currency: null, tag: null, note: null, source: "hand", createdBy: userId, createdAt: at, updatedAt: at };
}

/** A sample of the person's own numbers, as `sampleNumbers` gives them. */
export type SampleNumbers = { metrics: Metric[]; entries: Record<string, Entry[]>; rest: RestDay[] };

/**
 * Two months of made-up numbers in the person's own space, to `today`:
 * sleep against 8 hours a night, steps against 8,000 a day, weight, cups of
 * water (a count of one's own, against 8 a day), and pages read, archived.
 * Sleep and water are logged today; steps and weight not yet. Rest days:
 * a week of travel a month ago, for every metric, and yesterday, ill, for
 * steps. The newest entry first, as the routes give them.
 */
export function sampleNumbers(today: string, userId = "user-1"): SampleNumbers {
  const sleep = metricOf("k-sample0101", "sleep", { target: 480, color: "purple", position: 0 });
  const steps = metricOf("k-sample0102", "steps", { target: 8000, color: "green", position: 1 });
  const weight = metricOf("k-sample0103", "weight", { color: "blue", position: 2 });
  const water = metricOf("k-sample0104", "own", { name: "Water", unit: "cups", target: 8, color: "teal", position: 3 });
  const reading = metricOf("k-sample0105", "own", {
    name: "Pages read",
    unit: "pages",
    color: "amber",
    position: 4,
    archivedAt: "2026-10-01T08:00:00.000Z",
  });
  const entries: Record<string, Entry[]> = { [sleep.id]: [], [steps.id]: [], [weight.id]: [], [water.id]: [], [reading.id]: [] };
  const add = (metric: Metric, back: number, value: number, order = 0) => {
    const day = addDays(today, -back);
    entries[metric.id]!.push(entryOf(`e-${metric.id.slice(-4)}${back}x${order}`, metric.id, day, value, userId, order));
  };
  for (let back = 0; back < 60; back += 1) {
    // Now and then a night or a day goes unlogged; the last five days' steps all met their target.
    if (back % 13 !== 6) add(sleep, back, 450 + ((back * 37) % 70));
    if (back > 0 && back <= 5) add(steps, back, 8400 + back * 250);
    else if (back > 5 && back % 9 !== 4) add(steps, back, 5200 + ((back * 2741) % 7300));
    if (back > 0 && back % 3 === 1) add(weight, back, Math.round((71.2 + back * 0.02 + ((back * 7) % 5) * 0.1) * 10) / 10);
    if (back === 0) for (let cup = 0; cup < 3; cup += 1) add(water, back, 1, cup);
    else add(water, back, 5 + ((back * 3) % 5));
    if (back > 40) add(reading, back, 10 + ((back * 11) % 30));
  }
  for (const list of Object.values(entries)) list.sort((a, b) => b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt));
  const rest: RestDay[] = [
    { id: "r-sample0001", from: addDays(today, -1), to: addDays(today, -1), metricId: steps.id, reason: "ill", createdAt: `${addDays(today, -1)}T20:00:00.000Z` },
    { id: "r-sample0002", from: addDays(today, -34), to: addDays(today, -28), metricId: null, reason: "travel", createdAt: `${addDays(today, -40)}T20:00:00.000Z` },
  ];
  return { metrics: [sleep, steps, weight, water, reading], entries, rest };
}

/** Days, times and IDs compared as SQLite compares them, character by character by code: the file's order. */
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * "Download my numbers" (step 12) as the server writes it: a byte order
 * mark and the line of columns (`NUMBERS_CSV_COLUMNS`), then every entry of
 * these metrics, the oldest day first, then as written, one line each, as
 * RFC 4180 writes them; money in its currency's own units, with two
 * decimals; a "'" before words a spreadsheet would run as a formula.
 */
export function numbersFileOf(metrics: readonly Metric[], entries: Readonly<Record<string, readonly Entry[]>>): string {
  const field = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  const line = (fields: readonly string[]) => `${fields.map(field).join(",")}\r\n`;
  const words = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);
  const money = (cents: number) => {
    const whole = Math.round(Math.abs(cents));
    return `${cents < 0 && whole > 0 ? "-" : ""}${Math.floor(whole / 100)}.${String(whole % 100).padStart(2, "0")}`;
  };
  const rows = metrics
    .flatMap((metric) => (entries[metric.id] ?? []).map((entry) => ({ metric, entry })))
    .sort((a, b) => byCode(a.entry.day, b.entry.day) || byCode(a.entry.createdAt, b.entry.createdAt) || byCode(a.entry.id, b.entry.id));
  const lines = rows.map(({ metric, entry }) => {
    const isMoney = metric.kind === "spending" || metric.kind === "income" || metric.kind === "balance";
    const unit = isMoney ? (entry.currency ?? "") : metric.kind === "own" ? (metric.unit ?? "") : (KINDS[metric.kind].stored ?? "");
    const fields: Record<(typeof NUMBERS_CSV_COLUMNS)[number], string> = {
      day: entry.day,
      time: entry.at ?? "",
      metric: words(metric.name ?? ""),
      kind: metric.kind,
      value: isMoney ? money(entry.value) : String(entry.value),
      unit: words(unit),
      category: words(entry.tag ?? ""),
      note: words(entry.note ?? ""),
      source: entry.source,
      created_at: entry.createdAt,
      updated_at: entry.updatedAt,
      entry_id: entry.id,
      metric_id: metric.id,
    };
    return line(NUMBERS_CSV_COLUMNS.map((column) => fields[column]));
  });
  return `\uFEFF${line(NUMBERS_CSV_COLUMNS)}${lines.join("")}`;
}
