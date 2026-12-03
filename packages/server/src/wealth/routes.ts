/**
 * Wealth's routes (docs/quantified.md, "Wealth" and "Routes"): a space's
 * accounts and net worth, its spending and income over the month with
 * Spending's budgets, "Update balances", the balances of a day, setting and
 * taking away a budget, the space's rate, and the notice of what a move of
 * Money's data did. The shapes are in `@hearth/shared`.
 *
 * - An account is a metric of kind "balance", Spending and Income metrics
 *   of their own kinds (src/numbers): their reads go through `SEEN`
 *   (src/numbers/seen.ts and series.ts) and their writes through
 *   src/numbers/store.ts. Never across spaces: each space's own, at its own
 *   rate. Spending and Income are logged through the routes of numbers.
 * - Wealth is read by the person in their own space, a group's owners, and
 *   anyone in a group who sees one of its accounts, Spending or Income; 404
 *   for anyone else.
 * - Balances are written by whoever may log each account (src/numbers/
 *   checks.ts), on a day at most one day after the writer's today; budgets
 *   by whoever may change their Spending; the rate and the notices are the
 *   space's owners'.
 *
 * Each check and the change it allows are one immediate transaction, and
 * each read one deferred transaction.
 */
import {
  balancesQuerySchema,
  balancesRequestSchema,
  budgetCategorySchema,
  budgetRequestSchema,
  currencyOf,
  rateRequestSchema,
  timeZoneOf,
  wealthQuerySchema,
  type BalancesOnDay,
  type BalancesResponse,
  type Currency,
  type Entry,
  type Metric,
  type Wealth,
  WEALTH_KINDS,
} from "@hearth/shared";
import type { Hono } from "hono";
import { localTime, monthEnd, monthStart } from "../days";
import type { Db } from "../db/database";
import { membershipOf, type Membership } from "../db/people";
import { readBody, readQuery } from "../http/body";
import type { Env, RequireMember } from "../http/env";
import { notFound, Refusal } from "../http/errors";
import { checkDay, checkValue, requireChanger, requireLogger } from "../numbers/checks";
import { BY_HAND } from "../numbers/routes";
import { balanceDays, flowTotals } from "../numbers/series";
import { seenBudgets, seenMetric, seenMetrics } from "../numbers/seen";
import { addEntry, closeMoneyNotices, deleteBudget, entryByKey, moneyNotices, rateOf, setBudget, setRate } from "../numbers/store";
import { monthFlows } from "./month";
import { balanceOn, worthLine, worthOf, type AccountDays } from "./worth";

export type WealthRoutesOptions = {
  db: Db;
  requireMember: RequireMember;
  /** The time now, which each person's today is worked out from. */
  now: () => Date;
};

/** An account's currency: its metric's, which every account has. */
const currencyOfAccount = (metric: Metric): Currency => metric.currency ?? "USD";

