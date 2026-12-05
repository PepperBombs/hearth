/**
 * A new metric and a new entry, checked and kept: what `POST
 * /api/spaces/:spaceId/metrics` and `POST .../entries` do (./routes.ts),
 * and the chat's `define_metric` and `log` (src/model/tools.ts) with them,
 * so that a model meets the very rules a person does (docs/quantified.md,
 * "Routes" and "Chat tools"). Each runs in its caller's immediate
 * transaction, after the caller has found the person's place in the space
 * and, for an entry, the metric through `SEEN` (./seen.ts).
 */
import {
  currencyOf,
  KINDS,
  METRIC_COLORS,
  WEALTH_KINDS,
  type CreateMetricRequest,
  type Currency,
  type Entry,
  type Metric,
  type MetricColor,
  type User,
} from "@hearth/shared";
import type { Db } from "../db/database";
import { membershipOf, type Membership } from "../db/people";
import { Refusal } from "../http/errors";
import { checkDay, checkValue, isFlow, requireChanger, requireLogger } from "./checks";
import { addEntry, colorsInUse, countMetrics, createMetric, MAX_METRICS, setMetricPeople } from "./store";

/** The colour fewest of the space's open metrics have, the first of `METRIC_COLORS` among equals. */
export function freeColor(db: Db, spaceId: string): MetricColor {
  const used = colorsInUse(db, spaceId);
  let best: MetricColor = METRIC_COLORS[0];
  for (const color of METRIC_COLORS) {
    if ((used.get(color) ?? 0) < (used.get(best) ?? 0)) best = color;
  }
  return best;
}

/**
 * 400 for who sees and logs a metric of a personal space, which is its
 * person's alone: only the defaults, said or left out.
 */
export function refuseAudience(request: { seenBy?: string; loggers?: string; people?: readonly unknown[] }): void {
  if (request.seenBy !== undefined && request.seenBy !== "members") {
    throw new Refusal(400, "invalid_request", "seenBy: A metric of one's own space is its person's alone.", "seenBy");
  }
  if (request.loggers !== undefined && request.loggers !== "members") {
    throw new Refusal(400, "invalid_request", "loggers: A metric of one's own space is its person's alone.", "loggers");
  }
  if (request.people !== undefined && request.people.length > 0) {
    throw new Refusal(400, "invalid_request", "people: A metric of one's own space is its person's alone.", "people");
  }
}

/** 400 unless each person named is a member of the group who is not an owner, who sees and logs every metric of it already. */
export function checkPeople(db: Db, spaceId: string, people: readonly { userId: string }[]): void {
  for (const person of people) {
    if (membershipOf(db, person.userId, spaceId)?.role !== "member") {
      throw new Refusal(400, "invalid_request", "people: Name members of the group who are not its owners.", "people");
    }
  }
}

/**
 * A new metric, of any kind in one's own space, of Wealth's in a group by
 * its owners, as `createMetricRequestSchema` says, and its ID. Refused: 403
 * for a member of a group, 400 for a kind or a field the space or the kind
 * does not take, 409 when the space holds `MAX_METRICS`.
 */
