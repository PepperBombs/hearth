/**
 * Metrics and their entries, through the routes (docs/quantified.md,
 * "Numbers", "Routes" and "Data model", step 5): defining a metric as its
 * kind fixes it, changing and deleting it, logging a value once for its
 * key, changing and deleting an entry, and reading a metric's entries; who
 * writes, by space and role; and what is refused: a group's metric of any
 * kind but Wealth's (the database refuses it too: db/numbers-schema.test.ts),
 * 30 February, a day too far ahead and a value out of its kind's range.
 * Accounts came with Wealth (step 6), Spending and Income with step 7, each
 * entry of theirs in its own currency: who sees and logs a group's money is
 * in seen.test.ts, net worth, the month and budgets in src/wealth. Step
 * 13 added the look for a value just logged (`recentDouble`), which the
 * chat's `log` takes for one said twice. Sample people and numbers only.
 */
import {
  entryListSchema,
  entrySchema,
  KINDS,
  LOGGED_BY_HEADER,
  METRIC_COLORS,
  METRIC_KINDS,
  metricListSchema,
  metricSchema,
  WEALTH_KINDS,
  type Metric,
  type MetricKind,
} from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { recentDouble } from "./store";
import { expectRefusal, numbersWorld, type NumbersWorld } from "./test-numbers";

let w: NumbersWorld;

beforeEach(() => {
  w = numbersWorld();
});

const isWealth = (kind: MetricKind) => (WEALTH_KINDS as readonly MetricKind[]).includes(kind);

async function metricsOf(who: string, spaceId: string): Promise<Metric[]> {
  const response = await w.call(who, "GET", `/api/spaces/${spaceId}/metrics`);
  expect(response.status).toBe(200);
  const { metrics } = metricListSchema.strict().parse(await response.json());
  // Nothing beyond the contract: no space, no writer.
  return metrics.map((metric) => metricSchema.strict().parse(metric));
}

const rows = (sql: string, ...params: unknown[]) => w.db.prepare(sql).all(...params) as Record<string, unknown>[];
/** Every metric and entry, as the database holds them. */
const numbers = () => ({
  metrics: rows("SELECT * FROM metrics ORDER BY space_id, id"),
  entries: rows("SELECT * FROM entries ORDER BY space_id, id"),
});

const metricPath = (spaceId: string, metricId: string) => `/api/spaces/${spaceId}/metrics/${metricId}`;
const entryPath = (spaceId: string, entryId: string) => `/api/spaces/${spaceId}/entries/${entryId}`;

