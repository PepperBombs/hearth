/**
 * The words of Today (docs/quantified.md, "Pages", step 10) in the reader's
 * language and units: a tile's target, its streak and its last value, and
 * the lines of "This week" ("Sleep: 6.9 h a night, 0.4 h less than last
 * week", "On target 5 of 7 days"). Plain functions, for the page and its
 * tests.
 */
import type { Locale, Streak, TodayTile, User, WeekLine } from "@hearth/shared";
import { joinClauses, type Translate } from "../i18n";
import { metricName, shownValues } from "./describe";
import { formatNumber, type NumberMetric } from "./units";

const STREAKS = { day: "today.streakDays", week: "today.streakWeeks", month: "today.streakMonths" } as const;

/** A tile's streak, "5-day streak" / "连续 5 天"; null while there is none. */
export function streakText(streak: Streak, t: Translate): string | null {
  return streak.current > 0 ? t(STREAKS[streak.per], { count: streak.current }) : null;
}

/**
 * What a tile says of its target: "Target 8 h a day" for a target per day,
 * whose today is the tile's value; for one per week or month, how far its
 * period has come, "52,000 steps of 70,000 steps this week", or its target
 * alone before anything is logged in it. Null without a target.
 */
export function targetText(tile: TodayTile & { metric: NumberMetric }, user: Pick<User, "units" | "jin">, t: Translate, locale: Locale): string | null {
  const { metric, period } = tile;
  if (metric.target === null) return null;
  const values = shownValues(metric, user, t, locale);
  const target = values.format(values.shown(metric.target));
  if (metric.targetPer === "day") return t("today.targetDay", { target });
  if (period === null) return t(metric.targetPer === "week" ? "today.targetWeek" : "today.targetMonth", { target });
  const value = values.format(values.shown(period.value));
  return t(metric.targetPer === "week" ? "today.progressWeek" : "today.progressMonth", { value, target });
}

/** One metric's lines of "This week": its average against last week's, and its days on target where its target is per day. */
export type WeekText = { metricId: string; average: string | null; onTarget: string | null };

/**
 * The lines of "This week", one item for each metric in the order the
 * server gave them, its "onTarget" line under its "average" one. A night
 * for sleep, a day for a kind whose days add up, on average for any other;
 * the difference from last week in the metric's units, "the same" when it
 * rounds to nothing as written. A line of a metric the tiles do not hold is
 * left out.
 */
export function weekTexts(
  lines: readonly WeekLine[],
  metrics: ReadonlyMap<string, NumberMetric>,
  user: Pick<User, "units" | "jin">,
  t: Translate,
  locale: Locale,
): WeekText[] {
  const texts: WeekText[] = [];
  for (const line of lines) {
    const metric = metrics.get(line.metricId);
    if (!metric) continue;
    let text = texts.find((candidate) => candidate.metricId === line.metricId);
    if (!text) {
      text = { metricId: line.metricId, average: null, onTarget: null };
      texts.push(text);
    }
    if (line.kind === "onTarget") {
      text.onTarget = line.days === 1 ? t("today.weekOnTargetOne", { met: line.daysMet }) : t("today.weekOnTarget", { met: line.daysMet, count: line.days });
      continue;
    }
    const values = shownValues(metric, user, t, locale);
    const name = metricName(metric, t);
    const mean = values.shown(line.mean);
    const key = metric.kind === "sleep" ? "today.weekNight" : metric.daily === "sum" ? "today.weekDay" : "today.weekAverage";
    const head = t(key, { name, value: values.format(mean) });
    if (line.lastWeek === null) {
      text.average = head;
      continue;
    }
    const difference = Math.abs(mean - values.shown(line.lastWeek));
    // A mood's difference is a number of points, not "0.2 of 5".
    const size = values.unit === "score" ? formatNumber(difference, values.unit, locale) : values.format(difference);
    const same = formatNumber(difference, values.unit, locale) === "0";
    const compared = same ? t("today.weekSame") : t(mean > values.shown(line.lastWeek) ? "today.weekMore" : "today.weekLess", { value: size });
    text.average = joinClauses([head, compared], locale);
  }
  return texts;
}
