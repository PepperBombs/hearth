/**
 * The words of Today's tiles and of "This week" (./today-text.ts): a streak
 * only while there is one; a target per week or month alone before anything
 * is logged in it; a week against the last, "the same" when the difference
 * rounds to nothing as written; and days on target, one day in its own words.
 */
import type { Metric, TodayTile, WeekLine } from "@hearth/shared";
import { describe, expect, it } from "vitest";
import { createTranslator } from "../i18n";
import { streakText, targetText, weekTexts } from "./today-text";
import type { NumberMetric } from "./units";

const en = createTranslator("en");
const zh = createTranslator("zh");
const person = { units: "metric", jin: false } as const;

function metricOf(id: string, kind: NumberMetric["kind"], rest: Partial<Metric> = {}): NumberMetric {
  return {
    id,
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: "higher",
    target: null,
    targetPer: "day",
    color: "blue",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2026-11-01T08:00:00.000Z",
    updatedAt: "2026-11-01T08:00:00.000Z",
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  } as NumberMetric;
}

const SLEEP = metricOf("k-sleep00001", "sleep", { target: 480 });
const STEPS = metricOf("k-steps00001", "steps", { target: 70_000, targetPer: "week" });
const STUDY = metricOf("k-study00001", "study", { target: 1200, targetPer: "month" });
const WEIGHT = metricOf("k-weight0001", "weight", { daily: "last", better: "neither" });

function tileOf(metric: NumberMetric, rest: Partial<Omit<TodayTile, "metric">> = {}): TodayTile & { metric: NumberMetric } {
  return { metric, value: null, days: [], period: null, last: null, streak: { per: metric.targetPer, current: 0, best: 0 }, ...rest };
}

const metrics = new Map([SLEEP, STEPS, STUDY, WEIGHT].map((metric) => [metric.id, metric]));
const average = (metric: NumberMetric, mean: number, lastWeek: number | null): WeekLine => ({ kind: "average", metricId: metric.id, mean, lastWeek });

describe("a tile's words", () => {
  it("say a streak only while there is one, in days, weeks or months", () => {
    expect(streakText({ per: "day", current: 0, best: 9 }, en)).toBeNull();
    expect(streakText({ per: "day", current: 5, best: 9 }, en)).toBe("5-day streak");
    expect(streakText({ per: "week", current: 2, best: 6 }, en)).toBe("2-week streak");
    expect(streakText({ per: "month", current: 3, best: 3 }, zh)).toBe("连续 3 个月");
  });

  it("say a target per week or month alone before anything is logged in it, and how far it has come after", () => {
    expect(targetText(tileOf(SLEEP), person, en, "en")).toBe("Target 8 h a day");
    expect(targetText(tileOf(STEPS), person, en, "en")).toBe("Target 70,000 steps a week");
    expect(targetText(tileOf(STUDY), person, en, "en")).toBe("Target 1,200 min a month");
    const period = { start: "2026-11-30", value: 30_000, mean: 7500, days: 4, met: false, daysMet: null };
    expect(targetText(tileOf(STEPS, { period }), person, en, "en")).toBe("30,000 steps of 70,000 steps this week");
    expect(targetText(tileOf(STUDY, { period: { ...period, start: "2026-12-01", value: 300 } }), person, zh, "zh")).toBe("本月 300 分钟，目标 1,200 分钟");
    expect(targetText(tileOf(WEIGHT), person, en, "en")).toBeNull();
  });
});

describe("This week", () => {
  it("says a week against the last: more, less, or the same when the difference rounds to nothing as written", () => {
    const lines = (mean: number, lastWeek: number) => weekTexts([average(SLEEP, mean, lastWeek)], metrics, person, en, "en").map((text) => text.average);
    expect(lines(492, 468)).toEqual(["Sleep: 8.2 h a night, 0.4 h more than last week"]);
    expect(lines(468, 492)).toEqual(["Sleep: 7.8 h a night, 0.4 h less than last week"]);
    // Two minutes is written 0.03 h; a tenth of one, 0.002 h, is written 0.
    expect(lines(492, 490)).toEqual(["Sleep: 8.2 h a night, 0.03 h more than last week"]);
    expect(lines(492, 491.9)).toEqual(["Sleep: 8.2 h a night, the same as last week"]);
    expect(weekTexts([average(SLEEP, 492, 491.9)], metrics, person, zh, "zh").map((text) => text.average)).toEqual(["睡眠：每晚 8.2 小时，和上周一样"]);
  });

  it("counts the days on target, one day in its own words, under its metric's average", () => {
    const onTarget = (daysMet: number, days: number): WeekLine => ({ kind: "onTarget", metricId: SLEEP.id, daysMet, days });
    expect(weekTexts([average(SLEEP, 492, null), onTarget(1, 1)], metrics, person, en, "en")).toEqual([
      { metricId: SLEEP.id, average: "Sleep: 8.2 h a night", onTarget: "On target 1 of 1 day" },
    ]);
    expect(weekTexts([onTarget(5, 7)], metrics, person, en, "en")).toEqual([{ metricId: SLEEP.id, average: null, onTarget: "On target 5 of 7 days" }]);
    expect(weekTexts([onTarget(0, 1)], metrics, person, zh, "zh")[0]?.onTarget).toBe("1 天中有 0 天达标");
  });

  it("leaves out a line of a metric the tiles do not hold", () => {
    const gone = metricOf("k-gone000001", "steps");
    expect(weekTexts([average(gone, 7000, null), average(STEPS, 7500, null)], metrics, person, en, "en")).toEqual([
      { metricId: STEPS.id, average: "Steps: 7,500 steps a day", onTarget: null },
    ]);
  });
});
