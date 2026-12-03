/**
 * Net worth and Wealth's routes (docs/quantified.md, "Wealth"): the line as
 * Money's `lineOn` drew it, today's net worth carried from each account's
 * last balance, ≈ at the space's rate in the viewer's currency, assets and
 * debts by sign, never across spaces; "Update balances", all or none; the
 * rate; the notice of a move, for owners. Sample people and numbers only.
 */
import { balancesOnDaySchema, balancesResponseSchema, LOGGED_BY_HEADER, wealthSchema, type Wealth } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import type { BalanceDay } from "../numbers/series";
import { expectRefusal, numbersWorld, type NumbersWorld } from "../numbers/test-numbers";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { balanceOn, convert, lineDays, lineOn, worthCurrency, worthLine, worthOf } from "./worth";

const written = (day: string, value: number): BalanceDay => ({ day, value, moved: false });
const moved = (day: string, value: number): BalanceDay => ({ day, value, moved: true });

describe("an account's line, as Money's lineOn drew it", () => {
  const days = [written("2026-11-01", 1000), written("2026-11-11", 2000), moved("2026-11-15", 1500), written("2026-11-20", 3000)];

  it("goes straight between two balances written as balances", () => {
    expect(["2026-11-01", "2026-11-02", "2026-11-06", "2026-11-10", "2026-11-11"].map((day) => lineOn(days, day))).toEqual([1000, 1100, 1500, 1900, 2000]);
    // Rounded to a whole cent, as Money rounded.
    expect(lineOn([written("2026-11-01", 0), written("2026-11-04", 100)], "2026-11-02")).toBe(33);
  });

  it("stays flat until a day an entry moved it, and after it until the next balance", () => {
    expect(["2026-11-12", "2026-11-14"].map((day) => lineOn(days, day))).toEqual([2000, 2000]);
    expect(["2026-11-15", "2026-11-16", "2026-11-19", "2026-11-20"].map((day) => lineOn(days, day))).toEqual([1500, 1500, 1500, 3000]);
  });

  it("is flat at its first value before its first day, so an old account written down today makes no jump, and at its last after it", () => {
    expect(lineOn(days, "2020-01-01")).toBe(1000);
    expect(lineOn(days, "2099-01-01")).toBe(3000);
    expect(lineOn([], "2026-11-01")).toBeNull();
  });

  it("gives an account's balance on a day as its last on or before it, and none before its first", () => {
    expect(balanceOn(days, "2026-11-17")).toEqual(moved("2026-11-15", 1500));
    expect(balanceOn(days, "2026-11-20")).toEqual(written("2026-11-20", 3000));
    expect(balanceOn(days, "2026-10-31")).toBeNull();
  });
});

