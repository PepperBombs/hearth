/**
 * A metric's values by day, week and month (docs/quantified.md, "Numbers"
 * and "Data model", step 5), through `GET .../days`: a day added up the
 * metric's way, its sum, its mean or the value written last (70.0, 71.5
 * and 69.0 kg give 69.0); a day the phone sent counted by its entries
 * alone; weeks from Monday and months from the 1st, read whole; targets
 * met; the days read added up whole ("Average", "On target", step 10);
 * and five years of sample entries read in one request, with the metric's
 * streaks over them. The streaks' rule, with rest days, is in
 * streaks.test.ts. Then Spending and Income as the chat's `read_numbers`
 * reads them (`flowValues`, step 13): by currency, never joined. Sample
 * people and numbers only.
 */
import { dayValuesSchema, type DayValues } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, dayNumber } from "../days";
import { LIN, SAM } from "../test-world";
import { DAY_VALUES, FLOW_DAYS, flowValues, MAX_PERIODS } from "./series";
import { expectRefusal, numbersWorld, type NumbersWorld } from "./test-numbers";

let w: NumbersWorld;

beforeEach(() => {
  w = numbersWorld();
});

/** One request for a metric's values, checked against the contract. */
async function daysOf(metricId: string, query: string, who = LIN, spaceId = w.linsSpace): Promise<DayValues> {
  const response = await w.call(who, "GET", `/api/spaces/${spaceId}/metrics/${metricId}/days?${query}`);
  expect(response.status, await response.clone().text()).toBe(200);
  return dayValuesSchema.strict().parse(await response.json());
}

/** The periods as [start, value]. */
const values = (answer: DayValues) => answer.periods.map((period) => [period.start, period.value]);

let keys = 0;
/** Logs values by hand, each written a minute after the one before, from 20 December 2026, a day after every day logged here. */
async function logAll(metricId: string, logs: readonly (readonly [string, number])[]) {
  for (const [day, value] of logs) {
    keys += 1;
    w.setNow(new Date(Date.parse("2026-12-20T04:00:00.000Z") + keys * 60_000).toISOString());
    await w.log(LIN, w.linsSpace, metricId, { key: `key-${keys}`, day, value });
  }
}

/** Writes an entry as Apple Health will send it (phase 2), which no route writes yet. */
function fromPhone(metricId: string, day: string, value: number) {
  keys += 1;
  w.db
    .prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'apple_health', ?, ?, ?)`,
    )
    .run(w.linsSpace, `e-phone${String(keys).padStart(5, "0")}`, metricId, w.lin.id, day, value, `phone-${keys}`, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
}

describe("a day's value", () => {
  it("adds up a day's entries the metric's way: their sum, their mean, or the value written last", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const mood = await w.define(LIN, w.linsSpace, { kind: "mood" });
    const weight = await w.define(LIN, w.linsSpace, { kind: "weight" });
    await logAll(sleep, [["2026-12-01", 420], ["2026-12-01", 45], ["2026-11-30", 400]]);
    await logAll(mood, [["2026-12-01", 4], ["2026-12-01", 2], ["2026-12-01", 5]]);
    // Written in this order: 70.0, 71.5, then 69.0, which is neither the most nor the least.
    await logAll(weight, [["2026-12-01", 70.0], ["2026-12-01", 71.5], ["2026-12-01", 69.0], ["2026-11-30", 72.0]]);

    const query = "from=2026-11-30&to=2026-12-01";
    expect(values(await daysOf(sleep, query))).toEqual([["2026-11-30", 400], ["2026-12-01", 465]]);
    expect(values(await daysOf(mood, query))).toEqual([["2026-12-01", 3.667]]);
    expect(values(await daysOf(weight, query))).toEqual([["2026-11-30", 72], ["2026-12-01", 69]]);

    // A change to an entry written first does not make it the last written.
    const first = (w.db.prepare("SELECT id FROM entries WHERE metric_id = ? AND value = 70").get(weight) as { id: string }).id;
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/entries/${first}`, { value: 68.5 })).status).toBe(200);
    expect(values(await daysOf(weight, query))).toEqual([["2026-11-30", 72], ["2026-12-01", 69]]);
  });

  it("counts a day the phone sent by the phone's entries alone, so that the phone and the hand never add up twice", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    await logAll(steps, [["2026-11-30", 3000], ["2026-12-01", 2000], ["2026-12-01", 1500]]);
    fromPhone(steps, "2026-12-01", 8000);
    fromPhone(steps, "2026-12-01", 1200);
    expect(values(await daysOf(steps, "from=2026-11-30&to=2026-12-01"))).toEqual([["2026-11-30", 3000], ["2026-12-01", 9200]]);
  });

  it("gives only the days with a value, the oldest first, between the days asked, both included", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    await logAll(sleep, [["2026-11-27", 400], ["2026-11-29", 410], ["2026-12-01", 420], ["2026-12-02", 430]]);
    const answer = await daysOf(sleep, "from=2026-11-28&to=2026-12-01");
    expect(answer).toMatchObject({ by: "day", from: "2026-11-28", to: "2026-12-01" });
    expect(values(answer)).toEqual([["2026-11-29", 410], ["2026-12-01", 420]]);
    expect(answer.periods.map((period) => [period.mean, period.days])).toEqual([[410, 1], [420, 1]]);
  });

  it("rounds to a thousandth of the stored unit, so that 0.7 + 0.1 km meets a target of 0.8 km", async () => {
    const distance = await w.define(LIN, w.linsSpace, { kind: "distance", target: 0.8 });
    await logAll(distance, [["2026-12-01", 0.7], ["2026-12-01", 0.1]]);
    expect((await daysOf(distance, "from=2026-12-01&to=2026-12-01")).periods).toEqual([
      { start: "2026-12-01", value: 0.8, mean: 0.8, days: 1, met: true, daysMet: 1 },
    ]);
  });
});

