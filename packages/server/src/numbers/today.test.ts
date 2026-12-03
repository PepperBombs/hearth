/**
 * Today in one answer, `GET /api/today` (docs/quantified.md, "Pages" and
 * "Routes", step 10): the person's tiles, of their own space's open metrics
 * but Wealth's, in their order, each with today's value, the last seven
 * days, the current period of its target, the value logged last and the
 * streak, which skips the person's rest days as the days route's does;
 * "Not logged yet"; their own net worth, as Wealth's page gives it, an
 * archived account too; "This week", three lines at most. In each person's
 * own zone, and five years of sample entries read in one request. Who sees
 * what is in seen.test.ts, the streaks' rule in streaks.test.ts. Sample
 * people and numbers only.
 */
import { dayValuesSchema, todaySchema, wealthSchema, type DayValuePeriod, type Today } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, dayNumber } from "../days";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { numbersWorld, type NumbersWorld } from "./test-numbers";

let w: NumbersWorld;

beforeEach(() => {
  w = numbersWorld();
});

/** Today as `who` reads it, checked against the contract. */
async function todayOf(who: string): Promise<Today> {
  const response = await w.call(who, "GET", "/api/today");
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return todaySchema.strict().parse(await response.json());
}

let keys = 0;
/** Logs a value on each day from `first`, as `who`, at the clock's instant; null logs nothing that day. */
async function logDays(who: string, spaceId: string, metricId: string, first: string, values: readonly (number | null)[]) {
  for (const [index, value] of values.entries()) {
    keys += 1;
    if (value !== null) await w.log(who, spaceId, metricId, { key: `key-${keys}`, day: addDays(first, index), value });
  }
}

/** A day's period as the days route gives it: [start, value, met]. */
const dayOf = (period: DayValuePeriod) => [period.start, period.value, period.met];