describe("net worth", () => {
  it("adds up today's balances by sign, exactly in one currency", () => {
    const worth = worthOf(
      [
        { currency: "USD", balance: 120_000 },
        { currency: "USD", balance: -45_050 },
        { currency: "USD", balance: null },
      ],
      "USD",
      null,
    );
    expect(worth).toEqual({
      byCurrency: [{ currency: "USD", assets: 120_000, debts: -45_050, total: 74_950 }],
      worth: { currency: "USD", assets: 120_000, debts: -45_050, total: 74_950, approximate: false },
    });
  });

  it("adds dollars and yuan ≈ in the viewer's currency at the space's rate, each currency's own beside", () => {
    const accounts = [
      { currency: "USD" as const, balance: 100_000 },
      { currency: "CNY" as const, balance: 720_000 },
      { currency: "CNY" as const, balance: -144_000 },
    ];
    expect(worthOf(accounts, "CNY", 7.2)).toEqual({
      byCurrency: [
        { currency: "USD", assets: 100_000, debts: 0, total: 100_000 },
        { currency: "CNY", assets: 720_000, debts: -144_000, total: 576_000 },
      ],
      worth: { currency: "CNY", assets: 1_440_000, debts: -144_000, total: 1_296_000, approximate: true },
    });
    expect(worthOf(accounts, "USD", 7.2).worth).toEqual({ currency: "USD", assets: 200_000, debts: -20_000, total: 180_000, approximate: true });
    // Without a rate, two currencies are not added together; one alone is, in itself.
    expect(worthOf(accounts, "USD", null).worth).toBeNull();
    expect(worthOf(accounts.slice(1), "USD", null).worth).toEqual({ currency: "CNY", assets: 720_000, debts: -144_000, total: 576_000, approximate: false });
    expect(worthCurrency(new Set(), "CNY", null)).toEqual({ currency: "CNY", approximate: false });
    expect(convert(720, "CNY", "USD", 7.2)).toBe(100);
    expect(convert(720, "CNY", "USD", null)).toBeNull();
  });

  it("draws the line over a range from each account's line, at today's rate, about 120 days and every balance written", () => {
    const accounts = [
      { metricId: "k-a", currency: "USD" as const, days: [written("2025-12-01", 100_000), written("2026-12-01", 200_000)] },
      { metricId: "k-b", currency: "CNY" as const, days: [moved("2026-11-01", 72_000)] },
    ];
    const days = lineDays(accounts, "3m", "2026-12-01");
    expect(days[0]).toBe("2026-09-01");
    expect(days[days.length - 1]).toBe("2026-12-01");
    expect(days.length).toBeLessThanOrEqual(121);
    // "All" starts at the first balance; a balance written in the range is a day of its own.
    expect(lineDays(accounts, "all", "2026-12-01")[0]).toBe("2025-12-01");
    expect(lineDays([{ metricId: "k-c", currency: "USD", days: [written("2026-11-15", 1)] }], "1y", "2026-12-01")).toEqual(
      Array.from({ length: 17 }, (_, n) => `2026-11-${String(15 + n).padStart(2, "0")}`).slice(0, 16).concat("2026-12-01"),
    );
    const line = worthLine(accounts, "all", "2026-12-01", "USD", 7.2);
    // On its first day, 1,000.00 dollars and, flat at its first value, 720 yuan ≈ 100.00 dollars.
    expect(line[0]).toEqual({ day: "2025-12-01", value: 110_000 });
    expect(line[line.length - 1]).toEqual({ day: "2026-12-01", value: 210_000 });
    expect(lineDays([], "all", "2026-12-01")).toEqual([]);
  });
});

/* -------------------------------------------------------------------------
 * The routes
 * ---------------------------------------------------------------------- */