describe("weeks and months", () => {
  it("makes weeks from Monday and months from the 1st: a total and its daily mean where days are a sum", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    // Sunday 29 November, Monday 30 November, Tuesday 1 December, Sunday 6 December, Monday 7 December.
    await logAll(steps, [["2026-11-29", 6000], ["2026-11-30", 8000], ["2026-12-01", 9000], ["2026-12-01", 1000], ["2026-12-06", 3000], ["2026-12-07", 7000]]);
    const weeks = await daysOf(steps, "from=2026-11-29&to=2026-12-07&by=week");
    expect(weeks).toMatchObject({ by: "week", from: "2026-11-23", to: "2026-12-13" });
    expect(weeks.periods.map(({ start, value, mean, days }) => [start, value, mean, days])).toEqual([
      ["2026-11-23", 6000, 6000, 1],
      ["2026-11-30", 21000, 7000, 3],
      ["2026-12-07", 7000, 7000, 1],
    ]);
    const months = await daysOf(steps, "from=2026-11-15&to=2026-12-02&by=month");
    expect(months).toMatchObject({ by: "month", from: "2026-11-01", to: "2026-12-31" });
    expect(months.periods.map(({ start, value, mean, days }) => [start, value, mean, days])).toEqual([
      ["2026-11-01", 14000, 7000, 2],
      ["2026-12-01", 20000, 6666.667, 3],
    ]);
  });

  it("gives the mean of a week's or a month's days where days are not a sum", async () => {
    const weight = await w.define(LIN, w.linsSpace, { kind: "weight" });
    await logAll(weight, [["2026-11-30", 70], ["2026-12-01", 71], ["2026-12-01", 69.5], ["2026-12-02", 70.25]]);
    // The days are 70, 69.5 (the last written) and 70.25.
    expect((await daysOf(weight, "from=2026-11-30&to=2026-12-02&by=week")).periods.map(({ start, value, mean, days }) => [start, value, mean, days])).toEqual([
      ["2026-11-30", 69.917, 69.917, 3],
    ]);
  });

  it("reads a leap February whole, and a year's months in order", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    await logAll(sleep, [["2024-02-29", 400], ["2024-03-01", 410], ["2023-12-31", 420]]);
    const answer = await daysOf(sleep, "from=2024-02-10&to=2024-02-10&by=month");
    expect(answer).toMatchObject({ from: "2024-02-01", to: "2024-02-29" });
    expect(values(answer)).toEqual([["2024-02-01", 400]]);
    expect(values(await daysOf(sleep, "from=2023-12-01&to=2024-03-31&by=month"))).toEqual([
      ["2023-12-01", 420],
      ["2024-02-01", 400],
      ["2024-03-01", 410],
    ]);
  });
});