describe("Today", () => {
  it("gives the person's tiles, those not logged today, their net worth and This week, in one answer", async () => {
    await w.setZone(LIN, "Asia/Shanghai");
    // 12:00 on Thursday 3 December in Shanghai: this week began on Monday 30 November.
    w.setNow("2026-12-03T04:00:00.000Z");
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450 });
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", target: 50_000, targetPer: "week" });
    const mood = await w.define(LIN, w.linsSpace, { kind: "mood" });
    const coffee = await w.define(LIN, w.linsSpace, { kind: "own", name: "Coffee", unit: "cups", better: "lower", target: 40, targetPer: "month" });
    const reading = await w.define(LIN, w.linsSpace, { kind: "own", name: "Reading", unit: "pages" });
    const savings = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Savings", currency: "CNY" });
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint account", currency: "USD" });

    // Last week's nights, the 27th short; this week's, the 1st short, and tonight in two parts, the nap written
    // a minute later: the value written last is the one written last by the clock, which two writes in one
    // millisecond would leave to their random IDs (docs/notes/numbers.md).
    await logDays(LIN, w.linsSpace, sleep, "2026-11-23", [450, 460, 470, 480, 300, 450, 455, 480, 420, 450, 420]);
    w.setNow("2026-12-03T04:01:00.000Z");
    await logDays(LIN, w.linsSpace, sleep, "2026-12-03", [45]);
    await logDays(LIN, w.linsSpace, steps, "2026-11-30", [9000, 12_000]);
    await logDays(LIN, w.linsSpace, mood, "2026-12-02", [4]);
    await logDays(LIN, w.linsSpace, coffee, "2026-12-01", [2, null, 3]);
    await logDays(LIN, w.linsSpace, reading, "2026-12-03", [30]);
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${reading}`, { archived: true })).status).toBe(200);
    await logDays(LIN, w.linsSpace, savings, "2026-12-01", [1_000_000]);
    await w.log(LIN, w.linsSpace, spending, { key: "lunch", day: "2026-12-03", value: 3500, currency: "CNY", tag: "food" });
    await w.log(SAM, w.family, joint, { key: "joint", day: "2026-12-01", value: 500_000 });

    const today = await todayOf(LIN);
    expect(today.today).toBe("2026-12-03");
    expect(today.spaceId).toBe(w.linsSpace);
    // Open metrics of her own space, in their order; not the archived one, her account, her spending or Family's.
    expect(today.tiles.map((tile) => tile.metric.id)).toEqual([sleep, steps, mood, coffee]);
    expect(today.notLogged).toEqual([steps, mood]);

    const [sleepTile, stepsTile, moodTile, coffeeTile] = today.tiles;
    expect(sleepTile).toMatchObject({ value: 465, last: 45, streak: { per: "day", current: 2, best: 4 } });
    expect(sleepTile?.days.map(dayOf)).toEqual([
      ["2026-11-27", 300, false],
      ["2026-11-28", 450, true],
      ["2026-11-29", 455, true],
      ["2026-11-30", 480, true],
      ["2026-12-01", 420, false],
      ["2026-12-02", 450, true],
      ["2026-12-03", 465, true],
    ]);
    expect(sleepTile?.period).toEqual({ start: "2026-12-03", value: 465, mean: 465, days: 1, met: true, daysMet: 1 });

    // A target per week: this week so far, which breaks nothing yet.
    expect(stepsTile).toMatchObject({ value: null, last: 12_000, streak: { per: "week", current: 0, best: 0 } });
    expect(stepsTile?.days.map(dayOf)).toEqual([
      ["2026-11-30", 9000, null],
      ["2026-12-01", 12_000, null],
    ]);
    expect(stepsTile?.period).toEqual({ start: "2026-11-30", value: 21_000, mean: 10_500, days: 2, met: false, daysMet: null });

    // No target: no period, and a streak of the days with a value, today's still to come.
    expect(moodTile).toMatchObject({ value: null, last: 4, period: null, streak: { per: "day", current: 1, best: 1 } });
    // At most 40 cups a month, the better way lower: this month so far meets it.
    expect(coffeeTile).toMatchObject({ value: 3, last: 3, streak: { per: "month", current: 1, best: 1 } });
    expect(coffeeTile?.period).toEqual({ start: "2026-12-01", value: 5, mean: 2.5, days: 2, met: true, daysMet: null });

    // Her own net worth, as her own space's Wealth gives it over three months, in yuan, her language's currency.
    expect(today.wealth).toEqual({
      accounts: 1,
      rate: null,
      worth: { currency: "CNY", assets: 1_000_000, debts: 0, total: 1_000_000, approximate: false },
      line: {
        range: "3m",
        currency: "CNY",
        points: [
          { day: "2026-12-01", value: 1_000_000 },
          { day: "2026-12-02", value: 1_000_000 },
          { day: "2026-12-03", value: 1_000_000 },
        ],
      },
    });
    const response = await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/wealth?range=3m`);
    const wealth = wealthSchema.parse(await response.json());
    expect({ rate: wealth.rate, worth: wealth.worth, line: wealth.line }).toEqual({ rate: today.wealth.rate, worth: today.wealth.worth, line: today.wealth.line });

    // This week, Monday to today: sleep's mean against last week's, its nights on target, then steps'; mood's and coffee's are a fourth and fifth.
    expect(today.thisWeek).toEqual([
      { kind: "average", metricId: sleep, mean: 453.75, lastWeek: 437.857 },
      { kind: "onTarget", metricId: sleep, daysMet: 3, days: 4 },
      { kind: "average", metricId: steps, mean: 10_500, lastWeek: null },
    ]);
    expect(w.errors).toEqual([]);
  });

  it("gives someone with nothing yet their own space and nothing else: no account, net worth 0 in their currency", async () => {
    expect(await todayOf(NOA)).toEqual({
      today: "2026-12-01",
      spaceId: w.noasSpace,
      tiles: [],
      notLogged: [],
      wealth: {
        accounts: 0,
        rate: null,
        worth: { currency: "USD", assets: 0, debts: 0, total: 0, approximate: false },
        line: { range: "3m", currency: "USD", points: [] },
      },
      thisWeek: [],
    });
  });

  it("gives This week a line for each tile with a value this week alone, the mean of its days whatever they add up to", async () => {
    // Tuesday 8 December, in UTC: Kim weighed herself on Monday and today, and last week once; her steps, last week alone.
    w.setNow("2026-12-08T12:00:00.000Z");
    const weight = await w.define(KIM, w.kimsSpace, { kind: "weight", target: 60 });
    const steps = await w.define(KIM, w.kimsSpace, { kind: "steps", target: 8000 });
    await logDays(KIM, w.kimsSpace, weight, "2026-12-02", [61.2]);
    await logDays(KIM, w.kimsSpace, weight, "2026-12-07", [60.9, 60.4]);
    await logDays(KIM, w.kimsSpace, steps, "2026-12-01", [9000, 7000]);
    const today = await todayOf(KIM);
    // Neither way is better for weight: no line of days on target.
    expect(today.thisWeek).toEqual([{ kind: "average", metricId: weight, mean: 60.65, lastWeek: 61.2 }]);
    expect(today.notLogged).toEqual([steps]);
    expect(today.tiles[1]).toMatchObject({ value: null, last: 7000, streak: { per: "day", current: 0, best: 1 } });
  });

  it("is each person's own day, on each side of the date line, at one instant", async () => {
    await w.setZone(LIN, "Pacific/Kiritimati");
    await w.setZone(KIM, "Pacific/Pago_Pago");
    w.setNow("2026-11-30T22:00:00.000Z");
    const linsSleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const kimsSleep = await w.define(KIM, w.kimsSpace, { kind: "sleep" });
    // Both slept 8 hours on what each calls 30 November.
    await logDays(LIN, w.linsSpace, linsSleep, "2026-11-30", [480]);
    await logDays(KIM, w.kimsSpace, kimsSleep, "2026-11-30", [480]);

    // At 10:30 UTC on 1 December: 00:30 on 2 December for Lin, 23:30 on 30 November for Kim.
    w.setNow("2026-12-01T10:30:00.000Z");
    const lins = await todayOf(LIN);
    const kims = await todayOf(KIM);
    expect([lins.today, kims.today]).toEqual(["2026-12-02", "2026-11-30"]);
    expect(lins.tiles[0]).toMatchObject({ value: null, last: 480, streak: { current: 0, best: 1 } });
    expect(lins.notLogged).toEqual([linsSleep]);
    expect(kims.tiles[0]).toMatchObject({ value: 480, last: 480, streak: { current: 1, best: 1 } });
    expect(kims.notLogged).toEqual([]);
    // Lin's week began on Monday 30 November, Kim's on Monday 30 November too, both from their own days.
    expect(lins.thisWeek).toEqual([{ kind: "average", metricId: linsSleep, mean: 480, lastWeek: null }]);
    expect(kims.thisWeek).toEqual([{ kind: "average", metricId: kimsSleep, mean: 480, lastWeek: null }]);
  });

  it("gives the current period of a target per week from Monday and per month from the 1st, by the person's own day", async () => {
    await w.setZone(LIN, "Asia/Shanghai");
    // 01:00 on Monday 1 February 2027 in Shanghai, while it is still Sunday 31 January in UTC.
    w.setNow("2027-01-31T17:00:00.000Z");
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", target: 50_000, targetPer: "week" });
    const coffee = await w.define(LIN, w.linsSpace, { kind: "own", name: "Coffee", unit: "cups", better: "lower", target: 40, targetPer: "month" });
    await logDays(LIN, w.linsSpace, steps, "2027-01-31", [9000, 4000]);
    await logDays(LIN, w.linsSpace, coffee, "2027-01-31", [3, 2]);

    const today = await todayOf(LIN);
    expect(today.today).toBe("2027-02-01");
    const [stepsTile, coffeeTile] = today.tiles;
    // Sunday's steps are last week's and the 31st's cups January's: each period so far is today alone.
    expect(stepsTile?.period).toEqual({ start: "2027-02-01", value: 4000, mean: 4000, days: 1, met: false, daysMet: null });
    expect(coffeeTile?.period).toEqual({ start: "2027-02-01", value: 2, mean: 2, days: 1, met: true, daysMet: null });
    // Last week fell short, and this week breaks nothing yet; January met its target, and February so far does.
    expect(stepsTile?.streak).toEqual({ per: "week", current: 0, best: 0 });
    expect(coffeeTile?.streak).toEqual({ per: "month", current: 2, best: 2 });
    // This week is Monday alone, against the week that ended on Sunday.
    expect(today.thisWeek).toEqual([
      { kind: "average", metricId: steps, mean: 4000, lastWeek: 9000 },
      { kind: "average", metricId: coffee, mean: 2, lastWeek: 3 },
    ]);
  });

  it("counts each tile's streak without the person's rest days for its metric or for every one, never another metric's", async () => {
    await w.setZone(LIN, "Asia/Shanghai");
    // 12:00 on Thursday 3 December in Shanghai.
    w.setNow("2026-12-03T04:00:00.000Z");
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450 });
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", target: 8000 });
    // From Friday 27 November: nothing on Monday the 30th, and the 1st short of both targets.
    await logDays(LIN, w.linsSpace, sleep, "2026-11-27", [450, 460, 470, null, 300, 450, 480]);
    await logDays(LIN, w.linsSpace, steps, "2026-11-27", [9000, 9000, 9000, null, 2000, 9000, 9000]);
    // Ill on the 30th, for sleep alone; travelling on the 1st, for every metric.
    for (const body of [
      { from: "2026-11-30", to: "2026-11-30", metricId: sleep, reason: "ill" },
      { from: "2026-12-01", to: "2026-12-01", reason: "travel" },
    ]) {
      expect((await w.call(LIN, "POST", "/api/me/rest-days", body)).status).toBe(201);
    }

    const today = await todayOf(LIN);
    // Sleep's two rest days carry its run on; for steps, the 30th was no rest day, and its run broke there.
    expect(today.tiles.map((tile) => tile.streak)).toEqual([
      { per: "day", current: 5, best: 5 },
      { per: "day", current: 2, best: 3 },
    ]);
    // As each metric's days route counts them.
    for (const [index, metricId] of [sleep, steps].entries()) {
      const response = await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/metrics/${metricId}/days?from=2026-12-03&to=2026-12-03`);
      expect(response.status).toBe(200);
      expect(dayValuesSchema.parse(await response.json()).streak).toEqual(today.tiles[index]?.streak);
    }
  });

  it("reads five years of sample entries in one request", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 420 });
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", target: 8000 });
    const last = "2026-12-01";
    const first = addDays(last, -(5 * 365 + 1) + 1);
    const days = dayNumber(last) - dayNumber(first) + 1;
    expect(days).toBe(1826);

    // Two entries a day of each by hand, written in the evening; the values go round, now under the target, now over.
    const insert = w.db.prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (@spaceId, @id, @metricId, @createdBy, @day, @value, 'hand', @key, @at, @at)`,
    );
    const values = { sleep: new Map<string, number>(), steps: new Map<string, number>() };
    w.db.transaction(() => {
      for (let n = 0; n < days; n += 1) {
        const day = addDays(first, n);
        const at = `${day}T22:00:00.000Z`;
        const nights = [300 + ((n * 37) % 150), 20 + ((n * 11) % 40)] as const;
        const walks = [3000 + ((n * 53) % 4000), 2000 + ((n * 29) % 3000)] as const;
        for (const [metric, metricId, parts] of [["sleep", sleep, nights], ["steps", steps, walks]] as const) {
          parts.forEach((value, part) => {
            insert.run({ spaceId: w.linsSpace, id: `e-${metric.slice(0, 2)}${part}${String(n).padStart(7, "0")}`, metricId, createdBy: w.lin.id, day, value, key: `${metric}-${n}-${part}`, at });
          });
          values[metric].set(day, parts[0] + parts[1]);
        }
      }
    })();

    const today = await todayOf(LIN);
    expect(today.today).toBe(last);
    for (const [tile, metric, target] of [[today.tiles[0], "sleep", 420], [today.tiles[1], "steps", 8000]] as const) {
      const byDay = [...values[metric]];
      expect(tile?.value).toBe(values[metric].get(last));
      expect(tile?.days.map((period) => [period.start, period.value])).toEqual(byDay.slice(-7));
      // The streak, counted day by day here: a day under the target ends a run; today, under it, breaks nothing.
      let run = 0;
      let best = 0;
      for (const [day, value] of byDay) {
        if (value >= target) run += 1;
        else if (day !== last) run = 0;
        best = Math.max(best, run);
      }
      expect(tile?.streak).toEqual({ per: "day", current: run, best });
      expect(best).toBeGreaterThan(1);
    }
    expect(w.errors).toEqual([]);
  });
});

