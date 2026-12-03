/**
 * Streaks (docs/quantified.md, "Numbers", "Streaks and rest", step 10):
 * days in a row that met the target or, with none, that have a value;
 * weeks from Monday for a target per week, months for one per month; a rest
 * day neither breaks a streak nor counts in it, over a gap too; today
 * breaks nothing until it ends; a day logged later mends a run; nothing
 * after today counts. First the rule itself (`streakOf`), then through the
 * days route, in each person's own zone: across both changes of the clock
 * in California, and for two people on each side of the date line. Today's
 * tiles are in today.test.ts. Sample people and numbers only.
 */
import { dayValuesSchema, type Metric, type RestDay, type Streak } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../days";
import { KIM, LIN, SAM } from "../test-world";
import type { DayRow } from "./series";
import { restFor, streakOf, streakPer, type RestRun } from "./streaks";
import { numbersWorld, type NumbersWorld } from "./test-numbers";

type StreakMetric = Pick<Metric, "daily" | "better" | "target" | "targetPer">;

/** Days with one entry each, one a day from `first` on: a value, or null for a day with none. */
function days(first: string, values: readonly (number | null)[]): DayRow[] {
  return values.flatMap((value, index) => (value === null ? [] : [{ day: addDays(first, index), n: 1, total: value, mean: value, last: value }]));
}

/** Several runs of days, the oldest first. */
const history = (...parts: DayRow[][]) => parts.flat().sort((a, b) => a.day.localeCompare(b.day));

const streak = (per: Streak["per"], current: number, best: number): Streak => ({ per, current, best });

/** Sleep, in minutes, at least 7.5 hours a night. */
const sleep: StreakMetric = { daily: "sum", better: "higher", target: 450, targetPer: "day" };