describe("defining a metric in one's own space", () => {
  it("takes every kind but Wealth's, as the kind fixes it, each in its own colour and after the others", async () => {
    const kinds = METRIC_KINDS.filter((kind) => !isWealth(kind));
    for (const kind of kinds) {
      const id = await w.define(LIN, w.linsSpace, kind === "own" ? { kind, name: "Cups of tea", unit: "cups" } : { kind });
      expect(id).toMatch(/^k-[0-9a-z]{10}$/);
    }
    const metrics = await metricsOf(LIN, w.linsSpace);
    expect(metrics.map(({ kind, name, unit, daily, better, target, targetPer, model, position, archivedAt }) => [kind, name, unit, daily, better, target, targetPer, model, position, archivedAt])).toEqual(
      kinds.map((kind, position) => [
        kind,
        kind === "own" ? "Cups of tea" : null,
        kind === "own" ? "cups" : null,
        KINDS[kind].daily ?? "sum",
        KINDS[kind].better,
        null,
        "day",
        "log",
        position,
        null,
      ]),
    );
    // The colour fewest open metrics have: the seven in turn, then round again.
    expect(metrics.map((metric) => metric.color)).toEqual(kinds.map((_kind, index) => METRIC_COLORS[index % METRIC_COLORS.length]));
    expect(metrics.every((metric) => metric.createdAt === "2026-12-01T04:00:00.000Z" && metric.updatedAt === metric.createdAt)).toBe(true);
    expect(w.errors).toEqual([]);
  });

  it("takes the person's name, target, way that is better, colour and model level, and for a metric of their own its unit and way of adding up a day", async () => {
    const night = await w.define(LIN, w.linsSpace, {
      kind: "sleep",
      name: "  Night  ",
      better: "lower",
      target: 450,
      targetPer: "week",
      color: "teal",
      model: "read",
    });
    const pressure = await w.define(LIN, w.linsSpace, { kind: "own", name: "Blood pressure", daily: "mean", better: "neither" });
    const metrics = await metricsOf(LIN, w.linsSpace);
    expect(metrics.find((metric) => metric.id === night)).toMatchObject({
      kind: "sleep",
      name: "Night",
      unit: null,
      daily: "sum",
      better: "lower",
      target: 450,
      targetPer: "week",
      color: "teal",
      model: "read",
    });
    expect(metrics.find((metric) => metric.id === pressure)).toMatchObject({ kind: "own", name: "Blood pressure", unit: null, daily: "mean", better: "neither" });
  });

  it("refuses a unit or another way of adding up a day for a kind that fixes them, and a metric of one's own without a name", async () => {
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "sleep", unit: "h" }), 400, "invalid_request", "unit");
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "sleep", daily: "mean" }), 400, "invalid_request", "daily");
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "weight", daily: "sum" }), 400, "invalid_request", "daily");
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "own" }), 400, "invalid_request", "name");
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "own", name: "   " }), 400, "invalid_request", "name");
    expect(numbers().metrics).toEqual([]);
    // The kind's own way is no change.
    await w.define(LIN, w.linsSpace, { kind: "sleep", daily: "sum" });
    expect((await metricsOf(LIN, w.linsSpace)).map((metric) => metric.daily)).toEqual(["sum"]);
  });

  it("takes Spending and Income, named by their kind or the person's words, with no currency or type of their own", async () => {
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    const income = await w.define(LIN, w.linsSpace, { kind: "income", name: "Side work" });
    expect((await metricsOf(LIN, w.linsSpace)).map(({ id, kind, name, unit, currency, account, daily, better, seenBy, loggers, people }) => ({ id, kind, name, unit, currency, account, daily, better, seenBy, loggers, people }))).toEqual([
      { id: spending, kind: "spending", name: null, unit: null, currency: null, account: null, daily: "sum", better: "lower", seenBy: "members", loggers: "members", people: [] },
      { id: income, kind: "income", name: "Side work", unit: null, currency: null, account: null, daily: "sum", better: "higher", seenBy: "members", loggers: "members", people: [] },
    ]);
    for (const [body, place] of [
      [{ kind: "spending", currency: "CNY" }, "currency"],
      [{ kind: "income", account: "cash" }, "account"],
      [{ kind: "spending", daily: "last" }, "daily"],
      [{ kind: "spending", unit: "yuan" }, "unit"],
    ] as const) {
      await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, body), 400, "invalid_request", place);
    }
    expect(numbers().metrics.length).toBe(2);
  });

  it("takes an account with its name, currency and type, seen and logged by its person alone", async () => {
    const savings = await w.define(LIN, w.linsSpace, { kind: "balance", name: "  Sample savings ", currency: "CNY", account: "savings" });
    const cash = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Wallet", currency: "USD" });
    expect((await metricsOf(LIN, w.linsSpace)).map(({ id, kind, name, currency, account, daily, better, seenBy, loggers, people }) => ({ id, kind, name, currency, account, daily, better, seenBy, loggers, people }))).toEqual([
      { id: savings, kind: "balance", name: "Sample savings", currency: "CNY", account: "savings", daily: "last", better: "higher", seenBy: "members", loggers: "members", people: [] },
      { id: cash, kind: "balance", name: "Wallet", currency: "USD", account: "other", daily: "last", better: "higher", seenBy: "members", loggers: "members", people: [] },
    ]);
    // An account logs whole cents or fen, owed below zero, its currency kept with each entry.
    const owed = await w.log(LIN, w.linsSpace, savings, { key: "b1", day: "2026-12-01", value: -250_000 });
    expect(owed.value).toBe(-250_000);
    expect(rows("SELECT currency FROM entries WHERE id = ?", owed.id)).toEqual([{ currency: "CNY" }]);
    await expectRefusal(await w.call(LIN, "POST", `${metricPath(w.linsSpace, savings)}/entries`, { key: "b2", day: "2026-12-01", value: 12.5 }), 400, "invalid_request", "value");
    // Every other metric keeps no currency, as before.
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const slept = await w.log(LIN, w.linsSpace, sleep, { key: "s1", day: "2026-12-01", value: 420 });
    expect(rows("SELECT currency FROM entries WHERE id = ?", slept.id)).toEqual([{ currency: null }]);
  });

  it.each([
    ["an account without a name", { kind: "balance", currency: "USD" }, "name"],
    ["an account without its currency", { kind: "balance", name: "Wallet" }, "currency"],
    ["a currency for any other kind", { kind: "sleep", currency: "USD" }, "currency"],
    ["an account's type for any other kind", { kind: "sleep", account: "cash" }, "account"],
    ["a currency it does not keep", { kind: "balance", name: "Wallet", currency: "EUR" }, "currency"],
    ["an account's type it does not know", { kind: "balance", name: "Wallet", currency: "USD", account: "wallet" }, "account"],
    ["owners to see a metric of one's own space", { kind: "sleep", seenBy: "owners" }, "seenBy"],
    ["owners to log a metric of one's own space", { kind: "balance", name: "Wallet", currency: "USD", loggers: "owners" }, "loggers"],
    ["people named on a metric of one's own space", { kind: "balance", name: "Wallet", currency: "USD", people: [{ userId: "anyone", mayLog: true }] }, "people"],
  ])("refuses %s", async (_label, body, place) => {
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, body), 400, "invalid_request", place);
    expect(numbers().metrics).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it.each([
    ["a property it does not know", { kind: "sleep", via: "family" }, undefined],
    ["a kind it does not know", { kind: "temperature" }, "kind"],
    ["no kind", { name: "Sleep" }, "kind"],
    ["a colour that is not one of the kit's", { kind: "sleep", color: "red" }, "color"],
    ["a name of 61 characters", { kind: "sleep", name: "x".repeat(61) }, "name"],
    ["a target below 0", { kind: "sleep", target: -1 }, "target"],
    ["a target per year", { kind: "sleep", target: 1, targetPer: "year" }, "targetPer"],
    ["a model level it does not know", { kind: "sleep", model: "write" }, "model"],
    ["a body that is not JSON", "kind=sleep", undefined],
    // SQLite's length() stops at a NUL character, so the database's own checks would refuse these.
    ["a name with a NUL character", { kind: "own", name: "\u0000" }, "name"],
    ["a unit with a NUL character", { kind: "own", name: "Cups of tea", unit: "cups\u0000" }, "unit"],
  ])("refuses %s", async (_label, body, place) => {
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, body), 400, "invalid_request", place);
    expect(numbers().metrics).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it("gives a metric without a colour the one fewest open metrics have, archived ones left out", async () => {
    const first = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    expect((await w.call(LIN, "PATCH", metricPath(w.linsSpace, first), { archived: true })).status).toBe(200);
    await w.define(LIN, w.linsSpace, { kind: "steps" });
    await w.define(LIN, w.linsSpace, { kind: "mood", color: METRIC_COLORS[1] });
    await w.define(LIN, w.linsSpace, { kind: "weight" });
    expect((await metricsOf(LIN, w.linsSpace)).map((metric) => metric.color)).toEqual([
      METRIC_COLORS[0],
      METRIC_COLORS[0],
      METRIC_COLORS[1],
      METRIC_COLORS[2],
    ]);
  });

  it("holds at most 100 metrics in a space, archived ones among them", async () => {
    const ids: string[] = [];
    for (let n = 0; n < 100; n += 1) ids.push(await w.define(LIN, w.linsSpace, { kind: "own", name: `Count ${n}` }));
    expect((await w.call(LIN, "PATCH", metricPath(w.linsSpace, ids[0] ?? ""), { archived: true })).status).toBe(200);
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "steps" }), 409, "conflict");
    // Another space has room of its own; deleting one makes room in this one.
    await w.define(KIM, w.kimsSpace, { kind: "steps" });
    expect((await w.call(LIN, "DELETE", metricPath(w.linsSpace, ids[0] ?? ""), { confirm: "Count 0" })).status).toBe(204);
    await w.define(LIN, w.linsSpace, { kind: "steps" });
    expect((await metricsOf(LIN, w.linsSpace)).length).toBe(100);
  });

  it("lists a space's metrics to its members alone", async () => {
    await w.define(LIN, w.linsSpace, { kind: "sleep" });
    await expectRefusal(await w.call(SAM, "GET", `/api/spaces/${w.linsSpace}/metrics`), 404, "not_found");
    await expectRefusal(await w.call(NOA, "GET", `/api/spaces/${w.family}/metrics`), 404, "not_found");
    await expectRefusal(await w.call(LIN, "GET", "/api/spaces/nowhere/metrics"), 404, "not_found");
    expect(await metricsOf(KIM, w.family)).toEqual([]);
    expect((await metricsOf(LIN, w.linsSpace)).length).toBe(1);
  });
});