describe("targets", () => {
  it("meets a target per day day by day, and counts the days that met it in a week or a month", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450 });
    await logAll(sleep, [["2026-11-30", 480], ["2026-12-01", 420], ["2026-12-02", 450]]);
    expect((await daysOf(sleep, "from=2026-11-30&to=2026-12-02")).periods.map(({ start, met, daysMet }) => [start, met, daysMet])).toEqual([
      ["2026-11-30", true, 1],
      ["2026-12-01", false, 0],
      ["2026-12-02", true, 1],
    ]);
    expect((await daysOf(sleep, "from=2026-11-30&to=2026-12-02&by=week")).periods.map(({ met, daysMet }) => [met, daysMet])).toEqual([[null, 2]]);
    expect((await daysOf(sleep, "from=2026-11-30&to=2026-12-02&by=month")).periods.map(({ met, daysMet }) => [met, daysMet])).toEqual([
      [null, 1],
      [null, 1],
    ]);
  });

  it("meets a target per week by the week's total, and one per month by the month's, the better way", async () => {
    const exercise = await w.define(LIN, w.linsSpace, { kind: "exercise", target: 150, targetPer: "week" });
    await logAll(exercise, [["2026-11-30", 60], ["2026-12-02", 100], ["2026-12-08", 30]]);
    expect((await daysOf(exercise, "from=2026-11-30&to=2026-12-13&by=week")).periods.map(({ start, value, met, daysMet }) => [start, value, met, daysMet])).toEqual([
      ["2026-11-30", 160, true, null],
      ["2026-12-07", 30, false, null],
    ]);
    // Day by day, a target per week is not met or missed.
    expect((await daysOf(exercise, "from=2026-11-30&to=2026-11-30")).periods.map(({ met }) => met)).toEqual([null]);

    const coffee = await w.define(LIN, w.linsSpace, { kind: "own", name: "Coffee", better: "lower", target: 40, targetPer: "month" });
    await logAll(coffee, [["2026-11-03", 25], ["2026-11-20", 15], ["2026-12-01", 41]]);
    expect((await daysOf(coffee, "from=2026-11-01&to=2026-12-31&by=month")).periods.map(({ start, value, met }) => [start, value, met])).toEqual([
      ["2026-11-01", 40, true],
      ["2026-12-01", 41, false],
    ]);
  });

  it("meets nothing without a target, or where neither way is better", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    const weight = await w.define(LIN, w.linsSpace, { kind: "weight", target: 70 });
    await logAll(steps, [["2026-12-01", 9000]]);
    await logAll(weight, [["2026-12-01", 70]]);
    for (const metric of [steps, weight]) {
      for (const by of ["day", "week", "month"]) {
        expect((await daysOf(metric, `from=2026-12-01&to=2026-12-01&by=${by}`)).periods.map(({ met, daysMet }) => [met, daysMet])).toEqual([[null, null]]);
      }
    }
  });
});

