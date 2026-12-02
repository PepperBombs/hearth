/**
 * The routes of numbers (docs/quantified.md, "Routes"): a space's metrics,
 * a metric's entries, and its values by day, week or month. The shapes are
 * in `@hearth/shared`.
 *
 * - Reads go through `SEEN` (./seen.ts): a metric the person does not see
 *   whole is 404, as one that is not there, and so is anyone else's entry.
 * - In a person's own space, they do everything. In a group, its owners
 *   change and delete its metrics (403 for a member), and an entry is
 *   changed or deleted by its writer or an owner. A group keeps Wealth's
 *   kinds alone, which come with Wealth (step 6): until then no route
 *   defines a metric in a group, nor defines or logs one of Wealth's kinds.
 * - Values travel in their kind's stored unit; the web app converts them.
 * - A day is the writer's own date, at most one day after their today in
 *   their own zone (`src/days.ts`).
 *
 * Each check and the change it allows are one immediate transaction, and
 * each read one deferred transaction.
 */
import {
  createMetricRequestSchema,
  dayValuesQuerySchema,
  deleteMetricRequestSchema,
  entryListQuerySchema,
  entryPatchSchema,
  KINDS,
  METRIC_COLORS,
  metricPatchSchema,
  newEntryRequestSchema,
  timeZoneOf,
  WEALTH_KINDS,
  type CreateMetricResponse,
  type DayValues,
  type Entry,
  type EntryList,
  type Metric,
  type MetricColor,
  type MetricKind,
  type MetricList,
  type User,
} from "@hearth/shared";
import type { Hono } from "hono";
import { addDays, localTime } from "../days";
import type { Db } from "../db/database";
import { findUserById, membershipOf, type Membership } from "../db/people";
import { readBody, readOptionalBody, readQuery } from "../http/body";
import type { Env, RequireMember } from "../http/env";
import { notFound, Refusal } from "../http/errors";
import { dayValues, MAX_PERIODS, rangeFor } from "./series";
import { seenEntry, seenMetric, seenMetrics } from "./seen";
import {
  addEntry,
  colorsInUse,
  countMetrics,
  createMetric,
  deleteEntry,
  deleteMetric,
  entryByKey,
  findEntry,
  listEntries,
  MAX_METRICS,
  updateEntry,
  updateMetric,
} from "./store";

export type NumbersRoutesOptions = {
  db: Db;
  requireMember: RequireMember;
  /** The time now, which each person's today is worked out from. */
  now: () => Date;
};

/** The source of an entry logged through these routes: typed by hand. */
const BY_HAND = "hand";

const isWealth = (kind: MetricKind) => (WEALTH_KINDS as readonly MetricKind[]).includes(kind);

/** 400 for one of Wealth's kinds, which come with Wealth. */
function refuseWealth(kind: MetricKind): void {
  if (isWealth(kind)) {
    throw new Refusal(400, "invalid_request", "kind: Accounts, Spending and Income come with Wealth.", "kind");
  }
}

/** 403 for a member of a group changing what its owners change. */
function requireChanger(membership: Membership, action: string): void {
  if (membership.kind === "group" && membership.role !== "owner") {
    throw new Refusal(403, "forbidden", `${action} is for the group's owners.`);
  }
}

/** 400 for a value its kind does not hold. */
function checkValue(kind: MetricKind, value: number): void {
  const rules = KINDS[kind];
  if (value < rules.min || value > rules.max || (rules.whole && !Number.isInteger(value))) {
    throw new Refusal(
      400,
      "invalid_request",
      `value: A value of this kind is ${rules.whole ? "a whole number " : ""}from ${rules.min} to ${rules.max}.`,
      "value",
    );
  }
}

/** 400 for a day more than one day after the writer's own today. */
function checkDay(writer: Pick<User, "timeZone">, day: string, now: Date): void {
  const latest = addDays(localTime(timeZoneOf(writer), now).day, 1);
  if (day > latest) {
    throw new Refusal(400, "invalid_request", "day: A day is at most one day after the writer's today.", "day");
  }
}

/** The colour fewest of the space's open metrics have, the first of `METRIC_COLORS` among equals. */
function freeColor(db: Db, spaceId: string): MetricColor {
  const used = colorsInUse(db, spaceId);
  let best: MetricColor = METRIC_COLORS[0];
  for (const color of METRIC_COLORS) {
    if ((used.get(color) ?? 0) < (used.get(best) ?? 0)) best = color;
  }
  return best;
}

