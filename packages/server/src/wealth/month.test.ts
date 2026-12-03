/**
 * Spending, Income and budgets over a month (docs/quantified.md, "Wealth",
 * step 7): each entry in its own currency, each currency's own and their
 * sum, ≈ in the person's own at the space's rate where both are added up;
 * a category's spending against its budget, in the budget's currency; all
 * budgets against what was spent in them; what was spent outside them; and
 * the routes: the month in a space's Wealth, by the person's own today, as
 * `SEEN` lets them see it, and setting and taking away a budget, by whoever
 * may change the Spending. Sample people and numbers only.
 */
import { wealthSchema, type Metric, type Wealth } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import type { SeenBudget } from "../numbers/seen";
import type { FlowTotal } from "../numbers/series";
import { expectRefusal, numbersWorld, type NumbersWorld } from "../numbers/test-numbers";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { moneyOf, monthFlows, sumCurrency } from "./month";

const usd = (amount: number) => ({ currency: "USD" as const, amount });
const cny = (amount: number) => ({ currency: "CNY" as const, amount });

describe("money in dollars and yuan", () => {
  it("is added up in the one currency it is all in, exactly, whatever the person's own", () => {
    expect(moneyOf([cny(3500), cny(12000)], "USD", null)).toEqual({ byCurrency: [cny(15500)], sum: { ...cny(15500), approximate: false } });
    expect(moneyOf([cny(3500)], "USD", 7.2)).toEqual({ byCurrency: [cny(3500)], sum: { ...cny(3500), approximate: false } });
  });

  it("in both, shows each currency's own, then ≈ in the person's own at the space's rate, and no sum without a rate", () => {
    expect(moneyOf([cny(7200), usd(500), cny(720)], "USD", 7.2)).toEqual({
      byCurrency: [usd(500), cny(7920)],
      sum: { ...usd(1600), approximate: true },
    });
    expect(moneyOf([cny(7200), usd(500)], "CNY", 7.2)).toEqual({ byCurrency: [usd(500), cny(7200)], sum: { ...cny(10800), approximate: true } });
    expect(moneyOf([cny(7200), usd(500)], "CNY", null)).toEqual({ byCurrency: [usd(500), cny(7200)], sum: null });
  });

  it("is nothing in the person's own currency when there is none", () => {
    expect(moneyOf([], "CNY", null)).toEqual({ byCurrency: [], sum: { ...cny(0), approximate: false } });
  });

  it("is added up in a budget's currency where it is given, converted ≈ at the rate, else not at all", () => {
    expect(moneyOf([usd(1000)], "USD", 7.2, "CNY")).toEqual({ byCurrency: [usd(1000)], sum: { ...cny(7200), approximate: true } });
    expect(moneyOf([usd(1000)], "USD", null, "CNY")).toEqual({ byCurrency: [usd(1000)], sum: null });
    expect(moneyOf([], "USD", null, "CNY")).toEqual({ byCurrency: [], sum: { ...cny(0), approximate: false } });
    expect(sumCurrency(new Set(["CNY"] as const), "USD", null, "CNY")).toEqual({ currency: "CNY", approximate: false });
  });

  it("rounds what it converts to whole cents or fen", () => {
    expect(moneyOf([cny(100)], "USD", 7.2, "USD").sum).toEqual({ ...usd(14), approximate: true });
    expect(moneyOf([cny(100), cny(100), usd(0)], "USD", 7.3).sum).toEqual({ ...usd(27), approximate: true });
  });
});

function metric(id: string, kind: Metric["kind"], rest: Partial<Metric> = {}): Metric {
  return {
    id,
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: kind === "income" ? "higher" : "lower",
    target: null,
    targetPer: "day",
    color: "green",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  };
}

