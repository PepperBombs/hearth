/**
 * Today (docs/quantified.md, "Pages"): each person's day in one answer, for
 * slow networks, worked out when read, in their own zone and their own
 * space alone, through `SEEN` (./seen.ts) and ./series.ts:
 *
 * - A tile for each open metric of their own space but Wealth's kinds
 *   (accounts are "Net worth", Spending and Income Wealth's page): today's
 *   value, the last seven days, the current period of its target, the
 *   value logged last, and the streak (./streaks.ts, with their rest days).
 * - "Not logged yet": the tiles with nothing logged today.
 * - Their own net worth with its line over three months, as Wealth's page
 *   gives it (src/wealth/net-worth.ts).
 * - "This week", Monday to today: for each tile with a value this week,
 *   its daily mean against last week's, then its days on a target per day;
 *   three lines at most, in the tiles' order. No model is asked.
 */
import {
  MAX_WEEK_LINES,
  timeZoneOf,
  WEALTH_KINDS,
  type Metric,
  type Period,
  type Today,
  type TodayTile,
  type User,
  type WealthRange,
  type WeekLine,
} from "@hearth/shared";
import { addDays, localTime, monthStart, weekStart } from "../days";
import type { Db } from "../db/database";
import { personalSpaceOf } from "../db/people";
import { netWorth } from "../wealth/net-worth";
import { dayRows, dayValueOf, FIRST_DAY, periodsOf, rounded, type DayRow } from "./series";
import { seenMetrics } from "./seen";
import { listRestDays } from "./store";
import { restFor, streakOf, type RestRun } from "./streaks";

/** The range of net worth's line on Today. */
const WORTH_RANGE: WealthRange = "3m";

/** The days of `rows` from `from` to `to`, both included. */
const between = (rows: readonly DayRow[], from: string, to: string) => rows.filter((row) => row.day >= from && row.day <= to);

/** The first day of the period of a target per day, week or month that `today` is in. */
function periodStart(per: Period, today: string): string {
  return per === "week" ? weekStart(today) : per === "month" ? monthStart(today) : today;
}

/** A metric's tile, from its days up to today, the oldest first, and the runs of rest days that are its person's for it. */
function tileOf(metric: Metric, rows: readonly DayRow[], rest: readonly RestRun[], today: string): TodayTile {
  const latest = rows.at(-1);
  return {
    metric,
    value: latest?.day === today ? rounded(dayValueOf(latest, metric.daily)) : null,
    days: periodsOf(between(rows, addDays(today, -6), today), metric, "day"),
    period:
      metric.target === null ? null : (periodsOf(between(rows, periodStart(metric.targetPer, today), today), metric, metric.targetPer)[0] ?? null),
    last: latest?.last ?? null,
    streak: streakOf(rows, metric, rest, today),
  };
}

/** A tile's lines of "This week": its daily mean against last week's, then its days on a target per day; none without a value this week. */
function weekLines(metric: Metric, rows: readonly DayRow[], today: string): WeekLine[] {
  const monday = weekStart(today);
  const [week] = periodsOf(between(rows, monday, today), metric, "week");
  if (!week) return [];
  const [lastWeek] = periodsOf(between(rows, addDays(monday, -7), addDays(monday, -1)), metric, "week");
  const lines: WeekLine[] = [{ kind: "average", metricId: metric.id, mean: week.mean, lastWeek: lastWeek?.mean ?? null }];
  if (week.daysMet !== null) lines.push({ kind: "onTarget", metricId: metric.id, daysMet: week.daysMet, days: week.days });
  return lines;
}

/** Today for a person at an instant. The caller holds a transaction, so that it is all read at one moment. */
export function readToday(db: Db, user: User, instant: Date): Today {
  const today = localTime(timeZoneOf(user), instant).day;
  const spaceId = personalSpaceOf(db, user.id);
  if (spaceId === null) throw new Error("A person on the server has no space of their own.");
  const seen = seenMetrics(db, { viewer: user.id, spaceId });
  const restDays = listRestDays(db, { spaceId, userId: user.id });
  const tiles = seen
    .filter((metric) => metric.archivedAt === null && !(WEALTH_KINDS as readonly string[]).includes(metric.kind))
    .map((metric) => {
      // The metric's whole history up to today, which its streak is counted over.
      const rows = dayRows(db, { spaceId, metricId: metric.id, from: FIRST_DAY, to: today });
      return { tile: tileOf(metric, rows, restFor(restDays, metric.id), today), lines: weekLines(metric, rows, today) };
    });
  const accounts = seen.filter((metric) => metric.kind === "balance");
  const { rate, worth, line } = netWorth(db, { user, spaceId, accounts, today, range: WORTH_RANGE });
  return {
    today,
    spaceId,
    tiles: tiles.map(({ tile }) => tile),
    notLogged: tiles.filter(({ tile }) => tile.value === null).map(({ tile }) => tile.metric.id),
    wealth: { accounts: accounts.length, rate, worth, line },
    thisWeek: tiles.flatMap(({ lines }) => lines).slice(0, MAX_WEEK_LINES),
  };
}