describe("who writes, by space and role", () => {
  it("in a person's own space, that person alone: to anyone else, Sam as the server's and Family's owner too, nothing is there", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const entry = await w.log(LIN, w.linsSpace, sleep, { key: "k1", day: "2026-12-01", value: 420 });
    const before = numbers();
    for (const [method, path, body] of [
      ["GET", `/api/spaces/${w.linsSpace}/metrics`, undefined],
      ["POST", `/api/spaces/${w.linsSpace}/metrics`, { kind: "steps" }],
      ["PATCH", metricPath(w.linsSpace, sleep), { name: "Mine now" }],
      ["DELETE", metricPath(w.linsSpace, sleep), { confirm: "sleep" }],
      ["GET", `${metricPath(w.linsSpace, sleep)}/entries`, undefined],
      ["POST", `${metricPath(w.linsSpace, sleep)}/entries`, { key: "k2", day: "2026-12-01", value: 60 }],
      ["GET", `${metricPath(w.linsSpace, sleep)}/days?from=2026-12-01&to=2026-12-01`, undefined],
      ["PATCH", entryPath(w.linsSpace, entry.id), { value: 60 }],
      ["DELETE", entryPath(w.linsSpace, entry.id), undefined],
      // Her metric and entry by their IDs, through his own space.
      ["GET", `${metricPath(w.samsSpace, sleep)}/entries`, undefined],
      ["PATCH", entryPath(w.samsSpace, entry.id), { value: 60 }],
      ["DELETE", entryPath(w.samsSpace, entry.id), undefined],
    ] as const) {
      for (const who of [SAM, KIM, NOA]) {
        await expectRefusal(await w.call(who, method, path, body), 404, "not_found");
      }
    }
    expect(numbers()).toEqual(before);
    expect(w.errors).toEqual([]);
  });

  it("in a group, its owners define its metrics, of Wealth's kinds alone: accounts, Spending and Income", async () => {
    const account = { kind: "balance", name: "Joint account", currency: "USD" };
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.family}/metrics`, { kind: "spending" }), 403, "forbidden");
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.family}/metrics`, { kind: "steps" }), 403, "forbidden");
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.family}/metrics`, account), 403, "forbidden");
    await expectRefusal(await w.call(SAM, "POST", `/api/spaces/${w.family}/metrics`, { kind: "steps" }), 400, "invalid_request", "kind");
    await expectRefusal(await w.call(SAM, "POST", `/api/spaces/${w.family}/metrics`, { kind: "own", name: "Takeaway nights" }), 400, "invalid_request", "kind");
    await expectRefusal(await w.call(SAM, "POST", `/api/spaces/${w.family}/metrics`, { kind: "balance" }), 400, "invalid_request", "name");
    await expectRefusal(await w.call(NOA, "POST", `/api/spaces/${w.family}/metrics`, account), 404, "not_found");
    expect(numbers().metrics).toEqual([]);
    const id = await w.define(SAM, w.family, { ...account, seenBy: "listed", loggers: "owners", people: [{ userId: w.lin.id, mayLog: true }] });
    const spending = await w.define(SAM, w.family, { kind: "spending", name: "Household", seenBy: "owners" });
    const income = await w.define(SAM, w.family, { kind: "income", loggers: "owners", people: [{ userId: w.kim.id, mayLog: true }] });
    expect((await metricsOf(SAM, w.family)).map(({ id, kind, seenBy, loggers, people }) => ({ id, kind, seenBy, loggers, people }))).toEqual([
      { id, kind: "balance", seenBy: "listed", loggers: "owners", people: [{ userId: w.lin.id, mayLog: true }] },
      { id: spending, kind: "spending", seenBy: "owners", loggers: "members", people: [] },
      { id: income, kind: "income", seenBy: "members", loggers: "owners", people: [{ userId: w.kim.id, mayLog: true }] },
    ]);
  });

  it("in a group, names only its members who are not its owners on its money", async () => {
    const account = { kind: "balance", name: "Joint account", currency: "USD", seenBy: "listed" };
    for (const userId of [w.sam.id, w.noa.id, "nobody"]) {
      await expectRefusal(await w.call(SAM, "POST", `/api/spaces/${w.family}/metrics`, { ...account, people: [{ userId, mayLog: false }] }), 400, "invalid_request", "people");
    }
    expect(numbers().metrics).toEqual([]);
  });

  describe("a group's metric, as Wealth holds one", () => {
    const ACCOUNT = "k-account001";
    beforeEach(() => {
      w.db
        .prepare(
          `INSERT INTO metrics (space_id, id, created_by, kind, name, currency, daily, better, color, created_at, updated_at)
           VALUES (?, ?, ?, 'balance', 'Joint account', 'USD', 'last', 'higher', 'green', ?, ?)`,
        )
        .run(w.family, ACCOUNT, w.sam.id, "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
      const entry = w.db.prepare(
        `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, currency, source, source_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'USD', 'hand', ?, ?, ?)`,
      );
      entry.run(w.family, "e-kims000001", ACCOUNT, w.kim.id, "2026-11-20", 120_000, "kim-1", "2026-11-20T00:00:00.000Z", "2026-11-20T00:00:00.000Z");
      entry.run(w.family, "e-lins000001", ACCOUNT, w.lin.id, "2026-11-21", 125_000, "lin-1", "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    });

    it("is seen by every member, and by nobody outside the group", async () => {
      for (const who of [SAM, LIN, KIM]) expect((await metricsOf(who, w.family)).map((metric) => metric.name)).toEqual(["Joint account"]);
      await expectRefusal(await w.call(NOA, "GET", `${metricPath(w.family, ACCOUNT)}/entries`), 404, "not_found");
      const { entries } = entryListSchema.parse(await (await w.call(KIM, "GET", `${metricPath(w.family, ACCOUNT)}/entries`)).json());
      expect(entries.map((entry) => entry.id)).toEqual(["e-lins000001", "e-kims000001"]);
    });

    it("is changed and deleted by the group's owners, and logged to by everyone who sees it", async () => {
      await expectRefusal(await w.call(LIN, "PATCH", metricPath(w.family, ACCOUNT), { name: "Lin's now" }), 403, "forbidden");
      await expectRefusal(await w.call(KIM, "DELETE", metricPath(w.family, ACCOUNT), { confirm: "Joint account" }), 403, "forbidden");
      await expectRefusal(await w.call(NOA, "PATCH", metricPath(w.family, ACCOUNT), { name: "Noa's now" }), 404, "not_found");
      // Its loggers are its members, where every metric starts: an owner and a member log alike.
      for (const [who, key] of [[SAM, "k1"], [KIM, "k2"]] as const) {
        const logged = await w.call(who, "POST", `${metricPath(w.family, ACCOUNT)}/entries`, { key, day: "2026-12-01", value: 100 });
        expect(logged.status).toBe(201);
      }
      const changed = await w.call(SAM, "PATCH", metricPath(w.family, ACCOUNT), { name: "Household" });
      expect(changed.status).toBe(200);
      expect(((await changed.json()) as Metric).name).toBe("Household");
      // An account keeps a name.
      await expectRefusal(await w.call(SAM, "PATCH", metricPath(w.family, ACCOUNT), { name: null }), 400, "invalid_request", "name");
      expect((await w.call(SAM, "DELETE", metricPath(w.family, ACCOUNT), { confirm: "Household" })).status).toBe(204);
      expect(numbers()).toEqual({ metrics: [], entries: [] });
    });

    it("is logged by its owners and the people they chose, once its owners log it", async () => {
      expect((await w.call(SAM, "PATCH", metricPath(w.family, ACCOUNT), { loggers: "owners", people: [{ userId: w.lin.id, mayLog: true }, { userId: w.kim.id, mayLog: false }] })).status).toBe(200);
      const log = (who: string, key: string) => w.call(who, "POST", `${metricPath(w.family, ACCOUNT)}/entries`, { key, day: "2026-12-01", value: 100 });
      expect((await log(SAM, "k1")).status).toBe(201);
      expect((await log(LIN, "k2")).status).toBe(201);
      await expectRefusal(await log(KIM, "k3"), 403, "forbidden");
      // Kim still sees it, as every member does, and what she wrote before stays hers to change.
      expect((await metricsOf(KIM, w.family)).map((metric) => metric.id)).toEqual([ACCOUNT]);
      expect((await w.call(KIM, "PATCH", entryPath(w.family, "e-kims000001"), { value: 121_000 })).status).toBe(200);
      expect(rows("SELECT created_by AS writer, count(*) AS n FROM entries WHERE space_id = ? GROUP BY created_by", w.family)).toEqual(
        expect.arrayContaining([
          { writer: w.kim.id, n: 1 },
          { writer: w.lin.id, n: 2 },
          { writer: w.sam.id, n: 1 },
        ]),
      );
    });

    it("has each entry changed and deleted by its writer or an owner, and by no other member", async () => {
      await expectRefusal(await w.call(LIN, "PATCH", entryPath(w.family, "e-kims000001"), { value: 1 }), 404, "not_found");
      await expectRefusal(await w.call(KIM, "DELETE", entryPath(w.family, "e-lins000001")), 404, "not_found");
      expect((await w.call(KIM, "PATCH", entryPath(w.family, "e-kims000001"), { value: 121_000 })).status).toBe(200);
      expect((await w.call(SAM, "PATCH", entryPath(w.family, "e-kims000001"), { note: "Checked" })).status).toBe(200);
      expect((await w.call(LIN, "DELETE", entryPath(w.family, "e-lins000001"))).status).toBe(204);
      expect((await w.call(SAM, "DELETE", entryPath(w.family, "e-kims000001"))).status).toBe(204);
      expect(numbers().entries).toEqual([]);
    });

    it("has an entry's new day checked against its writer's today, also when an owner changes it", async () => {
      // 23:05 UTC on 30 November: 1 December in Shanghai, still 30 November in Los Angeles.
      w.setNow("2026-11-30T23:05:00.000Z");
      await w.setZone(LIN, "Asia/Shanghai");
      await w.setZone(KIM, "America/Los_Angeles");
      await w.setZone(SAM, "America/Los_Angeles");
      // Lin's latest day is 2 December, a day after Sam's own latest.
      expect((await w.call(SAM, "PATCH", entryPath(w.family, "e-lins000001"), { day: "2026-12-02" })).status).toBe(200);
      await expectRefusal(await w.call(SAM, "PATCH", entryPath(w.family, "e-lins000001"), { day: "2026-12-03" }), 400, "invalid_request", "day");
      // Kim's latest day is 1 December, a day before Sam's own latest once he is in Shanghai.
      await w.setZone(SAM, "Asia/Shanghai");
      await expectRefusal(await w.call(SAM, "PATCH", entryPath(w.family, "e-kims000001"), { day: "2026-12-02" }), 400, "invalid_request", "day");
      expect(rows("SELECT id, day FROM entries ORDER BY id")).toEqual([
        { id: "e-kims000001", day: "2026-11-20" },
        { id: "e-lins000001", day: "2026-12-02" },
      ]);
    });
  });
});

describe("changing a metric", () => {
  let sleep: string;
  beforeEach(async () => {
    sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", name: "Night", target: 450 });
  });
  const patch = async (body: unknown) => {
    const response = await w.call(LIN, "PATCH", metricPath(w.linsSpace, sleep), body);
    expect(response.status, await response.clone().text()).toBe(200);
    return metricSchema.strict().parse(await response.json());
  };

  it("changes what is sent, and nothing else, and answers with the metric as it now is", async () => {
    w.setNow("2026-12-02T08:00:00.000Z");
    expect(await patch({ target: 480, targetPer: "week", better: "lower", color: "pink", model: "hidden", position: 7 })).toMatchObject({
      name: "Night",
      target: 480,
      targetPer: "week",
      better: "lower",
      color: "pink",
      model: "hidden",
      position: 7,
      createdAt: "2026-12-01T04:00:00.000Z",
      updatedAt: "2026-12-02T08:00:00.000Z",
    });
    // Null takes back the name, which is the kind's again, and the target.
    expect(await patch({ name: null, target: null })).toMatchObject({ name: null, target: null, targetPer: "week" });
    // Nothing sent is nothing changed, the time of the change included.
    w.setNow("2026-12-03T08:00:00.000Z");
    expect(await patch({})).toMatchObject({ updatedAt: "2026-12-02T08:00:00.000Z" });
  });

  it("archives it, keeping when it was first archived, and opens it again", async () => {
    w.setNow("2026-12-02T08:00:00.000Z");
    expect((await patch({ archived: true })).archivedAt).toBe("2026-12-02T08:00:00.000Z");
    w.setNow("2026-12-03T08:00:00.000Z");
    expect((await patch({ archived: true })).archivedAt).toBe("2026-12-02T08:00:00.000Z");
    expect((await patch({ archived: false })).archivedAt).toBe(null);
  });

  it("keeps its kind, how its day adds up, and a name for a metric of one's own", async () => {
    for (const body of [{ kind: "steps" }, { daily: "mean" }, { unit: "h" }, { name: "" }, { name: "\u0000" }, { position: -1 }, { position: 1.5 }]) {
      expect((await w.call(LIN, "PATCH", metricPath(w.linsSpace, sleep), body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(w.errors).toEqual([]);
    const own = await w.define(LIN, w.linsSpace, { kind: "own", name: "Cups of tea" });
    await expectRefusal(await w.call(LIN, "PATCH", metricPath(w.linsSpace, own), { name: null }), 400, "invalid_request", "name");
    expect(rows("SELECT kind, daily, name FROM metrics ORDER BY position")).toEqual([
      { kind: "sleep", daily: "sum", name: "Night" },
      { kind: "own", daily: "sum", name: "Cups of tea" },
    ]);
  });
});

describe("deleting a metric", () => {
  it("wants its name, trimmed and case for case, and then takes its whole history with it", async () => {
    const night = await w.define(LIN, w.linsSpace, { kind: "sleep", name: "Night" });
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    await w.log(LIN, w.linsSpace, night, { key: "a", day: "2026-11-30", value: 400 });
    await w.log(LIN, w.linsSpace, night, { key: "b", day: "2026-12-01", value: 420 });
    await w.log(LIN, w.linsSpace, steps, { key: "c", day: "2026-12-01", value: 9000 });
    const before = numbers();
    for (const body of [undefined, {}, { confirm: "" }, { confirm: "night" }, { confirm: "Sleep" }, { confirm: "sleep" }, { confirm: "Night!" }]) {
      await expectRefusal(await w.call(LIN, "DELETE", metricPath(w.linsSpace, night), body), 409, "confirm_required", "confirm");
    }
    await expectRefusal(await w.call(LIN, "DELETE", metricPath(w.linsSpace, night), { confirm: "Night", also: true }), 400, "invalid_request");
    expect(numbers()).toEqual(before);

    expect((await w.call(LIN, "DELETE", metricPath(w.linsSpace, night), { confirm: "  Night " })).status).toBe(204);
    expect(rows("SELECT metric_id AS metricId, value FROM entries")).toEqual([{ metricId: steps, value: 9000 }]);
    await expectRefusal(await w.call(LIN, "GET", `${metricPath(w.linsSpace, night)}/entries`), 404, "not_found");

    // A metric with no name of its own is confirmed by its kind, in no language.
    await expectRefusal(await w.call(LIN, "DELETE", metricPath(w.linsSpace, steps), { confirm: "Steps" }), 409, "confirm_required", "confirm");
    await expectRefusal(await w.call(LIN, "DELETE", metricPath(w.linsSpace, steps), { confirm: "步数" }), 409, "confirm_required", "confirm");
    expect((await w.call(LIN, "DELETE", metricPath(w.linsSpace, steps), { confirm: "steps" })).status).toBe(204);
    expect(numbers()).toEqual({ metrics: [], entries: [] });
  });
});

describe("logging a value", () => {
  let sleep: string;
  beforeEach(async () => {
    sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
  });
  const post = (body: unknown, who = LIN, metricId = sleep, spaceId = w.linsSpace) =>
    w.call(who, "POST", `${metricPath(spaceId, metricId)}/entries`, body);

  it("keeps it by hand, as the person's, and answers 201 with the entry", async () => {
    const response = await post({ key: "device-1", day: "2026-12-01", at: "2026-12-01T07:05:00+08:00", value: 390, tag: " Nap ", note: " Woke at six " });
    expect(response.status).toBe(201);
    const entry = entrySchema.strict().parse(await response.json());
    expect(entry).toEqual({
      id: entry.id,
      metricId: sleep,
      day: "2026-12-01",
      at: "2026-12-01T07:05:00+08:00",
      value: 390,
      currency: null,
      tag: "Nap",
      note: "Woke at six",
      source: "hand",
      createdBy: w.lin.id,
      createdAt: "2026-12-01T04:00:00.000Z",
      updatedAt: "2026-12-01T04:00:00.000Z",
    });
    expect(entry.id).toMatch(/^e-[0-9a-z]{10}$/);
    expect(rows("SELECT space_id, source, source_key, currency FROM entries")).toEqual([
      { space_id: w.linsSpace, source: "hand", source_key: "device-1", currency: null },
    ]);
  });

  it("keeps a key sent twice once, answering 200 with the entry first kept", async () => {
    const first = await post({ key: "device-1", day: "2026-12-01", value: 390 });
    expect(first.status).toBe(201);
    const kept = await first.json();
    w.setNow("2026-12-01T05:00:00.000Z");
    for (const body of [{ key: "device-1", day: "2026-12-01", value: 390 }, { key: "device-1", day: "2026-11-30", value: 500, note: "Changed my mind" }]) {
      const again = await post(body);
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual(kept);
    }
    expect(rows("SELECT count(*) AS n FROM entries")).toEqual([{ n: 1 }]);
    // Another metric's key is its own.
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    expect((await post({ key: "device-1", day: "2026-12-01", value: 9000 }, LIN, steps)).status).toBe(201);
  });

  it("keeps a key per source: one the phone sent is not a log by hand sent again", async () => {
    w.db
      .prepare(
        `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
         VALUES (?, 'e-phone00001', ?, ?, '2026-12-01', 400, 'apple_health', 'device-1', ?, ?)`,
      )
      .run(w.linsSpace, sleep, w.lin.id, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
    expect((await post({ key: "device-1", day: "2026-12-01", value: 390 })).status).toBe(201);
    expect(rows("SELECT source, value FROM entries ORDER BY source")).toEqual([
      { source: "apple_health", value: 400 },
      { source: "hand", value: 390 },
    ]);
  });

  it("refuses a key another person used for the metric, as two people logging to a group's will", async () => {
    w.db
      .prepare(
        `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
         VALUES (?, 'e-someone001', ?, ?, '2026-12-01', 400, 'hand', 'shared-key', ?, ?)`,
      )
      .run(w.linsSpace, sleep, w.kim.id, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
    await expectRefusal(await post({ key: "shared-key", day: "2026-12-01", value: 390 }), 409, "conflict", "key");
    expect(rows("SELECT id FROM entries")).toEqual([{ id: "e-someone001" }]);
  });

  it("keeps a log a device sent for the person signed in, and answers one it kept for anyone else as an ended sign-in, keeping nothing", async () => {
    const spending = await w.define(SAM, w.family, { kind: "spending" });
    const loggedBy = (userId: string) => ({ [LOGGED_BY_HEADER]: userId });
    // Lin logged on a tablet Sam has signed in on since: her logs are neither turned down in her own space nor kept as his in Family's.
    await expectRefusal(await w.call(SAM, "POST", `${metricPath(w.linsSpace, sleep)}/entries`, { key: "device-1", day: "2026-12-01", value: 390 }, loggedBy(w.lin.id)), 401, "unauthenticated");
    await expectRefusal(await w.call(SAM, "POST", `${metricPath(w.family, spending)}/entries`, { key: "device-2", day: "2026-12-01", value: 3500 }, loggedBy(w.lin.id)), 401, "unauthenticated");
    expect(rows("SELECT id FROM entries")).toEqual([]);
    // Signed in again as Lin, they are kept, as hers.
    expect((await w.call(LIN, "POST", `${metricPath(w.linsSpace, sleep)}/entries`, { key: "device-1", day: "2026-12-01", value: 390 }, loggedBy(w.lin.id))).status).toBe(201);
    expect((await w.call(LIN, "POST", `${metricPath(w.family, spending)}/entries`, { key: "device-2", day: "2026-12-01", value: 3500 }, loggedBy(w.lin.id))).status).toBe(201);
    expect(rows("SELECT source_key, created_by FROM entries ORDER BY source_key")).toEqual([
      { source_key: "device-1", created_by: w.lin.id },
      { source_key: "device-2", created_by: w.lin.id },
    ]);
  });

  it("takes a day up to one day after the writer's own today, in their own zone, and any day before", async () => {
    // 23:05 UTC on 30 November: 1 December in Shanghai, still 30 November in Los Angeles and in UTC.
    w.setNow("2026-11-30T23:05:00.000Z");
    await w.setZone(LIN, "Asia/Shanghai");
    await w.setZone(SAM, "America/Los_Angeles");
    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    const kimsSleep = await w.define(KIM, w.kimsSpace, { kind: "sleep" });
    let n = 0;
    const tryDay = (who: string, metricId: string, spaceId: string, day: string) => post({ key: `key-${(n += 1)}`, day, value: 400 }, who, metricId, spaceId);

    for (const day of ["2026-12-02", "2026-12-01", "2020-01-01"]) expect((await tryDay(LIN, sleep, w.linsSpace, day)).status, day).toBe(201);
    await expectRefusal(await tryDay(LIN, sleep, w.linsSpace, "2026-12-03"), 400, "invalid_request", "day");
    expect((await tryDay(SAM, samsSleep, w.samsSpace, "2026-12-01")).status).toBe(201);
    await expectRefusal(await tryDay(SAM, samsSleep, w.samsSpace, "2026-12-02"), 400, "invalid_request", "day");
    // Kim has no zone yet: her days are UTC's.
    expect((await tryDay(KIM, kimsSleep, w.kimsSpace, "2026-12-01")).status).toBe(201);
    await expectRefusal(await tryDay(KIM, kimsSleep, w.kimsSpace, "2026-12-02"), 400, "invalid_request", "day");
  });

  it.each([
    ["30 February", { day: "2026-02-30" }, "day"],
    ["a day not written as one", { day: "1 Dec 2026" }, "day"],
    ["a time without its offset", { at: "2026-12-01T07:05:00" }, "at"],
    ["a value that is not a number", { value: "390" }, "value"],
    ["an empty key", { key: "" }, "key"],
    ["a key of 101 characters", { key: "x".repeat(101) }, "key"],
    ["a tag of 41 characters", { tag: "x".repeat(41) }, "tag"],
    ["a note of 501 characters", { note: "x".repeat(501) }, "note"],
    ["a currency, which Spending and Income alone take", { currency: "USD" }, "currency"],
    ["a currency it does not keep", { currency: "EUR" }, "currency"],
    // SQLite's length() stops at a NUL character, so the database's own checks would refuse these.
    ["a key with a NUL character", { key: "\u0000" }, "key"],
    ["a tag with a NUL character", { tag: "\u0000Nap" }, "tag"],
  ])("refuses %s", async (_label, change, place) => {
    await expectRefusal(await post({ key: "device-1", day: "2026-12-01", value: 390, ...change }), 400, "invalid_request", place);
    expect(numbers().entries).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it("takes a value within its kind's range, a whole number where the kind counts, and refuses any other", async () => {
    const kinds = METRIC_KINDS.filter((kind) => !isWealth(kind));
    for (const kind of kinds) {
      const metricId = await w.define(LIN, w.linsSpace, kind === "own" ? { kind, name: "Own" } : { kind });
      const { min, max, whole } = KINDS[kind];
      let n = 0;
      const tryValue = (value: number) => post({ key: `${kind}-${(n += 1)}`, day: "2026-12-01", value }, LIN, metricId);
      for (const value of [min, max, whole ? Math.round((min + max) / 2) : (min + max) / 2 + 0.25]) {
        expect((await tryValue(value)).status, `${kind} ${value}`).toBe(201);
      }
      for (const value of [min - 1, max + 1, ...(whole ? [min + 0.5] : [])]) {
        await expectRefusal(await tryValue(value), 400, "invalid_request", "value");
      }
    }
    // The ranges the plan names.
    expect([KINDS.steps.max, KINDS.weight.min, KINDS.weight.max, KINDS.sleep.max]).toEqual([200_000, 2, 400, 24 * 60]);
  });

  it("keeps an empty note as none, and takes a log to an archived metric, as a device that was offline sends it", async () => {
    expect((await w.call(LIN, "PATCH", metricPath(w.linsSpace, sleep), { archived: true })).status).toBe(200);
    const entry = await w.log(LIN, w.linsSpace, sleep, { key: "late", day: "2026-11-30", value: 400, note: "   " });
    expect(rows("SELECT id, note FROM entries")).toEqual([{ id: entry.id, note: null }]);
  });
});

describe("logging spending and income", () => {
  let spending: string;
  let income: string;
  beforeEach(async () => {
    spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    income = await w.define(LIN, w.linsSpace, { kind: "income" });
  });
  const post = (body: unknown, metricId = spending, who = LIN, spaceId = w.linsSpace) => w.call(who, "POST", `${metricPath(spaceId, metricId)}/entries`, body);

  it("keeps each entry in the currency it was spent or earned in, with its category and note", async () => {
    const lunch = await post({ key: "lunch", day: "2026-12-01", value: 3500, currency: "CNY", tag: " food ", note: "Noodles" });
    expect(lunch.status).toBe(201);
    expect(entrySchema.strict().parse(await lunch.json())).toMatchObject({ metricId: spending, value: 3500, currency: "CNY", tag: "food", note: "Noodles" });
    const pay = await post({ key: "pay", day: "2026-12-01", value: 500_000, currency: "USD", tag: "salary" }, income);
    expect(pay.status).toBe(201);
    expect(rows("SELECT metric_id AS metricId, value, currency, tag FROM entries ORDER BY value")).toEqual([
      { metricId: spending, value: 3500, currency: "CNY", tag: "food" },
      { metricId: income, value: 500_000, currency: "USD", tag: "salary" },
    ]);
    // Sent again, the same entry, whatever currency the second time names.
    const again = await post({ key: "lunch", day: "2026-12-01", value: 3500, currency: "USD", tag: "food" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { currency: string }).currency).toBe("CNY");
  });

  it("keeps an entry sent without a currency in the writer's own: chosen, else by their language", async () => {
    // Lin has chosen none, and reads Hearth in Chinese: yuan; in English, dollars.
    expect(((await (await post({ key: "a", day: "2026-12-01", value: 1200 })).json()) as { currency: string }).currency).toBe("CNY");
    expect((await w.call(LIN, "PATCH", "/api/me", { locale: "en" })).status).toBe(200);
    expect(((await (await post({ key: "b", day: "2026-12-01", value: 1200 })).json()) as { currency: string }).currency).toBe("USD");
    expect((await w.call(LIN, "PATCH", "/api/me", { currency: "CNY" })).status).toBe(200);
    expect(((await (await post({ key: "c", day: "2026-12-01", value: 1200 }, income)).json()) as { currency: string }).currency).toBe("CNY");
  });

  it("takes whole cents or fen from 0 to under 10^12, and refuses a currency it does not keep", async () => {
    for (const value of [0, 999_999_999_999]) expect((await post({ key: `v${value}`, day: "2026-12-01", value, currency: "CNY" })).status).toBe(201);
    for (const value of [-1, 12.5, 1e12]) {
      await expectRefusal(await post({ key: `bad${value}`, day: "2026-12-01", value, currency: "CNY" }), 400, "invalid_request", "value");
    }
    await expectRefusal(await post({ key: "eur", day: "2026-12-01", value: 100, currency: "EUR" }), 400, "invalid_request", "currency");
    // An account's entries are in its own currency: none other is taken.
    const wallet = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Wallet", currency: "USD" });
    await expectRefusal(await post({ key: "w", day: "2026-12-01", value: 100, currency: "USD" }, wallet), 400, "invalid_request", "currency");
    expect(rows("SELECT count(*) AS n FROM entries")).toEqual([{ n: 2 }]);
  });

  it("has an entry's amount and currency changed together, and no other kind's currency", async () => {
    const lunch = (await (await post({ key: "lunch", day: "2026-12-01", value: 3500, currency: "CNY", tag: "food" })).json()) as { id: string };
    const changed = await w.call(LIN, "PATCH", entryPath(w.linsSpace, lunch.id), { value: 550, currency: "USD" });
    expect(changed.status).toBe(200);
    expect(entrySchema.strict().parse(await changed.json())).toMatchObject({ value: 550, currency: "USD", tag: "food" });
    // Left out, it stays; one Hearth does not keep is refused.
    expect(await (await w.call(LIN, "PATCH", entryPath(w.linsSpace, lunch.id), { value: 600 })).json()).toMatchObject({ value: 600, currency: "USD" });
    await expectRefusal(await w.call(LIN, "PATCH", entryPath(w.linsSpace, lunch.id), { currency: "EUR" }), 400, "invalid_request", "currency");
    // An account's entries keep its currency, and any other kind has none.
    const wallet = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Wallet", currency: "USD" });
    const balance = await w.log(LIN, w.linsSpace, wallet, { key: "w", day: "2026-12-01", value: 10_000 });
    await expectRefusal(await w.call(LIN, "PATCH", entryPath(w.linsSpace, balance.id), { currency: "CNY" }), 400, "invalid_request", "currency");
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const night = await w.log(LIN, w.linsSpace, sleep, { key: "s", day: "2026-12-01", value: 420 });
    await expectRefusal(await w.call(LIN, "PATCH", entryPath(w.linsSpace, night.id), { currency: "USD", value: 400 }), 400, "invalid_request", "currency");
    expect(rows("SELECT value, currency FROM entries ORDER BY value")).toEqual([
      { value: 420, currency: null },
      { value: 600, currency: "USD" },
      { value: 10_000, currency: "USD" },
    ]);
  });

  it("is logged to a group's Spending by whoever may log it, each entry by its writer", async () => {
    const household = await w.define(SAM, w.family, { kind: "spending", name: "Household", loggers: "owners", people: [{ userId: w.lin.id, mayLog: true }] });
    expect((await post({ key: "lin-1", day: "2026-12-01", value: 4200, currency: "CNY", tag: "groceries" }, household, LIN, w.family)).status).toBe(201);
    expect((await post({ key: "sam-1", day: "2026-12-01", value: 1500, currency: "USD", tag: "food" }, household, SAM, w.family)).status).toBe(201);
    await expectRefusal(await post({ key: "kim-1", day: "2026-12-01", value: 100 }, household, KIM, w.family), 403, "forbidden");
    await expectRefusal(await post({ key: "noa-1", day: "2026-12-01", value: 100 }, household, NOA, w.family), 404, "not_found");
    expect(rows("SELECT created_by AS writer, currency FROM entries WHERE space_id = ? ORDER BY value", w.family)).toEqual([
      { writer: w.sam.id, currency: "USD" },
      { writer: w.lin.id, currency: "CNY" },
    ]);
  });
});

describe("changing and deleting an entry", () => {
  let sleep: string;
  let entryId: string;
  beforeEach(async () => {
    await w.setZone(LIN, "Asia/Shanghai");
    sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    entryId = (await w.log(LIN, w.linsSpace, sleep, { key: "k1", day: "2026-12-01", at: "2026-12-01T07:05:00+08:00", value: 390, tag: "Night", note: "Woke at six" })).id;
  });
  const change = (body: unknown) => w.call(LIN, "PATCH", entryPath(w.linsSpace, entryId), body);

  it("changes what is sent, null taking away a time, a tag or a note, and answers with the entry as it now is", async () => {
    w.setNow("2026-12-01T05:00:00.000Z");
    const changed = await change({ value: 420, day: "2026-11-30" });
    expect(changed.status).toBe(200);
    expect(entrySchema.strict().parse(await changed.json())).toMatchObject({
      id: entryId,
      day: "2026-11-30",
      value: 420,
      at: "2026-12-01T07:05:00+08:00",
      tag: "Night",
      note: "Woke at six",
      createdAt: "2026-12-01T04:00:00.000Z",
      updatedAt: "2026-12-01T05:00:00.000Z",
    });
    const cleared = await change({ at: null, tag: null, note: "" });
    expect(await cleared.json()).toMatchObject({ at: null, tag: null, note: null, value: 420 });
    expect(await (await change({ note: null, tag: " Nap " })).json()).toMatchObject({ note: null, tag: "Nap" });
  });

  it("checks a change as a new entry is checked", async () => {
    // 04:00 UTC is noon of 1 December in Shanghai: 2 December is the latest day.
    expect((await change({ day: "2026-12-02" })).status).toBe(200);
    await expectRefusal(await change({ day: "2026-12-03" }), 400, "invalid_request", "day");
    await expectRefusal(await change({ day: "2026-02-30" }), 400, "invalid_request", "day");
    await expectRefusal(await change({ value: 1441 }), 400, "invalid_request", "value");
    await expectRefusal(await change({ value: 30, metricId: "k-other00001" }), 400, "invalid_request");
    await expectRefusal(await change({ tag: "Nap\u0000" }), 400, "invalid_request", "tag");
    expect(rows("SELECT day, value, tag FROM entries")).toEqual([{ day: "2026-12-02", value: 390, tag: "Night" }]);
    expect(w.errors).toEqual([]);
  });

  it("deletes it, once", async () => {
    expect((await w.call(LIN, "DELETE", entryPath(w.linsSpace, entryId))).status).toBe(204);
    await expectRefusal(await w.call(LIN, "DELETE", entryPath(w.linsSpace, entryId)), 404, "not_found");
    await expectRefusal(await change({ value: 400 }), 404, "not_found");
    expect(numbers().entries).toEqual([]);
  });
});

describe("reading a metric's entries", () => {
  let sleep: string;
  beforeEach(async () => {
    sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
  });
  const read = async (query = "") => {
    const response = await w.call(LIN, "GET", `${metricPath(w.linsSpace, sleep)}/entries${query}`);
    expect(response.status, await response.clone().text()).toBe(200);
    return entryListSchema.strict().parse(await response.json()).entries.map((entry) => entrySchema.strict().parse(entry));
  };

  it("gives them the newest first, by day and then as written, from and to the days asked, both included", async () => {
    const at = (hour: number) => `2026-12-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
    for (const [hour, key, day] of [
      [1, "a", "2026-11-29"],
      [2, "b", "2026-12-01"],
      [3, "c", "2026-11-30"],
      [4, "d", "2026-12-01"],
    ] as const) {
      w.setNow(at(hour));
      await w.log(LIN, w.linsSpace, sleep, { key, day, value: 400 + hour });
    }
    expect((await read()).map((entry) => entry.value)).toEqual([404, 402, 403, 401]);
    expect((await read("?from=2026-11-30")).map((entry) => entry.day)).toEqual(["2026-12-01", "2026-12-01", "2026-11-30"]);
    expect((await read("?to=2026-11-30")).map((entry) => entry.day)).toEqual(["2026-11-30", "2026-11-29"]);
    expect((await read("?from=2026-11-30&to=2026-11-30")).map((entry) => entry.value)).toEqual([403]);
    expect(await read("?from=2026-10-01&to=2026-10-31")).toEqual([]);
  });

  it("gives at most 1000, the newest", async () => {
    const insert = w.db.prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, date('2026-12-01', '-' || ? || ' days'), ?, 'hand', ?, ?, ?)`,
    );
    w.db.transaction(() => {
      for (let n = 0; n < 1005; n += 1) {
        insert.run(w.linsSpace, `e-${String(n).padStart(10, "0")}`, sleep, w.lin.id, n, n, `key-${n}`, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
      }
    })();
    const entries = await read();
    expect(entries.length).toBe(1000);
    expect([entries[0]?.value, entries[999]?.value]).toEqual([0, 999]);
  });

  it.each([
    ["a first day after the last", "?from=2026-12-02&to=2026-12-01", "to"],
    ["a day that does not exist", "?from=2026-02-30", "from"],
    ["something it does not know", "?from=2026-12-01&limit=5", undefined],
  ])("refuses %s", async (_label, query, place) => {
    await expectRefusal(await w.call(LIN, "GET", `${metricPath(w.linsSpace, sleep)}/entries${query}`), 400, "invalid_request", place);
  });
});

describe("a value logged a moment ago", () => {
  it("is found for its writer, metric and value alone, of any day and source, the newest first, and not from before the moment asked", async () => {
    const spending = await w.define(SAM, w.family, { kind: "spending" });
    const income = await w.define(SAM, w.family, { kind: "income" });
    const samsSteps = await w.define(SAM, w.samsSpace, { kind: "steps" });
    const at = (iso: string) => w.setNow(iso);
    at("2026-12-01T04:00:00.000Z");
    const old = await w.log(SAM, w.family, spending, { key: "a", day: "2026-11-20", value: 3550, currency: "USD" });
    at("2026-12-01T04:01:00.000Z");
    const lins = await w.log(LIN, w.family, spending, { key: "b", day: "2026-12-01", value: 3550, currency: "CNY" });
    at("2026-12-01T04:02:00.000Z");
    const newer = await w.log(SAM, w.family, spending, { key: "c", day: "2026-12-02", value: 3550, currency: "CNY", note: "Again" });
    await w.log(SAM, w.family, income, { key: "d", day: "2026-12-01", value: 3550 });
    await w.log(SAM, w.samsSpace, samsSteps, { key: "e", day: "2026-12-01", value: 3550 });

    const look = (over: Partial<Parameters<typeof recentDouble>[1]> = {}) =>
      recentDouble(w.db, { spaceId: w.family, metricId: spending, createdBy: w.sam.id, value: 3550, since: "2026-12-01T04:00:00.000Z", ...over })?.id ?? null;
    // Sam's own, the one written last, whatever its day or currency.
    expect(look()).toBe(newer.id);
    // From an instant on, that instant included.
    expect(look({ since: "2026-12-01T04:02:00.000Z" })).toBe(newer.id);
    expect(look({ since: "2026-12-01T04:02:00.001Z" })).toBeNull();
    // Lin's is hers alone, though it is in the same metric of the same group.
    expect(look({ createdBy: w.lin.id })).toBe(lins.id);
    expect(look({ createdBy: w.kim.id })).toBeNull();
    // Another value, another metric, another space: nothing.
    expect(look({ value: 3551 })).toBeNull();
    expect(look({ metricId: samsSteps })).toBeNull();
    expect(look({ spaceId: w.samsSpace })).toBeNull();
    expect(look({ spaceId: w.samsSpace, metricId: samsSteps })).not.toBeNull();
    // Once the newer one is gone, the older is the double.
    expect((await w.call(SAM, "DELETE", `/api/spaces/${w.family}/entries/${newer.id}`)).status).toBe(204);
    expect(look()).toBe(old.id);
  });
});
