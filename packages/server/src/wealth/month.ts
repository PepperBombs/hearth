/**
 * Spending and Income over a month (docs/quantified.md, "Wealth" and
 * "Numbers"): what each open metric of either took in, by category, and for
 * Spending its budgets, what was spent in their categories and what was
 * spent outside them. Worked out when read, from the month's totals by
 * metric, currency and category (`flowTotals`, src/numbers/series.ts) and
 * the budgets (`seenBudgets`, src/numbers/seen.ts), both read through
 * `SEEN`; nothing is stored beside the entries.
 *
 * Each entry keeps the currency it was spent or earned in. Money in both
 * currencies shows each currency's own, then its sum in one: the one it is
 * all in, else the person's own ≈ at the space's rate, and none without a
 * rate. A category's spending is added up in its budget's currency, which
 * the budget keeps (Money's `base` for one moved from Money).
 *
 * Amounts are in cents or fen. Pure functions: the routes (./routes.ts)
 * read and answer.
 */
import {
  CURRENCIES,
  INCOME_CATEGORIES,
  SPENDING_CATEGORIES,
  type Currency,
  type CurrencyAmount,
  type Metric,
  type Money,
  type MonthCategory,
  type MonthFlow,
} from "@hearth/shared";
import { isFlow } from "../numbers/checks";
import type { SeenBudget } from "../numbers/seen";
import type { FlowTotal } from "../numbers/series";
import { convert } from "./worth";

/** Each currency's own, exactly, in the order of `CURRENCIES`, only those there are. */
export function byCurrencyOf(parts: readonly CurrencyAmount[]): CurrencyAmount[] {
  return CURRENCIES.filter((currency) => parts.some((part) => part.currency === currency)).map((currency) => ({
    currency,
    amount: Math.round(parts.filter((part) => part.currency === currency).reduce((sum, part) => sum + part.amount, 0)),
  }));
}

/**
 * The currency money is added up in: `into` when it is given (a budget's),
 * else the one currency it is all in, else the person's own, or the
 * person's own when there is none; `approximate` when the other currency
 * is converted, which needs a rate (null without one).
 */
export function sumCurrency(
  currencies: ReadonlySet<Currency>,
  own: Currency,
  rate: number | null,
  into?: Currency,
): { currency: Currency; approximate: boolean } | null {
  const only = currencies.size === 1 ? [...currencies][0] : undefined;
  const target = into ?? only ?? own;
  if ([...currencies].every((currency) => currency === target)) return { currency: target, approximate: false };
  return rate === null ? null : { currency: target, approximate: true };
}

/** Money from its parts: each currency's own, and their sum as `sumCurrency` chooses, whole cents. */
export function moneyOf(parts: readonly CurrencyAmount[], own: Currency, rate: number | null, into?: Currency): Money {
  const byCurrency = byCurrencyOf(parts);
  const target = sumCurrency(new Set(byCurrency.map((part) => part.currency)), own, rate, into);
  if (!target) return { byCurrency, sum: null };
  let amount = 0;
  for (const part of byCurrency) amount += convert(part.amount, part.currency, target.currency, rate) ?? 0;
  return { byCurrency, sum: { currency: target.currency, amount: Math.round(amount), approximate: target.approximate } };
}

/** The order categories are listed in: Money's keys in Money's order, then any other by its text, then none. */
function categoryOrder(kind: "spending" | "income"): (a: string | null, b: string | null) => number {
  const keys: readonly string[] = kind === "income" ? INCOME_CATEGORIES : SPENDING_CATEGORIES;
  const rank = (category: string | null): number => (category === null ? keys.length + 1 : keys.includes(category) ? keys.indexOf(category) : keys.length);
  // Two of the person's own words: by their text, the same on every server.
  return (a, b) => rank(a) - rank(b) || (a === b ? 0 : (a ?? "") < (b ?? "") ? -1 : 1);
}

/**
 * Each open metric of Spending and Income among `metrics`, in their order,
 * over a month: its `totals` (the month's, of the metrics the person sees),
 * by category, and for Spending its `budgets`, in `own` currency where two
 * are added up, at `rate`.
 */
export function monthFlows(
  metrics: readonly Metric[],
  totals: readonly FlowTotal[],
  budgets: readonly SeenBudget[],
  own: Currency,
  rate: number | null,
): MonthFlow[] {
  const flows: MonthFlow[] = [];
  for (const metric of metrics) {
    const kind = metric.kind;
    if (!isFlow(kind) || metric.archivedAt !== null) continue;
    const mine = totals.filter((total) => total.metricId === metric.id);
    const kept = kind === "spending" ? budgets.filter((budget) => budget.metricId === metric.id) : [];
    const keys = [...new Set<string | null>([...mine.map((total) => total.category), ...kept.map((budget) => budget.category)])].sort(categoryOrder(kind));
    const categories: MonthCategory[] = keys.map((category) => {
      const budget = kept.find((candidate) => candidate.category === category);
      return {
        category,
        spent: moneyOf(
          mine.filter((total) => total.category === category),
          own,
          rate,
          budget?.currency,
        ),
        budget: budget ? { category: budget.category, amount: budget.amount, currency: budget.currency } : null,
      };
    });
    const total = moneyOf(mine, own, rate);
    if (kept.length === 0) {
      flows.push({ metric, total, categories, budgets: null, outside: null });
      continue;
    }
    const budgeted = new Set(kept.map((budget) => budget.category));
    const within = mine.filter((total) => total.category !== null && budgeted.has(total.category));
    const limits = kept.map((budget) => ({ currency: budget.currency, amount: budget.amount }));
    // The budgets and what was spent in them in one currency, so that one reads against the other.
    const both = sumCurrency(new Set([...limits, ...within].map((part) => part.currency)), own, rate);
    flows.push({
      metric,
      total,
      categories,
      budgets: {
        limit: both ? moneyOf(limits, own, rate, both.currency) : { byCurrency: byCurrencyOf(limits), sum: null },
        spent: both ? moneyOf(within, own, rate, both.currency) : { byCurrency: byCurrencyOf(within), sum: null },
      },
      outside: moneyOf(
        mine.filter((total) => total.category === null || !budgeted.has(total.category)),
        own,
        rate,
      ),
    });
  }
  return flows;
}