describe("Wealth's routes", () => {
  let w: NumbersWorld;
  beforeEach(() => {
    w = numbersWorld();
  });
  const wealthOf = async (who: string, spaceId: string, range = "all"): Promise<Wealth> => {
    const response = await w.call(who, "GET", `/api/spaces/${spaceId}/wealth?range=${range}`);
    expect(response.status, await response.clone().text()).toBe(200);
    return wealthSchema.strict().parse(await response.json());
  };
  const update = (who: string, spaceId: string, day: string, balances: { metricId: string; value: number; key: string }[]) =>
    w.call(who, "POST", `/api/spaces/${spaceId}/balances`, { day, balances });

  it("gives Sam's own accounts with today's balances, carried from the last day written, and net worth ≈ at his space's rate", async () => {
    const checking = await w.define(SAM, w.samsSpace, { kind: "balance", name: "Checking", currency: "USD", account: "checking" });
    const savings = await w.define(SAM, w.samsSpace, { kind: "balance", name: "Savings", currency: "CNY", account: "savings" });
    const card = await w.define(SAM, w.samsSpace, { kind: "balance", name: "Card", currency: "USD", account: "credit" });
    await w.define(SAM, w.samsSpace, { kind: "steps" });
    expect((await update(SAM, w.samsSpace, "2026-11-01", [
      { metricId: checking, value: 100_000, key: "k1" },
      { metricId: savings, value: 720_000, key: "k2" },
      { metricId: card, value: -30_000, key: "k3" },
    ])).status).toBe(201);
    expect((await update(SAM, w.samsSpace, "2026-11-21", [{ metricId: checking, value: 120_000, key: "k4" }])).status).toBe(201);

    // No rate yet: dollars and yuan are each their own, and not added together.
    let wealth = await wealthOf(SAM, w.samsSpace);
    expect(wealth.today).toBe("2026-12-01");
    expect(wealth.accounts.map((account) => [account.metric.name, account.balance, account.day])).toEqual([
      ["Checking", 120_000, "2026-11-21"],
      ["Savings", 720_000, "2026-11-01"],
      ["Card", -30_000, "2026-11-01"],
    ]);
    expect(wealth.rate).toBeNull();
    expect(wealth.byCurrency).toEqual([
      { currency: "USD", assets: 120_000, debts: -30_000, total: 90_000 },
      { currency: "CNY", assets: 720_000, debts: 0, total: 720_000 },
    ]);
    expect([wealth.worth, wealth.line]).toEqual([null, null]);

    expect((await w.call(SAM, "PUT", `/api/spaces/${w.samsSpace}/rate`, { cnyPerUsd: 7.2 })).status).toBe(204);
    wealth = await wealthOf(SAM, w.samsSpace);
    // Sam reads in dollars (his language's, never chosen): 720 yuan ≈ 100.00 dollars at 7.2.
    expect(wealth.worth).toEqual({ currency: "USD", assets: 220_000, debts: -30_000, total: 190_000, approximate: true });
    expect(wealth.line?.points[0]).toEqual({ day: "2026-11-01", value: 170_000 });
    // Straight from 1,000.00 to 1,200.00 dollars over 20 days.
    expect(wealth.line?.points.find((point) => point.day === "2026-11-11")).toEqual({ day: "2026-11-11", value: 180_000 });
    expect(wealth.line?.points.at(-1)).toEqual({ day: "2026-12-01", value: 190_000 });
    expect(wealth.notices).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it("reads each person's currency, and never adds up across spaces", async () => {
    const own = await w.define(SAM, w.samsSpace, { kind: "balance", name: "Mine", currency: "USD" });
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "CNY" });
    await update(SAM, w.samsSpace, "2026-11-30", [{ metricId: own, value: 50_000, key: "k1" }]);
    await update(LIN, w.family, "2026-11-30", [{ metricId: joint, value: 360_000, key: "k2" }]);
    expect((await w.call(SAM, "PUT", `/api/spaces/${w.family}/rate`, { cnyPerUsd: 7.2 })).status).toBe(204);
    expect((await wealthOf(SAM, w.samsSpace)).worth?.total).toBe(50_000);
    expect((await wealthOf(SAM, w.family)).worth).toEqual({ currency: "USD", assets: 50_000, debts: 0, total: 50_000, approximate: true });
    // Lin reads in yuan, her language's.
    expect((await wealthOf(LIN, w.family)).worth).toEqual({ currency: "CNY", assets: 360_000, debts: 0, total: 360_000, approximate: false });
    expect((await w.call(SAM, "PATCH", "/api/me", { currency: "CNY" })).status).toBe(200);
    expect((await wealthOf(SAM, w.family)).worth?.currency).toBe("CNY");
  });

  it("is for whoever sees an account of a group, its owners, and the person in their own space; 404 for anyone else", async () => {
    await expectRefusal(await w.call(LIN, "GET", `/api/spaces/${w.family}/wealth`), 404, "not_found");
    // An owner reads a group's Wealth with no account yet, to add the first.
    expect((await wealthOf(SAM, w.family)).accounts).toEqual([]);
    expect((await wealthOf(LIN, w.linsSpace)).accounts).toEqual([]);
    await w.define(SAM, w.family, { kind: "balance", name: "Owners' savings", currency: "USD", seenBy: "owners" });
    await expectRefusal(await w.call(KIM, "GET", `/api/spaces/${w.family}/wealth`), 404, "not_found");
    await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD" });
    expect((await wealthOf(KIM, w.family)).accounts.map((account) => account.metric.name)).toEqual(["Joint"]);
    for (const who of [NOA, LIN]) await expectRefusal(await w.call(who, "GET", `/api/spaces/${w.samsSpace}/wealth`), 404, "not_found");
    await expectRefusal(await w.call(SAM, "GET", `/api/spaces/${w.samsSpace}/wealth?range=5y`), 400, "invalid_request", "range");
  });

  it("updates balances all at once or not at all, each once for its key", async () => {
    const a = await w.define(SAM, w.samsSpace, { kind: "balance", name: "A", currency: "USD" });
    const b = await w.define(SAM, w.samsSpace, { kind: "balance", name: "B", currency: "CNY" });
    const steps = await w.define(SAM, w.samsSpace, { kind: "steps" });
    const entries = () => w.db.prepare("SELECT metric_id AS metricId, value, currency, source FROM entries ORDER BY metric_id").all();
    // One account's value that is not whole cents refuses all of them, and names where.
    await expectRefusal(await update(SAM, w.samsSpace, "2026-12-01", [{ metricId: a, value: 100, key: "k1" }, { metricId: b, value: 1.5, key: "k2" }]), 400, "invalid_request", "balances.1.value");
    await expectRefusal(await update(SAM, w.samsSpace, "2026-12-01", [{ metricId: a, value: 100, key: "k1" }, { metricId: steps, value: 1, key: "k3" }]), 400, "invalid_request", "balances.1.metricId");
    await expectRefusal(await update(SAM, w.samsSpace, "2026-12-03", [{ metricId: a, value: 100, key: "k1" }]), 400, "invalid_request", "day");
    await expectRefusal(await update(SAM, w.samsSpace, "2026-12-01", [{ metricId: "k-elsewhere1", value: 100, key: "k1" }]), 404, "not_found");
    expect(entries()).toEqual([]);
    const first = await update(SAM, w.samsSpace, "2026-12-02", [{ metricId: a, value: -100, key: "k1" }, { metricId: b, value: 999_999_999_999, key: "k2" }]);
    expect(first.status).toBe(201);
    const kept = balancesResponseSchema.parse(await first.json()).entries;
    // The same keys again are the same entries.
    const again = await update(SAM, w.samsSpace, "2026-12-02", [{ metricId: a, value: -100, key: "k1" }, { metricId: b, value: 999_999_999_999, key: "k2" }]);
    expect(again.status).toBe(200);
    expect(balancesResponseSchema.parse(await again.json()).entries).toEqual(kept);
    expect(entries()).toEqual([
      { metricId: a, value: -100, currency: "USD", source: "hand" },
      { metricId: b, value: 999_999_999_999, currency: "CNY", source: "hand" },
    ].sort((x, y) => x.metricId.localeCompare(y.metricId)));
    // What each held at the end of a day, for the form, its accounts' alone.
    const on = balancesOnDaySchema.parse(await (await w.call(SAM, "GET", `/api/spaces/${w.samsSpace}/balances?day=2026-12-01`)).json());
    expect(on).toEqual({ day: "2026-12-01", balances: [{ metricId: a, value: null }, { metricId: b, value: null }] });
    expect(balancesOnDaySchema.parse(await (await w.call(SAM, "GET", `/api/spaces/${w.samsSpace}/balances?day=2026-12-02`)).json()).balances).toEqual([
      { metricId: a, value: -100 },
      { metricId: b, value: 999_999_999_999 },
    ]);
  });

  it("lets a group's people update the balances they log, and refuses someone else's key", async () => {
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD", loggers: "owners", people: [{ userId: w.lin.id, mayLog: true }] });
    expect((await update(LIN, w.family, "2026-12-01", [{ metricId: joint, value: 100, key: "lin-1" }])).status).toBe(201);
    await expectRefusal(await update(KIM, w.family, "2026-12-01", [{ metricId: joint, value: 100, key: "kim-1" }]), 403, "forbidden");
    await expectRefusal(await update(SAM, w.family, "2026-12-01", [{ metricId: joint, value: 100, key: "lin-1" }]), 409, "conflict", "balances.0.key");
  });

  it("answers balances a device kept for someone other than the person signed in as an ended sign-in, keeping none", async () => {
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD" });
    const body = { day: "2026-12-01", balances: [{ metricId: joint, value: 100, key: "lin-1" }] };
    const send = (who: string) => w.call(who, "POST", `/api/spaces/${w.family}/balances`, body, { [LOGGED_BY_HEADER]: w.lin.id });
    await expectRefusal(await send(SAM), 401, "unauthenticated");
    expect(w.db.prepare("SELECT count(*) AS n FROM entries").get()).toEqual({ n: 0 });
    expect((await send(LIN)).status).toBe(201);
    expect(w.db.prepare("SELECT source_key, created_by FROM entries").all()).toEqual([{ source_key: "lin-1", created_by: w.lin.id }]);
  });

  it("sets a space's rate for its owners alone, in range, or none", async () => {
    const rate = (who: string, spaceId: string, cnyPerUsd: unknown) => w.call(who, "PUT", `/api/spaces/${spaceId}/rate`, { cnyPerUsd });
    await expectRefusal(await rate(LIN, w.family, 7.2), 403, "forbidden");
    await expectRefusal(await rate(NOA, w.family, 7.2), 404, "not_found");
    await expectRefusal(await rate(SAM, w.family, 0), 400, "invalid_request", "cnyPerUsd");
    expect((await rate(SAM, w.family, 7.25)).status).toBe(204);
    expect(w.db.prepare("SELECT cny_per_usd AS rate FROM spaces WHERE id = ?").get(w.family)).toEqual({ rate: 7.25 });
    expect((await rate(LIN, w.linsSpace, 6.9)).status).toBe(204);
    expect((await rate(SAM, w.family, null)).status).toBe(204);
    expect(w.db.prepare("SELECT id, cny_per_usd AS rate FROM spaces WHERE cny_per_usd IS NOT NULL").all()).toEqual([{ id: w.linsSpace, rate: 6.9 }]);
  });

  it("shows the owners what a move of Money's data did, until one of them closes it", async () => {
    await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD" });
    const counts = { accounts: 2, entries: 40, upcoming: 1, notes: 3, later: 0, after: "2026-12-03", unread: 0, shortened: 1, dates: 0, rateDropped: false, seenBy: "listed", listed: [w.lin.id, "u-left"] };
    w.db
      .prepare("INSERT INTO moves (space_id, source_app_id, what, created_by, counts, moved_at) VALUES (?, 'm-money', 'money', ?, ?, ?)")
      .run(w.family, w.sam.id, JSON.stringify(counts), "2026-12-02T03:00:00.000Z");
    // Someone listed who has left the group since is not named.
    expect((await wealthOf(SAM, w.family)).notices).toEqual([{ ...counts, listed: [w.lin.id], movedAt: "2026-12-02T03:00:00.000Z" }]);
    expect((await wealthOf(LIN, w.family)).notices).toEqual([]);
    await expectRefusal(await w.call(LIN, "DELETE", `/api/spaces/${w.family}/wealth/notices`), 403, "forbidden");
    expect((await w.call(SAM, "DELETE", `/api/spaces/${w.family}/wealth/notices`)).status).toBe(204);
    expect((await wealthOf(SAM, w.family)).notices).toEqual([]);
    expect(w.db.prepare("SELECT count(*) AS n FROM moves").get()).toEqual({ n: 1 });
  });
});