describe("a month of spending and income", () => {
  const spending = metric("k-spending01", "spending");
  const income = metric("k-income0001", "income");
  const total = (metricId: string, currency: "USD" | "CNY", category: string | null, amount: number): FlowTotal => ({ metricId, currency, category, amount });
  const budget = (category: string, amount: number, currency: "USD" | "CNY" = "CNY"): SeenBudget => ({ metricId: spending.id, category, amount, currency });

  it("gives Spending's categories against their budgets, all budgets against what was spent in them, and what was spent outside them", () => {
    const totals = [
      total(spending.id, "CNY", "food", 3500),
      total(spending.id, "CNY", "shopping", 12000),
      total(spending.id, "CNY", null, 800),
      total(income.id, "CNY", "salary", 1_500_000),
    ];
    const [out, earned] = monthFlows([spending, income], totals, [budget("food", 100_000), budget("transport", 30_000)], "USD", null);
    const exact = (amount: number) => ({ byCurrency: amount === 0 ? [] : [cny(amount)], sum: { ...cny(amount), approximate: false } });
    expect(out).toEqual({
      metric: spending,
      total: exact(16300),
      // Money's keys in Money's order, budgeted or not, then none.
      categories: [
        { category: "food", spent: exact(3500), budget: { category: "food", amount: 100_000, currency: "CNY" } },
        { category: "transport", spent: exact(0), budget: { category: "transport", amount: 30_000, currency: "CNY" } },
        { category: "shopping", spent: exact(12000), budget: null },
        { category: null, spent: exact(800), budget: null },
      ],
      budgets: { limit: exact(130_000), spent: exact(3500) },
      outside: exact(12800),
    });
    // Income has no budgets: its total and categories alone.
    expect(earned).toEqual({ metric: income, total: exact(1_500_000), categories: [{ category: "salary", spent: exact(1_500_000), budget: null }], budgets: null, outside: null });
  });

  it("adds up spending in two currencies ≈ at the rate, a category in its budget's currency, and the budgets in one", () => {
    const totals = [total(spending.id, "USD", "food", 1000), total(spending.id, "CNY", "food", 7200), total(spending.id, "USD", "travel", 5000)];
    const [out] = monthFlows([spending], totals, [budget("food", 72_000), budget("kids", 1000, "USD")], "USD", 7.2);
    expect(out?.total).toEqual({ byCurrency: [usd(6000), cny(7200)], sum: { ...usd(7000), approximate: true } });
    expect(out?.categories[0]).toEqual({
      category: "food",
      spent: { byCurrency: [usd(1000), cny(7200)], sum: { ...cny(14400), approximate: true } },
      budget: { category: "food", amount: 72_000, currency: "CNY" },
    });
    // ¥720 and $10 of budgets, $10 and ¥72 spent in them: in the person's own, ≈.
    expect(out?.budgets).toEqual({
      limit: { byCurrency: [usd(1000), cny(72_000)], sum: { ...usd(11_000), approximate: true } },
      spent: { byCurrency: [usd(1000), cny(7200)], sum: { ...usd(2000), approximate: true } },
    });
    expect(out?.outside).toEqual({ byCurrency: [usd(5000)], sum: { ...usd(5000), approximate: false } });

    // Without a rate, nothing in two currencies is added up, but each is shown.
    const [none] = monthFlows([spending], totals, [budget("food", 72_000), budget("kids", 1000, "USD")], "USD", null);
    expect(none?.total.sum).toBeNull();
    expect(none?.categories[0]?.spent).toEqual({ byCurrency: [usd(1000), cny(7200)], sum: null });
    expect(none?.budgets).toEqual({ limit: { byCurrency: [usd(1000), cny(72_000)], sum: null }, spent: { byCurrency: [usd(1000), cny(7200)], sum: null } });
  });

  it("lists categories of the person's own words after Money's, by their text, and none last", () => {
    const totals = ["Board games", "other", null, "Aquarium", "food"].map((category) => total(spending.id, "CNY", category, 100));
    expect(monthFlows([spending], totals, [], "CNY", null)[0]?.categories.map((category) => category.category)).toEqual(["food", "other", "Aquarium", "Board games", null]);
  });

  it("leaves out closed metrics, accounts and other kinds, and keeps each metric's own", () => {
    const closed = metric("k-closed0001", "spending", { archivedAt: "2026-11-20T00:00:00.000Z" });
    const account = metric("k-account001", "balance", { currency: "USD", account: "cash" });
    const flows = monthFlows([account, closed, spending], [total(closed.id, "CNY", "food", 100), total(spending.id, "CNY", "food", 200)], [], "CNY", null);
    expect(flows.map((flow) => [flow.metric.id, flow.total.sum?.amount])).toEqual([[spending.id, 200]]);
    expect(flows[0]?.budgets).toBeNull();
    expect(flows[0]?.outside).toBeNull();
  });
});