describe("the rule", () => {
  it("counts the days in a row that met a target per day, the run going on and the longest", () => {
    // 1 to 9 December: met three times, missed on the 4th, met five times; today, the 10th, nothing yet.
    const december = days("2026-12-01", [480, 450, 500, 420, 460, 470, 480, 490, 455]);
    expect(streakOf(december, sleep, [], "2026-12-10")).toEqual(streak("day", 5, 5));
    // With 22 to 30 November met too, the longest run is those nine and 1 to 3 December.
    expect(streakOf(history(days("2026-11-22", Array<number>(9).fill(500)), december), sleep, [], "2026-12-10")).toEqual(streak("day", 5, 12));
    expect(streakOf([], sleep, [], "2026-12-10")).toEqual(streak("day", 0, 0));
  });

  it("breaks a run on a day with nothing logged, as on a day that missed", () => {
    expect(streakOf(days("2026-12-01", [500, 500, 500, null, 500, 500]), sleep, [], "2026-12-07")).toEqual(streak("day", 2, 3));
  });

  it("counts the days that have a value without a target, or where neither way is better", () => {
    const steps: StreakMetric = { daily: "sum", better: "higher", target: null, targetPer: "day" };
    expect(streakOf(days("2026-12-01", [10, 1, 5000, null, 3, 4]), steps, [], "2026-12-07")).toEqual(streak("day", 2, 3));
    // Weight with a target of 70 kg and neither way better: every day weighed counts, its target per week or not.
    const weight: StreakMetric = { daily: "last", better: "neither", target: 70, targetPer: "week" };
    expect(streakPer(weight)).toBe("day");
    expect(streakOf(days("2026-12-01", [72, 71, 69]), weight, [], "2026-12-03")).toEqual(streak("day", 3, 3));
  });

  it("breaks nothing today until it ends: nothing yet, or less than the target, leaves the run as it was", () => {
    const met = days("2026-12-01", [500, 500, 500]);
    expect(streakOf(met, sleep, [], "2026-12-04")).toEqual(streak("day", 3, 3));
    expect(streakOf(history(met, days("2026-12-04", [300])), sleep, [], "2026-12-04")).toEqual(streak("day", 3, 3));
    expect(streakOf(history(met, days("2026-12-04", [450])), sleep, [], "2026-12-04")).toEqual(streak("day", 4, 4));
    // Once the 4th is over with nothing, or with too little, the run is over.
    expect(streakOf(met, sleep, [], "2026-12-05")).toEqual(streak("day", 0, 3));
    expect(streakOf(history(met, days("2026-12-04", [300])), sleep, [], "2026-12-05")).toEqual(streak("day", 0, 3));
  });

  it("counts nothing after today: a day logged ahead neither counts nor mends", () => {
    // An entry may be a day after its writer's today.
    expect(streakOf(days("2026-12-01", [500, 500, 500, 500]), sleep, [], "2026-12-03")).toEqual(streak("day", 3, 3));
    expect(streakOf(days("2026-12-01", [500, null, 500]), sleep, [], "2026-12-02")).toEqual(streak("day", 1, 1));
  });

  it("is mended by a missed day logged later, since it is worked out at each read", () => {
    const gap = days("2026-12-01", [500, 500, null, 500, 500]);
    expect(streakOf(gap, sleep, [], "2026-12-06")).toEqual(streak("day", 2, 2));
    expect(streakOf(history(gap, days("2026-12-03", [460])), sleep, [], "2026-12-06")).toEqual(streak("day", 5, 5));
  });

  it("skips a rest day: it neither breaks a run nor counts in it, whatever was logged on it", () => {
    // Met 1 to 3 December, ill on the 4th and 5th with nothing logged, met 6 to 8; today the 9th.
    const ill: RestRun[] = [{ from: "2026-12-04", to: "2026-12-05" }];
    const quiet = days("2026-12-01", [500, 500, 500, null, null, 500, 500, 500]);
    expect(streakOf(quiet, sleep, [], "2026-12-09")).toEqual(streak("day", 3, 3));
    expect(streakOf(quiet, sleep, ill, "2026-12-09")).toEqual(streak("day", 6, 6));
    // Logged anyway: a night that met counts no more than one that missed.
    expect(streakOf(days("2026-12-01", [500, 500, 500, 500, 100, 500, 500, 500]), sleep, ill, "2026-12-09")).toEqual(streak("day", 6, 6));
    // A run of rest days alone is no streak.
    expect(streakOf([], sleep, ill, "2026-12-09")).toEqual(streak("day", 0, 0));
  });

  it("bridges a gap only where every day of it is a rest day, runs that touch or overlap making one", () => {
    const quiet = days("2026-12-01", [500, 500, 500, null, null, null, 500, 500]);
    expect(streakOf(quiet, sleep, [{ from: "2026-12-04", to: "2026-12-05" }], "2026-12-09")).toEqual(streak("day", 2, 3));
    const touching: RestRun[] = [
      { from: "2026-12-06", to: "2026-12-06" },
      { from: "2026-12-04", to: "2026-12-05" },
    ];
    expect(streakOf(quiet, sleep, touching, "2026-12-09")).toEqual(streak("day", 5, 5));
    const overlapping: RestRun[] = [
      { from: "2026-12-04", to: "2026-12-05" },
      { from: "2026-12-05", to: "2026-12-06" },
    ];
    expect(streakOf(quiet, sleep, overlapping, "2026-12-09")).toEqual(streak("day", 5, 5));
  });

  it("keeps a run going over rest days up to today, those after today changing nothing", () => {
    const met = days("2026-12-01", [500, 500, 500]);
    // Ill from the 4th into next week: yesterday, the 4th, breaks nothing.
    expect(streakOf(met, sleep, [{ from: "2026-12-04", to: "2026-12-20" }], "2026-12-05")).toEqual(streak("day", 3, 3));
    expect(streakOf(met, sleep, [], "2026-12-05")).toEqual(streak("day", 0, 3));
    expect(streakOf(met, sleep, [{ from: "2026-12-06", to: "2026-12-20" }], "2026-12-05")).toEqual(streak("day", 0, 3));
  });

  it("counts weeks from Monday for a target per week, judged by their days that are not rest days", () => {
    const exercise: StreakMetric = { daily: "sum", better: "higher", target: 150, targetPer: "week" };
    expect(streakPer(exercise)).toBe("week");
    const weeks = history(
      days("2026-11-16", [100, null, 60]), // the week of Monday 16 November: 160, met
      days("2026-11-23", [150]), // 23 November: 150, met
      days("2026-11-30", [90]), // 30 November: 90, missed
      days("2026-12-07", [100, 100]), // 7 December: 200, met
      days("2026-12-14", [20]), // this week, today Wednesday 16 December: 20 so far
    );
    expect(streakOf(weeks, exercise, [], "2026-12-16")).toEqual(streak("week", 1, 2));
    // A rest day in the week that missed: it breaks nothing.
    expect(streakOf(weeks, exercise, [{ from: "2026-12-02", to: "2026-12-02" }], "2026-12-16")).toEqual(streak("week", 3, 3));
    // This week, once met, counts; the week before it ends breaks nothing; a week over with nothing breaks.
    expect(streakOf(history(weeks, days("2026-12-15", [130])), exercise, [], "2026-12-16")).toEqual(streak("week", 2, 2));
    expect(streakOf(weeks, exercise, [], "2026-12-27")).toEqual(streak("week", 0, 2));

    // The week of 30 November met by its total, but with its Monday a rest day it is judged by Tuesday's 70 alone:
    // it no longer met, and holds a rest day, so it is skipped.
    const rested = history(days("2026-11-23", [150]), days("2026-11-30", [90, 70]), days("2026-12-07", [200]));
    expect(streakOf(rested, exercise, [], "2026-12-08")).toEqual(streak("week", 3, 3));
    expect(streakOf(rested, exercise, [{ from: "2026-11-30", to: "2026-11-30" }], "2026-12-08")).toEqual(streak("week", 2, 2));
    // A week holding a rest day that met by its other days counts.
    expect(streakOf(rested, exercise, [{ from: "2026-12-02", to: "2026-12-03" }], "2026-12-08")).toEqual(streak("week", 3, 3));
  });

  it("counts months for a target per month, the better way, and a week's mean where days are not a sum", () => {
    // At most 40 cups of coffee a month: August and September met, October missed, November met, December so far over.
    const coffee: StreakMetric = { daily: "sum", better: "lower", target: 40, targetPer: "month" };
    const months = history(days("2026-08-10", [35]), days("2026-09-10", [20, 10]), days("2026-10-10", [45]), days("2026-11-10", [38]), days("2026-12-01", [50]));
    expect(streakOf(months, coffee, [], "2026-12-16")).toEqual(streak("month", 1, 2));
    expect(streakOf(months, coffee, [{ from: "2026-10-30", to: "2026-11-02" }], "2026-12-16")).toEqual(streak("month", 3, 3));

    // A mood of at least 3.5 a week, as the mean of its days: 4 and 3 is 3.5, met; 4 and 2 is 3, missed.
    const mood: StreakMetric = { daily: "mean", better: "higher", target: 3.5, targetPer: "week" };
    expect(streakOf(history(days("2026-11-23", [4, 3]), days("2026-11-30", [4, 3]), days("2026-12-07", [4, 2])), mood, [], "2026-12-14")).toEqual(
      streak("week", 0, 2),
    );
  });

  it("takes the runs of rest days for the metric and those for every metric", () => {
    const run = (id: string, from: string, metricId: string | null): RestDay => ({ id, from, to: from, metricId, reason: null, createdAt: "2026-12-01T00:00:00.000Z" });
    const runs = [run("r-0000000001", "2026-12-01", null), run("r-0000000002", "2026-12-02", "k-sleep00001"), run("r-0000000003", "2026-12-03", "k-steps00001")];
    expect(restFor(runs, "k-sleep00001").map((each) => each.id)).toEqual(["r-0000000001", "r-0000000002"]);
    expect(restFor(runs, "k-other00001").map((each) => each.id)).toEqual(["r-0000000001"]);
  });
});