describe("the days read, added up whole", () => {
  it("gives their average, how many have a value and how many met a target per day, whatever the periods", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450 });
    // The days are 480, 465 (two entries), 400 and 500: three met the target.
    await logAll(sleep, [["2026-11-30", 480], ["2026-12-01", 420], ["2026-12-01", 45], ["2026-12-02", 400], ["2026-12-05", 500]]);
    for (const by of ["day", "week", "month"]) {
      expect((await daysOf(sleep, `from=2026-11-30&to=2026-12-05&by=${by}`)).summary).toEqual({ average: 461.25, days: 4, daysMet: 3 });
    }
    // The days asked alone, by day; and none.
    expect((await daysOf(sleep, "from=2026-12-01&to=2026-12-02")).summary).toEqual({ average: 432.5, days: 2, daysMet: 1 });
    expect((await daysOf(sleep, "from=2026-12-03&to=2026-12-04")).summary).toEqual({ average: null, days: 0, daysMet: 0 });
  });

  it("gives the mean of the days' values, however they add up, and no days on target without a target per day", async () => {
    const mood = await w.define(LIN, w.linsSpace, { kind: "mood" });
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", target: 50_000, targetPer: "week" });
    await logAll(mood, [["2026-12-01", 4], ["2026-12-01", 2], ["2026-12-01", 5], ["2026-12-02", 3]]);
    await logAll(steps, [["2026-12-01", 6000], ["2026-12-01", 1000], ["2026-12-02", 8000]]);
    // Mood's days are 3.667 and 3, rounded as a period is; steps' are their totals.
    expect((await daysOf(mood, "from=2026-12-01&to=2026-12-02")).summary).toEqual({ average: 3.333, days: 2, daysMet: null });
    expect((await daysOf(steps, "from=2026-12-01&to=2026-12-02&by=week")).summary).toEqual({ average: 7500, days: 2, daysMet: null });
  });
});

describe("what a read may ask", () => {
  let sleep: string;
  beforeEach(async () => {
    sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
  });
  const ask = (query: string, who = LIN) => w.call(who, "GET", `/api/spaces/${w.linsSpace}/metrics/${sleep}/days?${query}`);

  it(`gives at most ${MAX_PERIODS} periods in one read`, async () => {
    const from = "2016-01-01";
    expect((await ask(`from=${from}&to=${addDays(from, MAX_PERIODS - 1)}`)).status).toBe(200);
    await expectRefusal(await ask(`from=${from}&to=${addDays(from, MAX_PERIODS)}`), 400, "invalid_request", "from");
    expect((await ask(`from=${from}&to=${addDays(from, MAX_PERIODS)}&by=week`)).status).toBe(200);
    expect((await ask("from=1800-01-01&to=2026-12-01&by=month")).status).toBe(200);
    await expectRefusal(await ask("from=1000-01-01&to=2026-12-01&by=month"), 400, "invalid_request", "from");
  });

  it.each([
    ["a first day after the last", "from=2026-12-02&to=2026-12-01", "to"],
    ["no first day", "to=2026-12-01", "from"],
    ["a day that does not exist", "from=2026-02-29&to=2026-03-01", "from"],
    ["a period it does not know", "from=2026-12-01&to=2026-12-01&by=year", "by"],
    ["something it does not know", "from=2026-12-01&to=2026-12-01&streaks=1", undefined],
  ])("refuses %s", async (_label, query, place) => {
    await expectRefusal(await ask(query), 400, "invalid_request", place);
  });

  it("answers only someone who sees the metric whole", async () => {
    await expectRefusal(await ask("from=2026-12-01&to=2026-12-01", SAM), 404, "not_found");
  });
});