/** Adds the routes to the application. Call it before the catch-all for unknown `/api` paths. */
export function registerWealthRoutes(app: Hono<Env>, options: WealthRoutesOptions): void {
  const { db, requireMember, now } = options;

  /** The person's place in the space; 404 when they are not in it. */
  const memberOf = (userId: string, spaceId: string): Membership => {
    const membership = membershipOf(db, userId, spaceId);
    if (!membership) throw notFound();
    return membership;
  };

  /** 403 for a member of a group doing what its owners do. */
  const requireOwner = (membership: Membership, action: string) => {
    if (membership.role !== "owner") throw new Refusal(403, "forbidden", `${action} is for the space's owners.`);
  };

  /** The accounts of a space the person sees, archived ones too, in their order. */
  const accountsOf = (viewer: string, spaceId: string) =>
    seenMetrics(db, { viewer, spaceId }).filter((metric) => metric.kind === "balance");

  // A space's accounts, today's net worth and its line, and the month's spending and income, as the person sees them.
  app.get("/api/spaces/:spaceId/wealth", requireMember, (c) => {
    const { range = "1y" } = readQuery(c, wealthQuerySchema);
    const user = c.get("user");
    const spaceId = c.req.param("spaceId");
    const today = localTime(timeZoneOf(user), now()).day;
    const month = { from: monthStart(today), to: monthEnd(today) };
    const body: Wealth = db
      .transaction((): Wealth => {
        const membership = memberOf(user.id, spaceId);
        const seen = seenMetrics(db, { viewer: user.id, spaceId }).filter((metric) => (WEALTH_KINDS as readonly string[]).includes(metric.kind));
        const metrics = seen.filter((metric) => metric.kind === "balance");
        // A group's Wealth is its owners', and theirs who see one of its accounts, Spending or Income.
        if (membership.role !== "owner" && seen.length === 0) throw notFound();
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
          today,
          rate,
          accounts,
          byCurrency,
          worth,
          line: worth ? { range, currency: worth.currency, points: worthLine(lines, range, today, worth.currency, rate) } : null,
          notices: membership.role === "owner" ? moneyNotices(db, spaceId) : [],
          month: {
            ...month,
            flows: monthFlows(
              seen,
              flowTotals(db, { viewer: user.id, spaceId, ...month }),
              seenBudgets(db, { viewer: user.id, spaceId }),
              currencyOf(user),
              rate,
            ),
          },
        };
      })
      .deferred();
    return c.json(body);
  });

  // What each account the person sees held at the end of a day, for "Update balances".
  app.get("/api/spaces/:spaceId/balances", requireMember, (c) => {
    const { day } = readQuery(c, balancesQuerySchema);
    const viewer = c.get("user").id;
    const spaceId = c.req.param("spaceId");
    const body: BalancesOnDay = db
      .transaction((): BalancesOnDay => {
        memberOf(viewer, spaceId);
        const days = balanceDays(db, { viewer, spaceId, to: day });
        return {
          day,
          balances: accountsOf(viewer, spaceId).map((metric) => ({ metricId: metric.id, value: balanceOn(days.get(metric.id) ?? [], day)?.value ?? null })),
        };
      })
      .deferred();
    return c.json(body);
  });

  // "Update balances": what each account held at the end of a day, an entry each, all of them or none.
  app.post("/api/spaces/:spaceId/balances", requireMember, async (c) => {
    const request = await readBody(c, balancesRequestSchema);
    const user = c.get("user");
    const spaceId = c.req.param("spaceId");
    const instant = now();
    const outcome = db
      .transaction((): { entries: Entry[]; created: boolean } => {
        const membership = memberOf(user.id, spaceId);
        checkDay(user, request.day, instant);
        const entries: Entry[] = [];
        let created = false;
        request.balances.forEach(({ metricId, value, key }, index) => {
          const metric = seenMetric(db, { viewer: user.id, spaceId, metricId });
          if (!metric) throw notFound();
          if (metric.kind !== "balance") {
            throw new Refusal(400, "invalid_request", `balances.${index}.metricId: Only an account has a balance.`, `balances.${index}.metricId`);
          }
          const earlier = entryByKey(db, { spaceId, metricId, source: BY_HAND, key });
          if (earlier) {
            if (earlier.createdBy !== user.id) {
              throw new Refusal(409, "conflict", `balances.${index}.key: Someone else's entry has this key.`, `balances.${index}.key`);
            }
            entries.push(earlier);
            return;
          }
          requireLogger(membership, metric, user.id);
          checkValue("balance", value, `balances.${index}.value`);
          entries.push(
            addEntry(
              db,
              {
                spaceId,
                metricId,
                createdBy: user.id,
                day: request.day,
                at: null,
                value,
                currency: metric.currency,
                tag: null,
                note: null,
                source: BY_HAND,
                key,
              },
              instant.toISOString(),
            ),
          );
          created = true;
        });
        return { entries, created };
      })
      .immediate();
    return c.json({ entries: outcome.entries } satisfies BalancesResponse, outcome.created ? 201 : 200);
  });

  /** A budget's category from its address: as an entry's (400 at `category` otherwise). */
  const categoryOf = (text: string): string => {
    const parsed = budgetCategorySchema.safeParse(text);
    if (!parsed.success) throw new Refusal(400, "invalid_request", "category: A category is 1 to 40 characters.", "category");
    return parsed.data;
  };

  /** A metric of Spending the person may change, for its budgets: 404 for one they do not see, 403 for a group's member, 400 for any other kind. */
  const budgetedSpending = (viewer: string, spaceId: string, metricId: string): Metric => {
    const membership = memberOf(viewer, spaceId);
    const metric = seenMetric(db, { viewer, spaceId, metricId });
    if (!metric) throw notFound();
    requireChanger(membership, "Setting a group's budgets");
    if (metric.kind !== "spending") throw new Refusal(400, "invalid_request", "kind: Only Spending has budgets.", "kind");
    return metric;
  };

  // The most to spend on a category each month, in place of the budget it had.
  app.put("/api/spaces/:spaceId/metrics/:metricId/budgets/:category", requireMember, async (c) => {
    const { amount, currency } = await readBody(c, budgetRequestSchema);
    const viewer = c.get("user").id;
    const { spaceId, metricId } = c.req.param();
    const category = categoryOf(c.req.param("category"));
    db.transaction(() => {
      budgetedSpending(viewer, spaceId, metricId);
      setBudget(db, { spaceId, metricId, category, amount, currency, createdBy: viewer }, now().toISOString());
    }).immediate();
    return c.body(null, 204);
  });

  // A category's budget taken away.
  app.delete("/api/spaces/:spaceId/metrics/:metricId/budgets/:category", requireMember, (c) => {
    const viewer = c.get("user").id;
    const { spaceId, metricId } = c.req.param();
    const category = categoryOf(c.req.param("category"));
    db.transaction(() => {
      budgetedSpending(viewer, spaceId, metricId);
      deleteBudget(db, { spaceId, metricId, category });
    }).immediate();
    return c.body(null, 204);
  });

  // The space's rate, yuan to a dollar, or none: its owners'.
  app.put("/api/spaces/:spaceId/rate", requireMember, async (c) => {
    const { cnyPerUsd } = await readBody(c, rateRequestSchema);
    const viewer = c.get("user").id;
    const spaceId = c.req.param("spaceId");
    db.transaction(() => {
      requireOwner(memberOf(viewer, spaceId), "Setting the rate");
      setRate(db, { spaceId, rate: cnyPerUsd });
    }).immediate();
    return c.body(null, 204);
  });

  // Closes the notices of what moves of Money's data did, for every owner of the space.
  app.delete("/api/spaces/:spaceId/wealth/notices", requireMember, (c) => {
    const viewer = c.get("user").id;
    const spaceId = c.req.param("spaceId");
    db.transaction(() => {
      requireOwner(memberOf(viewer, spaceId), "Closing what the move of Money's data said");
      closeMoneyNotices(db, spaceId);
    }).immediate();
    return c.body(null, 204);
  });
}