describe("through the days route, in each person's own zone", () => {
  let w: NumbersWorld;
  beforeEach(() => {
    w = numbersWorld();
  });

  /** The metric's streak as the days route gives it to `who`, whatever the days read. */
  async function streakFor(who: string, spaceId: string, metricId: string): Promise<Streak> {
    const response = await w.call(who, "GET", `/api/spaces/${spaceId}/metrics/${metricId}/days?from=2026-01-01&to=2026-01-01`);
    expect(response.status, await response.clone().text()).toBe(200);
    return dayValuesSchema.strict().parse(await response.json()).streak;
  }

  let keys = 0;
  /** Logs a value on each day from `first`, as `who`, at the clock's instant. */
  async function logDays(who: string, spaceId: string, metricId: string, first: string, values: readonly (number | null)[]) {
    for (const [index, value] of values.entries()) {
      keys += 1;
      if (value !== null) await w.log(who, spaceId, metricId, { key: `key-${keys}`, day: addDays(first, index), value });
    }
  }

  const restDays = async (who: string, body: object) => {
    const response = await w.call(who, "POST", "/api/me/rest-days", body);
    expect(response.status, await response.clone().text()).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };

  it("skips the person's rest days, for the metric or every one, at once, and is mended by a day logged later", async () => {
    await w.setZone(LIN, "Asia/Shanghai");
    // 12:00 on Wednesday 9 December in Shanghai.
    w.setNow("2026-12-09T04:00:00.000Z");
    const linsSleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450 });
    const linsSteps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    for (const metricId of [linsSleep, linsSteps]) await logDays(LIN, w.linsSpace, metricId, "2026-12-01", [500, 500, 500, null, null, 500, 500, 500]);
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 3, 3));

    // Rest days for her steps alone leave her sleep as it was; for every metric, both.
    const forSteps = await restDays(LIN, { from: "2026-12-04", to: "2026-12-05", metricId: linsSteps, reason: "travel" });
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 3, 3));
    expect(await streakFor(LIN, w.linsSpace, linsSteps)).toEqual(streak("day", 6, 6));
    const ill = await restDays(LIN, { from: "2026-12-04", to: "2026-12-05", reason: "ill" });
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 6, 6));
    for (const id of [forSteps, ill]) expect((await w.call(LIN, "DELETE", `/api/me/rest-days/${id}`)).status).toBe(204);
    expect(await streakFor(LIN, w.linsSpace, linsSteps)).toEqual(streak("day", 3, 3));

    // The two nights logged late mend the run; tomorrow's, which may be logged, does not count yet.
    await logDays(LIN, w.linsSpace, linsSleep, "2026-12-04", [460, 470]);
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 8, 8));
    await logDays(LIN, w.linsSpace, linsSleep, "2026-12-10", [480]);
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 8, 8));
    // Today, met, counts; the day logged ahead counts once it has come; a day over with nothing ends the run.
    await logDays(LIN, w.linsSpace, linsSleep, "2026-12-09", [450]);
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 9, 9));
    w.setNow("2026-12-10T04:00:00.000Z");
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 10, 10));
    w.setNow("2026-12-11T04:00:00.000Z");
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 10, 10));
    w.setNow("2026-12-12T04:00:00.000Z");
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 0, 10));
    expect(w.errors).toEqual([]);
  });

  it("gives a group's metric no rest days, the person's being in their own space alone", async () => {
    w.setNow("2026-12-09T04:00:00.000Z");
    const familySpending = await w.define(SAM, w.family, { kind: "spending" });
    const linsSpending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    for (const [spaceId, metricId] of [[w.family, familySpending], [w.linsSpace, linsSpending]] as const) {
      await logDays(LIN, spaceId, metricId, "2026-12-01", [1200, 800, 3500, null, null, 900, 4100, 2000]);
    }
    await restDays(LIN, { from: "2026-12-04", to: "2026-12-05" });
    expect(await streakFor(LIN, w.linsSpace, linsSpending)).toEqual(streak("day", 6, 6));
    expect(await streakFor(LIN, w.family, familySpending)).toEqual(streak("day", 3, 3));
    // Sam, who owns Family and has no rest days, reads it the same by his own today.
    expect(await streakFor(SAM, w.family, familySpending)).toEqual(streak("day", 3, 3));
  });

  it("follows the person's own today across both changes of the clock in California", async () => {
    await w.setZone(SAM, "America/Los_Angeles");
    // 13:00 on Sunday 8 March, the clocks gone forward at 02:00.
    w.setNow("2026-03-08T20:00:00.000Z");
    const springSteps = await w.define(SAM, w.samsSpace, { kind: "steps", target: 8000 });
    // Sunday 1 March to Saturday 7 March met; Sunday 8 March, when the clocks went forward, nothing.
    await logDays(SAM, w.samsSpace, springSteps, "2026-03-01", [9000, 9000, 9000, 9000, 9000, 9000, 9000]);
    // 23:30 on 8 March in Los Angeles, on summer time: still the 8th, which breaks nothing yet.
    w.setNow("2026-03-09T06:30:00.000Z");
    expect(await streakFor(SAM, w.samsSpace, springSteps)).toEqual(streak("day", 7, 7));
    // 00:30 on 9 March (it would still be the 8th, an hour behind, without summer time): the 8th is over, with nothing.
    w.setNow("2026-03-09T07:30:00.000Z");
    expect(await streakFor(SAM, w.samsSpace, springSteps)).toEqual(streak("day", 0, 7));

    // 12:00 on Sunday 1 November, the clocks gone back at 02:00.
    w.setNow("2026-11-01T20:00:00.000Z");
    const autumnSleep = await w.define(SAM, w.samsSpace, { kind: "sleep", target: 420 });
    // Sunday 25 October to Saturday 31 October met; Sunday 1 November, when the clocks went back, nothing yet.
    await logDays(SAM, w.samsSpace, autumnSleep, "2026-10-25", [450, 450, 450, 450, 450, 450, 450]);
    // 23:30 on 1 November in Los Angeles, back on standard time (00:30 on the 2nd, on summer time): still the 1st.
    w.setNow("2026-11-02T07:30:00.000Z");
    expect(await streakFor(SAM, w.samsSpace, autumnSleep)).toEqual(streak("day", 7, 7));
    w.setNow("2026-11-02T08:30:00.000Z");
    expect(await streakFor(SAM, w.samsSpace, autumnSleep)).toEqual(streak("day", 0, 7));
    expect(w.errors).toEqual([]);
  });

  it("counts each person's days on their own side of the date line, at one instant", async () => {
    await w.setZone(LIN, "Pacific/Kiritimati");
    await w.setZone(KIM, "Pacific/Pago_Pago");
    w.setNow("2026-11-29T22:00:00.000Z");
    const linsSleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450 });
    const kimsSleep = await w.define(KIM, w.kimsSpace, { kind: "sleep", target: 450 });
    // Both met their target from Monday 23 to Sunday 29 November.
    for (const [who, spaceId, metricId] of [[LIN, w.linsSpace, linsSleep], [KIM, w.kimsSpace, kimsSleep]] as const) {
      await logDays(who, spaceId, metricId, "2026-11-23", [480, 480, 480, 480, 480, 480, 480]);
    }
    // At 10:30 UTC on 1 December it is 00:30 on 2 December for Lin, 14 hours ahead,
    // and 23:30 on 30 November for Kim, 11 hours behind.
    w.setNow("2026-12-01T10:30:00.000Z");
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 0, 7));
    expect(await streakFor(KIM, w.kimsSpace, kimsSleep)).toEqual(streak("day", 7, 7));
    // Lin's 1 December logged late, her 30 November a rest day: her run goes on through her today.
    await logDays(LIN, w.linsSpace, linsSleep, "2026-12-01", [500]);
    await restDays(LIN, { from: "2026-11-30", to: "2026-11-30" });
    expect(await streakFor(LIN, w.linsSpace, linsSleep)).toEqual(streak("day", 8, 8));
    expect(w.errors).toEqual([]);
  });
});
