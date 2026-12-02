/**
 * What the routes of numbers (./routes.ts) and of Wealth
 * (src/wealth/routes.ts) check before they write, each a Refusal that names
 * its place (docs/quantified.md, "Routes"): who changes a group's metrics,
 * who logs one, a value its kind holds, a day not ahead of its writer's
 * today. No SQL: the callers read what is checked, in their transaction.
 */
import { KINDS, LATER_KINDS, timeZoneOf, type Metric, type MetricKind, type User } from "@hearth/shared";
import { addDays, localTime } from "../days";
import type { Membership } from "../db/people";
import { Refusal } from "../http/errors";

/** 400 for Spending and Income, which come with step 7 (docs/quantified.md, "Build steps"). */
export function refuseLater(kind: MetricKind, place = "kind"): void {
  if ((LATER_KINDS as readonly MetricKind[]).includes(kind)) {
    throw new Refusal(400, "invalid_request", `${place}: Spending and Income come later.`, place);
  }
}

/** 403 for a member of a group changing what its owners change. */
export function requireChanger(membership: Membership, action: string): void {
  if (membership.kind === "group" && membership.role !== "owner") {
    throw new Refusal(403, "forbidden", `${action} is for the group's owners.`);
  }
}

/**
 * Whether a person logs a metric they see: in their own space, always; in
 * a group, its owners always, everyone who sees it where its `loggers` are
 * its members, and a person named on it with `mayLog`.
 */
export function mayLog(membership: Membership, metric: Pick<Metric, "loggers" | "people">, viewer: string): boolean {
  if (membership.kind === "personal" || membership.role === "owner") return true;
  if (metric.loggers === "members") return true;
  return metric.people.some((person) => person.userId === viewer && person.mayLog);
}

/** 403 for someone who sees a group's metric but does not log it. */
export function requireLogger(membership: Membership, metric: Pick<Metric, "loggers" | "people">, viewer: string): void {
  if (!mayLog(membership, metric, viewer)) {
    throw new Refusal(403, "forbidden", "This metric is logged by the group's owners and the people they chose.");
  }
}

/** 400 for a value its kind does not hold. */
export function checkValue(kind: MetricKind, value: number, place = "value"): void {
  const rules = KINDS[kind];
  if (value < rules.min || value > rules.max || (rules.whole && !Number.isInteger(value))) {
    throw new Refusal(
      400,
      "invalid_request",
      `${place}: A value of this kind is ${rules.whole ? "a whole number " : ""}from ${rules.min} to ${rules.max}.`,
      place,
    );
  }
}

/** 400 for a day more than one day after the writer's own today. */
export function checkDay(writer: Pick<User, "timeZone">, day: string, now: Date, place = "day"): void {
  const latest = addDays(localTime(timeZoneOf(writer), now).day, 1);
  if (day > latest) {
    throw new Refusal(400, "invalid_request", `${place}: A day is at most one day after the writer's today.`, place);
  }
}