describe("five years of sample entries", () => {
  it("are read in one request, by day, by week and by month, over the index", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", target: 8000 });
    const last = "2026-12-01";
    const first = addDays(last, -(5 * 365 + 1) + 1); // 2021-12-02: five years, a leap day among them.
    const days = dayNumber(last) - dayNumber(first) + 1;
    expect(days).toBe(1826);

    // Two entries a day by hand; every tenth day the phone sent one too, which alone counts.
    const expected = new Map<string, number>();
    const insert = w.db.prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (@spaceId, @id, @metricId, @createdBy, @day, @value, @source, @key, @at, @at)`,
    );
    w.db.transaction(() => {
      for (let n = 0; n < days; n += 1) {
        const day = addDays(first, n);
        const morning = 3000 + ((n * 37) % 2000);
        const evening = 4000 + ((n * 53) % 3000);
        const at = `${day}T22:00:00.000Z`;
        const row = { spaceId: w.linsSpace, metricId: steps, createdBy: w.lin.id, day, at, source: "hand" };
        insert.run({ ...row, id: `e-m${String(n).padStart(9, "0")}`, value: morning, key: `m-${n}` });
        insert.run({ ...row, id: `e-e${String(n).padStart(9, "0")}`, value: evening, key: `e-${n}` });
        if (n % 10 === 0) {
          insert.run({ ...row, id: `e-p${String(n).padStart(9, "0")}`, value: 10_000, key: `p-${n}`, source: "apple_health" });
          expected.set(day, 10_000);
        } else {
          expected.set(day, morning + evening);
        }
      }
    })();
    expect((w.db.prepare("SELECT count(*) AS n FROM entries").get() as { n: number }).n).toBe(2 * days + Math.ceil(days / 10));

    const byDay = await daysOf(steps, `from=${first}&to=${last}`);
    expect(byDay.periods.length).toBe(days);
    expect(byDay.periods.map((period) => [period.start, period.value])).toEqual([...expected]);
    expect(byDay.periods.filter((period) => period.met).length).toBe([...expected.values()].filter((value) => value >= 8000).length);

    const byWeek = await daysOf(steps, `from=${first}&to=${last}&by=week`);
    expect(byWeek.periods.length).toBe(262);
    const byMonth = await daysOf(steps, `from=${first}&to=${last}&by=month`);
    expect(byMonth.periods.length).toBe(61);
    const total = [...expected.values()].reduce((sum, value) => sum + value, 0);
    for (const answer of [byWeek, byMonth]) {
      expect(answer.periods.reduce((sum, period) => sum + period.value, 0)).toBe(total);
      expect(answer.periods.reduce((sum, period) => sum + period.days, 0)).toBe(days);
    }

    // The days read added up whole, and the streaks over the whole history up to Lin's today, 1 December, counted
    // here day by day: a day under the target ends a run, but today, which breaks nothing until it ends.
    const daysMet = [...expected.values()].filter((value) => value >= 8000).length;
    for (const answer of [byDay, byWeek, byMonth]) {
      expect(answer.summary).toEqual({ average: Math.round((total / days) * 1000) / 1000, days, daysMet });
    }
    let run = 0;
    let best = 0;
    for (const [day, value] of expected) {
      if (value >= 8000) run += 1;
      else if (day !== last) run = 0;
      best = Math.max(best, run);
    }
    expect(best).toBeGreaterThan(1);
    for (const answer of [byDay, byWeek, byMonth]) expect(answer.streak).toEqual({ per: "day", current: run, best });

    // One statement, over entries_by_day.
    const plan = (w.db.prepare(`EXPLAIN QUERY PLAN ${DAY_VALUES}`).all({ spaceId: w.linsSpace, metricId: steps, from: first, to: last }) as { detail: string }[]).map(
      (row) => row.detail,
    );
    expect(plan.some((detail) => /SEARCH entries USING (COVERING )?INDEX entries_by_day/.test(detail))).toBe(true);
    expect(w.errors).toEqual([]);
  });
});

describe("spending and income, by currency", () => {
  /** Logs spending or income: [day, amount in cents or fen, currency, category]. */
  async function spend(spaceId: string, metricId: string, who: string, logs: readonly (readonly [string, number, string, string?])[]) {
    for (const [day, value, currency, tag] of logs) {
      keys += 1;
      await w.log(who, spaceId, metricId, { key: `flow-${keys}`, day, value, currency, ...(tag ? { tag } : {}) });
    }
  }

  it("adds up each day, week and month in each currency apart, with the days that have entries, and the whole by category", async () => {
    w.setNow("2026-12-20T04:00:00.000Z");
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    const income = await w.define(LIN, w.linsSpace, { kind: "income" });
    await spend(w.linsSpace, spending, LIN, [
      // Saturday 28 November, twice in yuan; Monday 30 November in dollars; Tuesday 1 December in both.
      ["2026-11-28", 3550, "CNY", "food"],
      ["2026-11-28", 1800, "CNY", "transport"],
      ["2026-11-30", 1299, "USD", "shopping"],
      ["2026-12-01", 4200, "CNY", "food"],
      ["2026-12-01", 500, "CNY"],
      ["2026-12-01", 250, "USD", "food"],
    ]);
    // Another metric's, which no read of this one counts.
    await spend(w.linsSpace, income, LIN, [["2026-12-01", 2_000_000, "CNY", "salary"]]);

    const read = (by: "day" | "week" | "month", from = "2026-11-25", to = "2026-12-01") => flowValues(w.db, { id: spending }, { spaceId: w.linsSpace, from, to, by });
    const cny = (amount: number) => ({ currency: "CNY", amount });
    const usd = (amount: number) => ({ currency: "USD", amount });
    const summary = {
      days: 3,
      amounts: [cny(10_050), usd(1549)],
      // By currency, the largest first; what has no category is its own line.
      categories: [
        { ...cny(7750), category: "food" },
        { ...cny(1800), category: "transport" },
        { ...cny(500), category: null },
        { ...usd(1299), category: "shopping" },
        { ...usd(250), category: "food" },
      ],
    };
    expect(read("day")).toEqual({
      by: "day",
      from: "2026-11-25",
      to: "2026-12-01",
      // Only the days with entries, the oldest first.
      periods: [
        { start: "2026-11-28", days: 1, amounts: [cny(5350)] },
        { start: "2026-11-30", days: 1, amounts: [usd(1299)] },
        { start: "2026-12-01", days: 1, amounts: [cny(4700), usd(250)] },
      ],
      summary,
    });
    // Weeks from Monday, read whole.
    expect(read("week")).toEqual({
      by: "week",
      from: "2026-11-23",
      to: "2026-12-06",
      periods: [
        { start: "2026-11-23", days: 1, amounts: [cny(5350)] },
        { start: "2026-11-30", days: 2, amounts: [cny(4700), usd(1549)] },
      ],
      summary,
    });
    expect(read("month")).toEqual({
      by: "month",
      from: "2026-11-01",
      to: "2026-12-31",
      periods: [
        { start: "2026-11-01", days: 2, amounts: [cny(5350), usd(1299)] },
        { start: "2026-12-01", days: 1, amounts: [cny(4700), usd(250)] },
      ],
      summary,
    });
    // Between the days asked, both included; and nothing where nothing was spent.
    expect(read("day", "2026-11-29", "2026-11-30").periods).toEqual([{ start: "2026-11-30", days: 1, amounts: [usd(1299)] }]);
    expect(read("day", "2026-11-01", "2026-11-27")).toEqual({ by: "day", from: "2026-11-01", to: "2026-11-27", periods: [], summary: { days: 0, amounts: [], categories: [] } });
    expect(flowValues(w.db, { id: income }, { spaceId: w.linsSpace, from: "2026-12-01", to: "2026-12-01", by: "day" }).summary).toEqual({
      days: 1,
      amounts: [cny(2_000_000)],
      categories: [{ ...cny(2_000_000), category: "salary" }],
    });
  });

  it("adds up a group's spending whoever logged it, and reads no other space's under the same metric's ID", async () => {
    w.setNow("2026-12-20T04:00:00.000Z");
    const group = await w.define(SAM, w.family, { kind: "spending" });
    await spend(w.family, group, SAM, [["2026-12-01", 1000, "USD", "groceries"]]);
    await spend(w.family, group, LIN, [["2026-12-01", 2550, "USD", "groceries"]]);
    const range = { from: "2026-12-01", to: "2026-12-01", by: "day" as const };
    expect(flowValues(w.db, { id: group }, { spaceId: w.family, ...range }).periods).toEqual([{ start: "2026-12-01", days: 1, amounts: [{ currency: "USD", amount: 3550 }] }]);
    expect(flowValues(w.db, { id: group }, { spaceId: w.linsSpace, ...range }).periods).toEqual([]);
    // The statement names its space and its metric, and reads the index of a metric's days.
    const plan = w.db.prepare(`EXPLAIN QUERY PLAN ${FLOW_DAYS}`).all({ spaceId: w.family, metricId: group, from: "2026-12-01", to: "2026-12-01" }) as { detail: string }[];
    expect(plan.map((row) => row.detail).join("\n")).toMatch(/SEARCH e USING INDEX \w+ \(space_id=\? AND metric_id=\? AND day>\? AND day<\?\)/);
  });
});