describe("the month in a space's Wealth, and its budgets", () => {
  let w: NumbersWorld;
  let spending: string;
  beforeEach(async () => {
    w = numbersWorld("2026-12-15T04:00:00.000Z");
    spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
  });

  const wealthOf = async (who: string, spaceId: string): Promise<Wealth> => {
    const response = await w.call(who, "GET", `/api/spaces/${spaceId}/wealth`);
    expect(response.status, await response.clone().text()).toBe(200);
    return wealthSchema.parse(await response.json());
  };
  const budgetPath = (spaceId: string, metricId: string, category: string) =>
    `/api/spaces/${spaceId}/metrics/${metricId}/budgets/${encodeURIComponent(category)}`;
  const budgets = () => w.db.prepare("SELECT space_id, metric_id, category, amount, currency, created_by FROM budgets ORDER BY category").all();

  it("is Lin's spending in yuan with a category, the month against its budget, and what was spent outside budgets", async () => {
    expect((await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, "food"), { amount: 100_000, currency: "CNY" })).status).toBe(204);
    await w.log(LIN, w.linsSpace, spending, { key: "lunch", day: "2026-12-15", value: 3500, currency: "CNY", tag: "food" });
    await w.log(LIN, w.linsSpace, spending, { key: "shoes", day: "2026-12-02", value: 12000, currency: "CNY", tag: "shopping" });
    // Last month's is not this month's.
    await w.log(LIN, w.linsSpace, spending, { key: "november", day: "2026-11-30", value: 99_900, currency: "CNY", tag: "food" });
    const { month } = await wealthOf(LIN, w.linsSpace);
    const yuan = (amount: number) => ({ byCurrency: [{ currency: "CNY", amount }], sum: { currency: "CNY", amount, approximate: false } });
    expect(month).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
      flows: [
        {
          metric: expect.objectContaining({ id: spending, kind: "spending" }),
          total: yuan(15500),
          categories: [
            { category: "food", spent: yuan(3500), budget: { category: "food", amount: 100_000, currency: "CNY" } },
            { category: "shopping", spent: yuan(12000), budget: null },
          ],
          budgets: { limit: yuan(100_000), spent: yuan(3500) },
          outside: yuan(12000),
        },
      ],
    });
    expect(w.errors).toEqual([]);
  });

  it("is the month of the person's own today, in their own zone", async () => {
    await w.setZone(LIN, "Asia/Shanghai");
    await w.setZone(SAM, "America/Los_Angeles");
    // 20:00 UTC on 30 November: 1 December in Shanghai, still 30 November in Los Angeles.
    w.setNow("2026-11-30T20:00:00.000Z");
    expect((await wealthOf(LIN, w.linsSpace)).month).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    expect((await wealthOf(SAM, w.samsSpace)).month).toEqual({ from: "2026-11-01", to: "2026-11-30", flows: [] });
  });

  it("is an earlier month when one is asked, against the budgets the categories have now", async () => {
    expect((await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, "food"), { amount: 100_000, currency: "CNY" })).status).toBe(204);
    await w.log(LIN, w.linsSpace, spending, { key: "november", day: "2026-11-30", value: 99_900, currency: "CNY", tag: "food" });
    await w.log(LIN, w.linsSpace, spending, { key: "october", day: "2026-10-01", value: 500, currency: "CNY", tag: "food" });
    await w.log(LIN, w.linsSpace, spending, { key: "december", day: "2026-12-01", value: 3500, currency: "CNY", tag: "food" });
    const read = async (month: string) => {
      const response = await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/wealth?month=${month}`);
      expect(response.status, await response.clone().text()).toBe(200);
      return wealthSchema.parse(await response.json());
    };
    const november = await read("2026-11");
    expect(november.today).toBe("2026-12-15");
    expect(november.month).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(november.month.flows[0]?.categories).toEqual([
      {
        category: "food",
        spent: { byCurrency: [{ currency: "CNY", amount: 99_900 }], sum: { currency: "CNY", amount: 99_900, approximate: false } },
        budget: { category: "food", amount: 100_000, currency: "CNY" },
      },
    ]);
    // A month of 29 days, and one with nothing in it.
    expect((await read("2028-02")).month).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
    expect((await read("2026-10")).month.flows[0]?.total.sum?.amount).toBe(500);
    for (const month of ["2026-13", "2026-1", "2026-11-01", "november"]) {
      await expectRefusal(await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/wealth?month=${month}`), 400, "invalid_request", "month");
    }
  });

  it("shows a group's Spending to those who see it, and Wealth to a member who sees nothing but it", async () => {
    const household = await w.define(SAM, w.family, { kind: "spending", name: "Household", seenBy: "listed", people: [{ userId: w.lin.id, mayLog: true }] });
    await w.log(LIN, w.family, household, { key: "milk", day: "2026-12-15", value: 1800, currency: "CNY", tag: "groceries" });
    expect((await wealthOf(SAM, w.family)).month.flows.map((flow) => flow.metric.name)).toEqual(["Household"]);
    const lins = await wealthOf(LIN, w.family);
    expect([lins.accounts, lins.month.flows.map((flow) => flow.total.sum?.amount)]).toEqual([[], [1800]]);
    // Kim sees no account, Spending or Income of Family's: its Wealth is not there for her, nor for Noa.
    await expectRefusal(await w.call(KIM, "GET", `/api/spaces/${w.family}/wealth`), 404, "not_found");
    await expectRefusal(await w.call(NOA, "GET", `/api/spaces/${w.family}/wealth`), 404, "not_found");
  });

  it("sets a budget in place of the one a category had, keeping who first set it, and takes it away", async () => {
    expect((await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, "food"), { amount: 100_000, currency: "CNY" })).status).toBe(204);
    expect((await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, "food"), { amount: 20_000, currency: "USD" })).status).toBe(204);
    // A category in the person's own words, of any script, as its address carries it.
    expect((await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, " 宠物 & pets "), { amount: 0, currency: "CNY" })).status).toBe(204);
    expect(budgets()).toEqual([
      { space_id: w.linsSpace, metric_id: spending, category: "food", amount: 20_000, currency: "USD", created_by: w.lin.id },
      { space_id: w.linsSpace, metric_id: spending, category: "宠物 & pets", amount: 0, currency: "CNY", created_by: w.lin.id },
    ]);
    expect((await wealthOf(LIN, w.linsSpace)).month.flows[0]?.categories.map((category) => [category.category, category.budget?.amount])).toEqual([
      ["food", 20_000],
      ["宠物 & pets", 0],
    ]);
    expect((await w.call(LIN, "DELETE", budgetPath(w.linsSpace, spending, "food"))).status).toBe(204);
    // Taking away one it does not have changes nothing.
    expect((await w.call(LIN, "DELETE", budgetPath(w.linsSpace, spending, "travel"))).status).toBe(204);
    expect(budgets()).toEqual([expect.objectContaining({ category: "宠物 & pets" })]);
  });

  it("lets a group's owners set its budgets, and nobody else", async () => {
    const household = await w.define(SAM, w.family, { kind: "spending", name: "Household" });
    expect((await w.call(SAM, "PUT", budgetPath(w.family, household, "groceries"), { amount: 300_000, currency: "CNY" })).status).toBe(204);
    await expectRefusal(await w.call(LIN, "PUT", budgetPath(w.family, household, "groceries"), { amount: 1, currency: "CNY" }), 403, "forbidden");
    await expectRefusal(await w.call(LIN, "DELETE", budgetPath(w.family, household, "groceries")), 403, "forbidden");
    await expectRefusal(await w.call(NOA, "PUT", budgetPath(w.family, household, "groceries"), { amount: 1, currency: "CNY" }), 404, "not_found");
    // Lin's own Spending is hers alone: Sam, the server's owner, finds nothing there.
    await expectRefusal(await w.call(SAM, "PUT", budgetPath(w.linsSpace, spending, "food"), { amount: 1, currency: "CNY" }), 404, "not_found");
    await expectRefusal(await w.call(SAM, "DELETE", budgetPath(w.linsSpace, spending, "food")), 404, "not_found");
    expect(budgets()).toEqual([expect.objectContaining({ metric_id: household, amount: 300_000, created_by: w.sam.id })]);
  });

  it("refuses a budget for anything but Spending, a category that is not one, and an amount that is not whole cents", async () => {
    const income = await w.define(LIN, w.linsSpace, { kind: "income" });
    const wallet = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Wallet", currency: "CNY" });
    for (const metricId of [income, wallet]) {
      await expectRefusal(await w.call(LIN, "PUT", budgetPath(w.linsSpace, metricId, "food"), { amount: 100, currency: "CNY" }), 400, "invalid_request", "kind");
    }
    for (const category of ["   ", "x".repeat(41), "food\u0000"]) {
      await expectRefusal(await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, category), { amount: 100, currency: "CNY" }), 400, "invalid_request", "category");
    }
    for (const [body, place] of [
      [{ amount: 12.5, currency: "CNY" }, "amount"],
      [{ amount: -100, currency: "CNY" }, "amount"],
      [{ amount: 1e12, currency: "CNY" }, "amount"],
      [{ amount: 100, currency: "EUR" }, "currency"],
    ] as const) {
      await expectRefusal(await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, "food"), body), 400, "invalid_request", place);
    }
    expect(budgets()).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it("goes with its Spending when that is deleted", async () => {
    expect((await w.call(LIN, "PUT", budgetPath(w.linsSpace, spending, "food"), { amount: 100, currency: "CNY" })).status).toBe(204);
    expect((await w.call(LIN, "DELETE", `/api/spaces/${w.linsSpace}/metrics/${spending}`, { confirm: "spending" })).status).toBe(204);
    expect(budgets()).toEqual([]);
  });
});