export function defineMetric(
  db: Db,
  request: { userId: string; spaceId: string; membership: Membership; metric: CreateMetricRequest },
  now: Date,
): string {
  const { userId, spaceId, membership, metric: wanted } = request;
  const { kind } = wanted;
  requireChanger(membership, "Defining a group's metrics");
  if (membership.kind === "group") {
    if (!(WEALTH_KINDS as readonly string[]).includes(kind)) {
      throw new Refusal(400, "invalid_request", "kind: A group keeps Wealth's metrics alone.", "kind");
    }
    checkPeople(db, spaceId, wanted.people ?? []);
  } else {
    refuseAudience(wanted);
  }
  const rules = KINDS[kind];
  if (kind === "own") {
    if (wanted.name === undefined) throw new Refusal(400, "invalid_request", "name: A metric of one's own needs a name.", "name");
  } else {
    if (wanted.unit !== undefined) throw new Refusal(400, "invalid_request", "unit: Only a metric of one's own has a unit to choose.", "unit");
    if (wanted.daily !== undefined && wanted.daily !== rules.daily) {
      throw new Refusal(400, "invalid_request", "daily: How a day adds up is fixed by the metric's kind.", "daily");
    }
  }
  if (kind === "balance") {
    if (wanted.name === undefined) throw new Refusal(400, "invalid_request", "name: An account needs a name.", "name");
    if (wanted.currency === undefined) throw new Refusal(400, "invalid_request", "currency: An account needs its currency.", "currency");
  } else {
    if (wanted.currency !== undefined) throw new Refusal(400, "invalid_request", "currency: Only an account has a currency of its own.", "currency");
    if (wanted.account !== undefined) throw new Refusal(400, "invalid_request", "account: Only an account has a type.", "account");
  }
  if (countMetrics(db, spaceId) >= MAX_METRICS) {
    throw new Refusal(409, "conflict", `A space holds at most ${MAX_METRICS} metrics. Delete one to add another.`);
  }
  const instant = now.toISOString();
  const metricId = createMetric(
    db,
    {
      spaceId,
      createdBy: userId,
      kind,
      name: wanted.name ?? null,
      unit: wanted.unit ?? null,
      daily: rules.daily ?? wanted.daily ?? "sum",
      better: wanted.better ?? rules.better,
      target: wanted.target ?? null,
      targetPer: wanted.targetPer ?? "day",
      color: wanted.color ?? freeColor(db, spaceId),
      model: wanted.model ?? "log",
      currency: kind === "balance" ? (wanted.currency ?? null) : null,
      account: kind === "balance" ? (wanted.account ?? "other") : null,
      seenBy: wanted.seenBy ?? "members",
      loggers: wanted.loggers ?? "members",
    },
    instant,
  );
  if (wanted.people && wanted.people.length > 0) {
    setMetricPeople(db, { spaceId, metricId, people: wanted.people, chosenBy: userId }, instant);
  }
  return metricId;
}

/** One value to log, in its kind's stored unit, from a source under a key it made. */
export type NewValue = {
  day: string;
  at: string | null;
  value: number;
  /** For Spending and Income alone: the writer's own (`currencyOf`) when left out. */
  currency?: Currency;
  tag: string | null;
  note: string | null;
  source: string;
  key: string;
};

/**
 * Keeps a value logged by the person to a metric they see, and answers
 * with the entry. Refused: 403 for a group's metric they see but may not
 * log, 400 for a currency of a kind that takes none, a value outside its
 * kind's range or a day more than one day after their today. A balance's
 * currency is its account's; Spending's and Income's the one given, or the
 * writer's own.
 */
export function logEntry(
  db: Db,
  request: { user: Pick<User, "id" | "timeZone" | "currency" | "locale">; spaceId: string; membership: Membership; metric: Metric; value: NewValue },
  now: Date,
): Entry {
  const { user, spaceId, membership, metric, value } = request;
  requireLogger(membership, metric, user.id);
  if (value.currency !== undefined && !isFlow(metric.kind)) {
    throw new Refusal(400, "invalid_request", "currency: Only spending and income take a currency of their own.", "currency");
  }
  checkValue(metric.kind, value.value);
  checkDay(user, value.day, now);
  return addEntry(
    db,
    {
      spaceId,
      metricId: metric.id,
      createdBy: user.id,
      day: value.day,
      at: value.at,
      value: value.value,
      currency: metric.kind === "balance" ? metric.currency : isFlow(metric.kind) ? (value.currency ?? currencyOf(user)) : null,
      tag: value.tag,
      // An empty note is none.
      note: value.note || null,
      source: value.source,
      key: value.key,
    },
    now.toISOString(),
  );
}
