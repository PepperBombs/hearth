/**
 * Net worth (docs/quantified.md, "Wealth"): a space's accounts added up,
 * never across spaces, each space at its own rate. Worked out when read,
 * from each account's balances by day (`balanceDays`, src/numbers/series.ts,
 * read through `SEEN`); nothing is stored beside the entries.
 *
 * - Today's: each account's last balance on or before the person's today,
 *   ≈ in their currency at the space's rate, added up; assets and debts are
 *   split by each balance's sign, as in Money.
 * - The line draws each account as Money's `lineOn` did: straight between
 *   two balances written as balances (by "Update balances", or Money's
 *   balances and openings: every source but `money_ledger`) with nothing
 *   moved between them, flat after a day Money's entries moved it, and flat
 *   at its first value before its first day, so that an old account
 *   written down today makes no jump. Net worth over a range is the sum of
 *   these lines at today's rate.
 *
 * Amounts are in cents or fen. Pure functions: the routes
 * (./routes.ts) read and answer.
 */
import type { Currency, WealthRange, WealthTotal } from "@hearth/shared";
import { addDays, dayNumber } from "../days";
import type { BalanceDay } from "../numbers/series";

/** One account: its currency, and its balances by day up to today, the oldest first. */
export type AccountDays = { metricId: string; currency: Currency; days: readonly BalanceDay[] };

/** The index of the last balance on or before `day`, or -1 before the first. */
function lastOnOrBefore(days: readonly BalanceDay[], day: string): number {
  let lo = 0;
  let hi = days.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((days[mid]?.day ?? "") <= day) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** An account's balance at the end of `day`: its last balance on or before it, or null before its first. */
export function balanceOn(days: readonly BalanceDay[], day: string): BalanceDay | null {
  return days[lastOnOrBefore(days, day)] ?? null;
}

/**
 * An account's line at the end of `day`, as Money's `lineOn` drew it:
 * flat at its first value before its first day; straight between two
 * balances written as balances; flat after a day Money's entries moved it,
 * and after its last balance. Null for an account with no balance.
 */
export function lineOn(days: readonly BalanceDay[], day: string): number | null {
  const first = days[0];
  if (!first) return null;
  const at = day < first.day ? first.day : day;
  const index = lastOnOrBefore(days, at);
  const from = days[index];
  if (!from) return null;
  const to = days[index + 1];
  if (from.day === at || !to || from.moved || to.moved) return from.value;
  const span = dayNumber(to.day) - dayNumber(from.day);
  const part = dayNumber(at) - dayNumber(from.day);
  return Math.round(from.value + ((to.value - from.value) * part) / span);
}

/**
 * An amount in `to`, at `rate` yuan to a dollar: as it is in its own
 * currency, else converted; null when it must be and there is no rate.
 */
export function convert(amount: number, from: Currency, to: Currency, rate: number | null): number | null {
  if (from === to) return amount;
  if (rate === null) return null;
  return from === "CNY" ? amount / rate : amount * rate;
}

/** Assets, debts and their sum, whole cents, from amounts in one currency. */
function totalOf(currency: Currency, amounts: readonly number[]): WealthTotal {
  let assets = 0;
  let debts = 0;
  for (const amount of amounts) {
    if (amount >= 0) assets += amount;
    else debts += amount;
  }
  return { currency, assets: Math.round(assets), debts: Math.round(debts), total: Math.round(assets + debts) };
}

/**
 * The currency net worth is added up in: the person's own when every
 * amount is in it, or can be converted to it at the rate; without a rate,
 * the one currency every account is in; null when there are two and no
 * rate. `approximate` when any amount is converted.
 */
export function worthCurrency(
  currencies: ReadonlySet<Currency>,
  own: Currency,
  rate: number | null,
): { currency: Currency; approximate: boolean } | null {
  const others = [...currencies].filter((currency) => currency !== own);
  if (others.length === 0) return { currency: own, approximate: false };
  if (rate !== null) return { currency: own, approximate: true };
  if (currencies.size === 1 && others[0] !== undefined) return { currency: others[0], approximate: false };
  return null;
}

export type Worth = {
  /** Each currency's own, exactly, in the order of `CURRENCIES` met. */
  byCurrency: WealthTotal[];
  worth: (WealthTotal & { approximate: boolean }) | null;
};

/** Today's net worth from each account's balance at the end of today (null: none yet). */
export function worthOf(
  balances: readonly { currency: Currency; balance: number | null }[],
  own: Currency,
  rate: number | null,
): Worth {
  const held = balances.filter((account): account is { currency: Currency; balance: number } => account.balance !== null);
  const currencies = new Set(held.map((account) => account.currency));
  const byCurrency = (["USD", "CNY"] as const)
    .filter((currency) => currencies.has(currency))
    .map((currency) => totalOf(currency, held.filter((account) => account.currency === currency).map((account) => account.balance)));
  const into = worthCurrency(currencies, own, rate);
  if (!into) return { byCurrency, worth: null };
  const amounts = held.map((account) => convert(account.balance, account.currency, into.currency, rate) ?? 0);
  return { byCurrency, worth: { ...totalOf(into.currency, amounts), approximate: into.approximate } };
}

/** How many days back each range starts, from today. */
const RANGE_DAYS: Readonly<Record<Exclude<WealthRange, "all">, number>> = { "3m": 91, "1y": 365 };

/** The most days a line draws besides the days balances were written: about 120, as Money drew it. */
export const LINE_POINTS = 120;

/**
 * The days a line over `range` draws, the oldest first: from the range's
 * start, or the first day any account has a balance when that is later,
 * to today, every few days for about 120 points, today, and every day in
 * it a balance was written as a balance, so that the line goes through
 * each. Empty when no account has a balance on or before today.
 */
export function lineDays(accounts: readonly AccountDays[], range: WealthRange, today: string): string[] {
  const firsts = accounts.map((account) => account.days[0]?.day).filter((day): day is string => day !== undefined && day <= today);
  if (firsts.length === 0) return [];
  const first = firsts.sort()[0] ?? today;
  let start = range === "all" ? first : addDays(today, -RANGE_DAYS[range]);
  if (start < first) start = first;
  const span = dayNumber(today) - dayNumber(start);
  const step = Math.max(1, Math.ceil(span / LINE_POINTS));
  const days = new Set<string>();
  for (let offset = 0; offset <= span; offset += step) days.add(addDays(start, offset));
  days.add(today);
  for (const account of accounts) {
    for (const balance of account.days) {
      if (!balance.moved && balance.day >= start && balance.day <= today) days.add(balance.day);
    }
  }
  return [...days].sort();
}

/**
 * Net worth at the end of each day a line over `range` draws, in `currency`
 * at today's `rate`: the sum of the accounts' lines, whole cents. The
 * caller has chosen a currency every account can be added up in
 * (`worthCurrency`).
 */
export function worthLine(
  accounts: readonly AccountDays[],
  range: WealthRange,
  today: string,
  currency: Currency,
  rate: number | null,
): { day: string; value: number }[] {
  return lineDays(accounts, range, today).map((day) => {
    let value = 0;
    for (const account of accounts) {
      const line = lineOn(account.days, day);
      if (line !== null) value += convert(line, account.currency, currency, rate) ?? 0;
    }
    return { day, value: Math.round(value) };
  });
}
