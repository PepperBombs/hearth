/**
 * A space's accounts as a person sees them, each with what it held at the
 * end of their today, and net worth ≈ in their currency with its line over
 * a range (./worth.ts): what Wealth's page answers (./routes.ts) and, for
 * the person's own space, Today's "Net worth" (src/numbers/today.ts), so
 * that the two never differ. Balances are read through `SEEN`
 * (`balanceDays`, src/numbers/series.ts).
 */
import { currencyOf, type Currency, type Metric, type User, type Wealth, type WealthRange } from "@hearth/shared";
import type { Db } from "../db/database";
import { balanceDays } from "../numbers/series";
import { rateOf } from "../numbers/store";
import { balanceOn, worthLine, worthOf, type AccountDays } from "./worth";

/** An account's currency: its metric's, which every account has. */
export const currencyOfAccount = (metric: Metric): Currency => metric.currency ?? "USD";

/**
 * The accounts given (the space's metrics of kind "balance" the person
 * sees), each with its balance at the end of `today`, each currency's own
 * total, net worth, and its line over `range`, at the space's rate.
 */
export function netWorth(
  db: Db,
  looking: { user: User; spaceId: string; accounts: readonly Metric[]; today: string; range: WealthRange },
): Pick<Wealth, "rate" | "accounts" | "byCurrency" | "worth" | "line"> {
  const { user, spaceId, accounts: metrics, today, range } = looking;
  const rate = rateOf(db, spaceId);
  const days = balanceDays(db, { viewer: user.id, spaceId, to: today });
  const accounts = metrics.map((metric) => {
    const balance = balanceOn(days.get(metric.id) ?? [], today);
    return { metric, balance: balance?.value ?? null, day: balance?.day ?? null };
  });
  const { byCurrency, worth } = worthOf(
    accounts.map((account) => ({ currency: currencyOfAccount(account.metric), balance: account.balance })),
    currencyOf(user),
    rate,
  );
  const lines: AccountDays[] = metrics.map((metric) => ({
    metricId: metric.id,
    currency: currencyOfAccount(metric),
    days: days.get(metric.id) ?? [],
  }));
  return {
    rate,
    accounts,
    byCurrency,
    worth,
    line: worth ? { range, currency: worth.currency, points: worthLine(lines, range, today, worth.currency, rate) } : null,
  };
}
