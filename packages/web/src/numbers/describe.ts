/**
 * The words around a metric's numbers, in the reader's language and units
 * (docs/quantified.md, "Charts and colours" and "Pages"): its name, how its
 * values are shown, a chart's title, the sentence that says what a chart
 * shows, and the words of its table. Plain functions, for the sheet and for
 * the pages that draw the charts (Today and Trends, step 10).
 */
import type { Locale, Metric, MetricKind, Period, User } from "@hearth/shared";
import { joinSentences, type PlainMessageKey, type Translate } from "../i18n";
import { formatDayOf, formatShortDay } from "../wealth/money";
import type { ChartLabels, ChartTarget } from "./chart";
import { formatShown, shownUnitOf, toShown, type NumberKind, type ShownUnit } from "./units";

/** Every kind's name, in both languages (docs/quantified.md, "Concepts"). */
export const KIND_NAMES: Readonly<Record<MetricKind, PlainMessageKey>> = {
  sleep: "kind.sleep",
  steps: "kind.steps",
  weight: "kind.weight",
  workout: "kind.workout",
  mood: "kind.mood",
  focus: "kind.focus",
  study: "kind.study",
  active_energy: "kind.active_energy",
  exercise: "kind.exercise",
  distance: "kind.distance",
  resting_heart_rate: "kind.resting_heart_rate",
  heart_rate_variability: "kind.heart_rate_variability",
  mindful_minutes: "kind.mindful_minutes",
  spending: "kind.spending",
  income: "kind.income",
  balance: "kind.balance",
  own: "kind.own",
};

/** A metric's name: the person's own words, never translated, else its kind's in the reader's language. */
export function metricName(metric: Pick<Metric, "kind" | "name">, t: Translate): string {
  const name = metric.name?.trim() ?? "";
  return name !== "" ? name : t(KIND_NAMES[metric.kind]);
}

/** How a metric's values are shown to a person: the unit, a stored value in it, and a shown value written with it. */
export type ShownValues = {
  unit: ShownUnit;
  shown: (stored: number) => number;
  format: (shown: number) => string;
};

export function shownValues(
  metric: Pick<Metric, "unit"> & { kind: NumberKind },
  user: Pick<User, "units" | "jin">,
  t: Translate,
  locale: Locale,
): ShownValues {
  const unit = shownUnitOf(metric.kind, user);
  return {
    unit,
    shown: (stored) => toShown(stored, unit),
    format: (shown) => formatShown(shown, unit, t, locale, metric.unit),
  };
}

const VALUES_BY: Readonly<Record<Period, PlainMessageKey>> = { day: "chart.valuesByDay", week: "chart.valuesByWeek", month: "chart.valuesByMonth" };
const PERIOD_NAMES: Readonly<Record<Period, PlainMessageKey>> = { day: "chart.day", week: "chart.week", month: "chart.month" };
const TITLES = { day: "chart.title", week: "chart.titleWeeks", month: "chart.titleMonths", dots: "chart.titleDays" } as const;
const MET = { day: "chart.metDays", week: "chart.metWeeks", month: "chart.metMonths" } as const;
const TARGETS = { higher: "chart.targetHigher", lower: "chart.targetLower", neither: "chart.targetNeither" } as const;

/** The words of a chart's table of values by day, week or month: "Values by day", "Day", the metric's name, "On target". */
export function chartLabels(by: Period, value: string, t: Translate): ChartLabels {
  return {
    values: t(VALUES_BY[by]),
    period: t(PERIOD_NAMES[by]),
    value,
    met: { header: t("chart.onTarget"), yes: t("chart.yes"), no: t("chart.no") },
  };
}

/** A chart's title, with its span: "Sleep from Nov 4, 2026 to Dec 3, 2026"; by week, by month, or a year of dots ("Days of Sleep from …"). */
export function chartTitle(name: string, span: { from: string; to: string }, by: Period | "dots", t: Translate, locale: Locale): string {
  return t(TITLES[by], { name, from: formatDayOf(span.from, locale), to: formatDayOf(span.to, locale) });
}

/** A week as a chart writes it: "Week of Nov 30" / "11月30日起的一周". */
export function formatWeek(start: string, t: Translate, locale: Locale): string {
  return t("chart.weekOf", { day: formatShortDay(start, locale) });
}

/**
 * What a chart of values shows, in sentences, for whoever cannot see it:
 * its lowest, highest and latest value, its target, and how many of its
 * days, weeks or months met it.
 */
export function chartSummary(
  points: ReadonlyArray<{ value: number; met?: boolean | null }>,
  how: { by: Period; target: ChartTarget | null; format: (value: number) => string },
  t: Translate,
  locale: Locale,
): string {
  const values = points.map((point) => point.value);
  const latest = values[values.length - 1];
  if (latest === undefined) return t("chart.empty");
  const sentences = [t("chart.summary", { min: how.format(Math.min(...values)), max: how.format(Math.max(...values)), last: how.format(latest) })];
  if (how.target) sentences.push(t(TARGETS[how.target.better], { target: how.format(how.target.value) }));
  const judged = points.filter((point) => point.met != null);
  if (judged.length > 0) sentences.push(t(MET[how.by], { met: judged.filter((point) => point.met).length, count: judged.length }));
  return joinSentences(sentences, locale);
}

/** What a year of dots shows: how many days have a value, and how many of those met a target. */
export function dotsSummary(days: ReadonlyArray<{ met: boolean | null }>, t: Translate, locale: Locale): string {
  if (days.length === 0) return t("chart.empty");
  const sentences = [t("chart.valueDays", { count: days.length })];
  const judged = days.filter((day) => day.met !== null);
  if (judged.length > 0) sentences.push(t("chart.metDays", { met: judged.filter((day) => day.met).length, count: judged.length }));
  return joinSentences(sentences, locale);
}