/** Adds the routes to the application. Call it before the catch-all for unknown `/api` paths. */
export function registerNumbersRoutes(app: Hono<Env>, options: NumbersRoutesOptions): void {
  const { db, requireMember, now } = options;

  /** The person's place in the space; 404 when they are not in it. */
  const memberOf = (userId: string, spaceId: string): Membership => {
    const membership = membershipOf(db, userId, spaceId);
    if (!membership) throw notFound();
    return membership;
  };

  /** A metric the person sees whole; 404 otherwise. */
  const metricFor = (viewer: string, spaceId: string, metricId: string): Metric => {
    const metric = seenMetric(db, { viewer, spaceId, metricId });
    if (!metric) throw notFound();
    return metric;
  };

  /**
   * An entry the person may change: one of a metric they see whole, which
   * they wrote or, in a group, whose owner they are. 404 otherwise.
   */
  const changeableEntry = (viewer: string, spaceId: string, entryId: string) => {
    const membership = memberOf(viewer, spaceId);
    const entry = seenEntry(db, { viewer, spaceId, entryId });
    if (!entry || (entry.createdBy !== viewer && membership.role !== "owner")) throw notFound();
    return entry;
  };

  // The space's metrics the person sees.
  app.get("/api/spaces/:spaceId/metrics", requireMember, (c) => {
    const viewer = c.get("user").id;
    const spaceId = c.req.param("spaceId");
    const body: MetricList = db
      .transaction(() => {
        memberOf(viewer, spaceId);
        return { metrics: seenMetrics(db, { viewer, spaceId }) };
      })
      .deferred();
    return c.json(body);
  });

  // A new metric.
  app.post("/api/spaces/:spaceId/metrics", requireMember, async (c) => {
    const request = await readBody(c, createMetricRequestSchema);
    const user = c.get("user");
    const spaceId = c.req.param("spaceId");
    const { kind } = request;
    const id = db
      .transaction(() => {
        const membership = memberOf(user.id, spaceId);
        if (membership.kind === "group") {
          requireChanger(membership, "Defining a group's metrics");
          refuseWealth(kind);
          throw new Refusal(400, "invalid_request", "kind: A group keeps Wealth's metrics alone.", "kind");
        }
        refuseWealth(kind);
        const rules = KINDS[kind];
        if (kind === "own") {
          if (request.name === undefined) throw new Refusal(400, "invalid_request", "name: A metric of one's own needs a name.", "name");
        } else {
          if (request.unit !== undefined) throw new Refusal(400, "invalid_request", "unit: Only a metric of one's own has a unit to choose.", "unit");
          if (request.daily !== undefined && request.daily !== rules.daily) {
            throw new Refusal(400, "invalid_request", "daily: How a day adds up is fixed by the metric's kind.", "daily");
          }
        }
        if (countMetrics(db, spaceId) >= MAX_METRICS) {
          throw new Refusal(409, "conflict", `A space holds at most ${MAX_METRICS} metrics. Delete one to add another.`);
        }
        return createMetric(
          db,
          {
            spaceId,
            createdBy: user.id,
            kind,
            name: request.name ?? null,
            unit: request.unit ?? null,
            daily: rules.daily ?? request.daily ?? "sum",
            better: request.better ?? rules.better,
            target: request.target ?? null,
            targetPer: request.targetPer ?? "day",
            color: request.color ?? freeColor(db, spaceId),
            model: request.model ?? "log",
          },
          now().toISOString(),
        );
      })
      .immediate();
    return c.json({ id } satisfies CreateMetricResponse, 201);
  });

  // A metric's name, target, colour, model level, position, or archived or not.
  app.patch("/api/spaces/:spaceId/metrics/:metricId", requireMember, async (c) => {
    const patch = await readBody(c, metricPatchSchema);
    const viewer = c.get("user").id;
    const { spaceId, metricId } = c.req.param();
    const metric = db
      .transaction((): Metric => {
        const membership = memberOf(viewer, spaceId);
        const metric = metricFor(viewer, spaceId, metricId);
        requireChanger(membership, "Changing a group's metrics");
        if (patch.name === null && metric.kind === "own") {
          throw new Refusal(400, "invalid_request", "name: A metric of one's own keeps a name.", "name");
        }
        updateMetric(db, { spaceId, metricId, patch }, now().toISOString());
        return metricFor(viewer, spaceId, metricId);
      })
      .immediate();
    return c.json(metric satisfies Metric);
  });

  // A metric with its whole history, once its name is sent.
  app.delete("/api/spaces/:spaceId/metrics/:metricId", requireMember, async (c) => {
    const { confirm } = await readOptionalBody(c, deleteMetricRequestSchema);
    const viewer = c.get("user").id;
    const { spaceId, metricId } = c.req.param();
    db.transaction(() => {
      const membership = memberOf(viewer, spaceId);
      const metric = metricFor(viewer, spaceId, metricId);
      requireChanger(membership, "Deleting a group's metrics");
      if ((confirm?.trim() ?? "") !== (metric.name ?? metric.kind)) {
        throw new Refusal(
          409,
          "confirm_required",
          "Deleting a metric deletes its whole history. Send its name, or its kind when it has no name of its own, to confirm.",
          "confirm",
        );
      }
      deleteMetric(db, { spaceId, metricId });
    }).immediate();
    return c.body(null, 204);
  });

  // A metric's entries, the newest first.
  app.get("/api/spaces/:spaceId/metrics/:metricId/entries", requireMember, (c) => {
    const query = readQuery(c, entryListQuerySchema);
    const from = query.from ?? "0000-01-01";
    const to = query.to ?? "9999-12-31";
    if (from > to) throw new Refusal(400, "invalid_request", "to: The last day comes before the first.", "to");
    const viewer = c.get("user").id;
    const { spaceId, metricId } = c.req.param();
    const body: EntryList = db
      .transaction(() => {
        metricFor(viewer, spaceId, metricId);
        return { entries: listEntries(db, { spaceId, metricId, from, to }) };
      })
      .deferred();
    return c.json(body);
  });

  // A value logged by hand; the same key again is the same entry.
  app.post("/api/spaces/:spaceId/metrics/:metricId/entries", requireMember, async (c) => {
    const request = await readBody(c, newEntryRequestSchema);
    const user = c.get("user");
    const { spaceId, metricId } = c.req.param();
    const instant = now();
    const outcome = db
      .transaction((): { entry: Entry; kept: boolean } => {
        const metric = metricFor(user.id, spaceId, metricId);
        refuseWealth(metric.kind);
        const earlier = entryByKey(db, { spaceId, metricId, source: BY_HAND, key: request.key });
        if (earlier) {
          if (earlier.createdBy !== user.id) {
            throw new Refusal(409, "conflict", "key: Someone else's entry has this key.", "key");
          }
          return { entry: earlier, kept: true };
        }
        checkValue(metric.kind, request.value);
        checkDay(user, request.day, instant);
        const entry = addEntry(
          db,
          {
            spaceId,
            metricId,
            createdBy: user.id,
            day: request.day,
            at: request.at ?? null,
            value: request.value,
            tag: request.tag ?? null,
            // An empty note is none.
            note: request.note || null,
            source: BY_HAND,
            key: request.key,
          },
          instant.toISOString(),
        );
        return { entry, kept: false };
      })
      .immediate();
    return c.json(outcome.entry satisfies Entry, outcome.kept ? 200 : 201);
  });

  // One entry changed, by its writer or an owner of the group.
  app.patch("/api/spaces/:spaceId/entries/:entryId", requireMember, async (c) => {
    const patch = await readBody(c, entryPatchSchema);
    const viewer = c.get("user").id;
    const { spaceId, entryId } = c.req.param();
    const instant = now();
    const entry = db
      .transaction((): Entry => {
        const entry = changeableEntry(viewer, spaceId, entryId);
        if (patch.value !== undefined) checkValue(entry.kind, patch.value);
        if (patch.day !== undefined) {
          // The day is the writer's own, whoever changes it.
          const writer = findUserById(db, entry.createdBy);
          if (!writer) throw new Error("An entry's writer is not on the server.");
          checkDay(writer, patch.day, instant);
        }
        updateEntry(db, { spaceId, entryId, patch }, instant.toISOString());
        const changed = findEntry(db, { spaceId, entryId });
        if (!changed) throw new Error("An entry disappeared while it was being changed.");
        return changed;
      })
      .immediate();
    return c.json(entry satisfies Entry);
  });

  // One entry deleted, by its writer or an owner of the group.
  app.delete("/api/spaces/:spaceId/entries/:entryId", requireMember, (c) => {
    const viewer = c.get("user").id;
    const { spaceId, entryId } = c.req.param();
    db.transaction(() => {
      changeableEntry(viewer, spaceId, entryId);
      deleteEntry(db, { spaceId, entryId });
    }).immediate();
    return c.body(null, 204);
  });

  // A metric's values by day, week or month.
  app.get("/api/spaces/:spaceId/metrics/:metricId/days", requireMember, (c) => {
    const query = readQuery(c, dayValuesQuerySchema);
    const by = query.by ?? "day";
    if (query.from > query.to) throw new Refusal(400, "invalid_request", "to: The last day comes before the first.", "to");
    if (rangeFor(by, query.from, query.to).periods > MAX_PERIODS) {
      throw new Refusal(400, "invalid_request", `from: One read holds at most ${MAX_PERIODS} periods.`, "from");
    }
    const viewer = c.get("user").id;
    const { spaceId, metricId } = c.req.param();
    const body: DayValues = db
      .transaction(() => {
        const metric = metricFor(viewer, spaceId, metricId);
        return dayValues(db, metric, { spaceId, from: query.from, to: query.to, by });
      })
      .deferred();
    return c.json(body);
  });
}