describe("Today's net worth", () => {
  it("is the person's own space's alone, never a group's, ≈ in their currency at their space's rate", async () => {
    const dollars = await w.define(SAM, w.samsSpace, { kind: "balance", name: "Checking", currency: "USD" });
    const yuan = await w.define(SAM, w.samsSpace, { kind: "balance", name: "Alipay", currency: "CNY" });
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint account", currency: "USD" });
    await w.log(SAM, w.samsSpace, dollars, { key: "a", day: "2026-12-01", value: 250_000 });
    await w.log(SAM, w.samsSpace, yuan, { key: "b", day: "2026-12-01", value: 720_000 });
    await w.log(SAM, w.family, joint, { key: "c", day: "2026-12-01", value: 9_900_000 });

    // Two currencies and no rate: no total.
    expect((await todayOf(SAM)).wealth).toMatchObject({ accounts: 2, rate: null, worth: null, line: null });
    expect((await w.call(SAM, "PUT", `/api/spaces/${w.samsSpace}/rate`, { cnyPerUsd: 7.2 })).status).toBe(204);
    expect((await todayOf(SAM)).wealth).toMatchObject({
      accounts: 2,
      rate: 7.2,
      worth: { currency: "USD", assets: 350_000, debts: 0, total: 350_000, approximate: true },
      line: { range: "3m", currency: "USD", points: [{ day: "2026-12-01", value: 350_000 }] },
    });
    // Lin, in Family too, has no account of her own: nothing of Family's in her net worth either.
    expect((await todayOf(LIN)).wealth).toEqual({
      accounts: 0,
      rate: null,
      worth: { currency: "CNY", assets: 0, debts: 0, total: 0, approximate: false },
      line: { range: "3m", currency: "CNY", points: [] },
    });
  });

  it("counts an archived account, as Wealth's page does", async () => {
    const savings = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Savings", currency: "CNY" });
    const old = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Old savings", currency: "CNY" });
    await w.log(LIN, w.linsSpace, savings, { key: "a", day: "2026-12-01", value: 1_000_000 });
    await w.log(LIN, w.linsSpace, old, { key: "b", day: "2026-11-15", value: 200_000 });
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${old}`, { archived: true })).status).toBe(200);

    const today = await todayOf(LIN);
    expect(today.wealth).toMatchObject({ accounts: 2, worth: { currency: "CNY", assets: 1_200_000, total: 1_200_000 } });
    const wealth = wealthSchema.parse(await (await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/wealth?range=3m`)).json());
    expect(wealth.accounts).toHaveLength(2);
    expect({ rate: wealth.rate, worth: wealth.worth, line: wealth.line }).toEqual({ rate: today.wealth.rate, worth: today.wealth.worth, line: today.wealth.line });
  });
});
