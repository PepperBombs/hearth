/**
 * The routes of numbers (docs/quantified.md, "Routes"): a space's metrics,
 * a metric's entries, its values by day, week or month with its streaks,
 * a person's rest days, and Today in one answer (./today.ts). The shapes
 * are in `@hearth/shared`. Wealth's own routes (net worth, "Update
 * balances", the rate) are in src/wealth/routes.ts.
 *
 * - Reads go through `SEEN` (./seen.ts): a metric the person does not see
 *   whole is 404, as one that is not there, and so is anyone else's entry.
 * - In a person's own space, they do everything. In a group, which keeps
 *   Wealth's kinds alone, its owners define, change and delete its metrics
 *   (403 for a member), each saying who sees it and who logs it; those who
 *   see one log it as it says (./checks.ts, `mayLog`); an entry is changed
 *   or deleted by its writer or an owner, and stays with the group when its
 *   writer leaves, unless they take it with them.
 * - Accounts (kind "balance") came with Wealth (step 6), Spending and
 *   Income with step 7: each entry of theirs keeps the currency it was
 *   spent or earned in, the writer's own when left out.
 * - Values travel in their kind's stored unit; the web app converts them.
 * - A day is the writer's own date, at most one day after their today in
 *   their own zone (`src/days.ts`).
 * - Rest days are the person's own, in their own space, for one metric of
 *   it or every one: at most 50 runs, each at most 366 days, before or
 *   after today. Streaks are counted up to the viewer's today
 *   (./streaks.ts).
 * - "Your data" (step 12) is the person's own space alone: the file of its
 *   entries (./your-data.ts), and every number of it deleted, with their
 *   rest days, once they confirm; what they logged in a group stays there.
 *
 * Each check and the change it allows are one immediate transaction, and
 * each read one deferred transaction.
 */
import {
  currencyOf,
  createMetricRequestSchema,
  dayValuesQuerySchema,
  deleteMetricRequestSchema,
  deleteNumbersRequestSchema,
  entryListQuerySchema,
  entryPatchSchema,
  KINDS,
  MAX_REST_DAYS,
  MAX_REST_RUNS,
  METRIC_COLORS,
  metricPatchSchema,
  newEntryRequestSchema,
  newRestDaysRequestSchema,
  numbersCsvName,
  timeZoneOf,
  type CreateMetricResponse,
  type DayValues,
  type Entry,
  type EntryList,
  type Metric,
  type MetricColor,
  type MetricList,
  type MyEntries,
  type RestDay,
  type RestDayList,
  type Today,
  WEALTH_KINDS,
} from "@hearth/shared";
import type { Hono } from "hono";
import { dayNumber, localTime } from "../days";
import type { Db } from "../db/database";
import { findUserById, membershipOf, personalSpaceOf, type Membership } from "../db/people";
import { readBody, readOptionalBody, readQuery } from "../http/body";
import type { Env, RequireMember } from "../http/env";
import { notFound, Refusal } from "../http/errors";
import { checkDay, checkValue, isFlow, requireChanger, requireLogger } from "./checks";
import { dayValues, MAX_PERIODS, rangeFor } from "./series";
import { seenEntry, seenMetric, seenMetrics } from "./seen";
import {
  addEntry,
  addRestDays,
  colorsInUse,
  countEntriesBy,
  countMetrics,
  countRestDays,
  createMetric,
  deleteAllNumbers,
  deleteEntry,
  deleteMetric,
  deleteRestDays,
  entryByKey,
  findEntry,
  listEntries,
  listRestDays,
  MAX_METRICS,
  setMetricPeople,
  updateEntry,
  updateMetric,
} from "./store";
import { readStreak, restFor } from "./streaks";
import { readToday } from "./today";
import { numbersCsv } from "./your-data";

export type NumbersRoutesOptions = {
  db: Db;
  requireMember: RequireMember;
  /** The time now, which each person's today is worked out from. */
  now: () => Date;
  /** Receives what goes wrong once an answer has begun, as a file of one's numbers being sent. */
  logError: (error: unknown) => void;
};

/** The source of an entry logged through these routes, and through "Update balances": typed by hand. */
export const BY_HAND = "hand";

/** The colour fewest of the space's open metrics have, the first of `METRIC_COLORS` among equals. */
function freeColor(db: Db, spaceId: string): MetricColor {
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
function refuseAudience(request: { seenBy?: string; loggers?: string; people?: readonly unknown[] }): void {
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

/** Adds the routes to the application. Call it before the catch-all for unknown `/api` paths. */
export function registerNumbersRoutes(app: Hono<Env>, options: NumbersRoutesOptions): void {
  const { db, requireMember, now, logError } = options;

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

  /** The person's own space, which every person on the server has. */
  const ownSpace = (userId: string): string => {
    const spaceId = personalSpaceOf(db, userId);
    if (spaceId === null) throw new Error("A person on the server has no space of their own.");
    return spaceId;
  };

  /** 400 unless each person named is a member of the group who is not an owner, who sees and logs every metric of it already. */
  const checkPeople = (spaceId: string, people: readonly { userId: string }[]) => {
    for (const person of people) {
      if (membershipOf(db, person.userId, spaceId)?.role !== "member") {
        throw new Refusal(400, "invalid_request", "people: Name members of the group who are not its owners.", "people");
      }
    }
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

  // A new metric: of any kind in one's own space, of Wealth's in a group.
  app.post("/api/spaces/:spaceId/metrics", requireMember, async (c) => {
    const request = await readBody(c, createMetricRequestSchema);
    const user = c.get("user");
    const spaceId = c.req.param("spaceId");
    const { kind } = request;
    const id = db
      .transaction(() => {
        const membership = memberOf(user.id, spaceId);
        requireChanger(membership, "Defining a group's metrics");
        if (membership.kind === "group") {
          if (!(WEALTH_KINDS as readonly string[]).includes(kind)) {
            throw new Refusal(400, "invalid_request", "kind: A group keeps Wealth's metrics alone.", "kind");
          }
          checkPeople(spaceId, request.people ?? []);
        } else {
          refuseAudience(request);
        }
        const rules = KINDS[kind];
        if (kind === "own") {
          if (request.name === undefined) throw new Refusal(400, "invalid_request", "name: A metric of one's own needs a name.", "name");
        } else {
          if (request.unit !== undefined) throw new Refusal(400, "invalid_request", "unit: Only a metric of one's own has a unit to choose.", "unit");
          if (request.daily !== undefined && request.daily !== rules.daily) {
            throw new Refusal(400, "invalid_request", "daily: How a day adds up is fixed by the metric's kind.", "daily");
          }
        }
        if (kind === "balance") {
          if (request.name === undefined) throw new Refusal(400, "invalid_request", "name: An account needs a name.", "name");
          if (request.currency === undefined) throw new Refusal(400, "invalid_request", "currency: An account needs its currency.", "currency");
        } else {
          if (request.currency !== undefined) throw new Refusal(400, "invalid_request", "currency: Only an account has a currency of its own.", "currency");
          if (request.account !== undefined) throw new Refusal(400, "invalid_request", "account: Only an account has a type.", "account");
        }
        if (countMetrics(db, spaceId) >= MAX_METRICS) {
          throw new Refusal(409, "conflict", `A space holds at most ${MAX_METRICS} metrics. Delete one to add another.`);
        }
        const instant = now().toISOString();
        const metricId = createMetric(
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
            currency: kind === "balance" ? (request.currency ?? null) : null,
            account: kind === "balance" ? (request.account ?? "other") : null,
            seenBy: request.seenBy ?? "members",
            loggers: request.loggers ?? "members",
          },
          instant,
        );
        if (request.people && request.people.length > 0) {
          setMetricPeople(db, { spaceId, metricId, people: request.people, chosenBy: user.id }, instant);
        }
        return metricId;
      })
      .immediate();
    return c.json({ id } satisfies CreateMetricResponse, 201);
  });

  // A metric's name, target, colour, model level, position, archive, an account's type, who sees and logs it.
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
        if (patch.name === null && metric.kind === "balance") {
          throw new Refusal(400, "invalid_request", "name: An account keeps a name.", "name");
        }
        if (patch.account !== undefined && metric.kind !== "balance") {
          throw new Refusal(400, "invalid_request", "account: Only an account has a type.", "account");
        }
        if (membership.kind === "group") checkPeople(spaceId, patch.people ?? []);
        else refuseAudience(patch);
        const instant = now().toISOString();
        updateMetric(db, { spaceId, metricId, patch }, instant);
        if (patch.people !== undefined) setMetricPeople(db, { spaceId, metricId, people: patch.people, chosenBy: viewer }, instant);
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
        const membership = memberOf(user.id, spaceId);
        const earlier = entryByKey(db, { spaceId, metricId, source: BY_HAND, key: request.key });
        if (earlier) {
          if (earlier.createdBy !== user.id) {
            throw new Refusal(409, "conflict", "key: Someone else's entry has this key.", "key");
          }
          return { entry: earlier, kept: true };
        }
        requireLogger(membership, metric, user.id);
        if (request.currency !== undefined && !isFlow(metric.kind)) {
          throw new Refusal(400, "invalid_request", "currency: Only spending and income take a currency of their own.", "currency");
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
            currency: metric.kind === "balance" ? metric.currency : isFlow(metric.kind) ? (request.currency ?? currencyOf(user)) : null,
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
        if (patch.currency !== undefined && !isFlow(entry.kind)) {
          throw new Refusal(400, "invalid_request", "currency: Only spending and income take a currency of their own.", "currency");
        }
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

  // How many entries the person wrote in a group: what leaving it with them takes.
  app.get("/api/spaces/:spaceId/my-entries", requireMember, (c) => {
    const viewer = c.get("user").id;
    const spaceId = c.req.param("spaceId");
    const body: MyEntries = db
      .transaction(() => {
        const membership = memberOf(viewer, spaceId);
        if (membership.kind === "personal") {
          throw new Refusal(409, "conflict", "A personal space is for one person: nobody leaves it.");
        }
        return { count: countEntriesBy(db, { spaceId, userId: viewer }) };
      })
      .deferred();
    return c.json(body);
  });

  // A metric's values by day, week or month, the days read added up, and its streaks up to the viewer's today.
  app.get("/api/spaces/:spaceId/metrics/:metricId/days", requireMember, (c) => {
    const query = readQuery(c, dayValuesQuerySchema);
    const by = query.by ?? "day";
    if (query.from > query.to) throw new Refusal(400, "invalid_request", "to: The last day comes before the first.", "to");
    if (rangeFor(by, query.from, query.to).periods > MAX_PERIODS) {
      throw new Refusal(400, "invalid_request", `from: One read holds at most ${MAX_PERIODS} periods.`, "from");
    }
    const user = c.get("user");
    const { spaceId, metricId } = c.req.param();
    const today = localTime(timeZoneOf(user), now()).day;
    const body: DayValues = db
      .transaction((): DayValues => {
        const metric = metricFor(user.id, spaceId, metricId);
        // The viewer's rest days, which are in their own space alone: none for a group's metric.
        const rest = restFor(listRestDays(db, { spaceId, userId: user.id }), metric.id);
        return { ...dayValues(db, metric, { spaceId, from: query.from, to: query.to, by }), streak: readStreak(db, { spaceId, metric, rest, today }) };
      })
      .deferred();
    return c.json(body);
  });

  // Today in one answer: the person's tiles, "Not logged yet", their net worth and "This week".
  app.get("/api/today", requireMember, (c) => {
    const user = c.get("user");
    const instant = now();
    const body: Today = db.transaction(() => readToday(db, user, instant)).deferred();
    return c.json(body);
  });

  // The person's rest days, the latest first.
  app.get("/api/me/rest-days", requireMember, (c) => {
    const viewer = c.get("user").id;
    const body: RestDayList = db.transaction(() => ({ restDays: listRestDays(db, { spaceId: ownSpace(viewer), userId: viewer }) })).deferred();
    return c.json(body);
  });

  // Days the person rests, for one metric of their own space or every one, with a reason or none.
  app.post("/api/me/rest-days", requireMember, async (c) => {
    const request = await readBody(c, newRestDaysRequestSchema);
    if (request.from > request.to) throw new Refusal(400, "invalid_request", "to: The last day comes before the first.", "to");
    if (dayNumber(request.to) - dayNumber(request.from) + 1 > MAX_REST_DAYS) {
      throw new Refusal(400, "invalid_request", `to: A run of rest days holds at most ${MAX_REST_DAYS} days.`, "to");
    }
    const viewer = c.get("user").id;
    const run = db
      .transaction((): RestDay => {
        const spaceId = ownSpace(viewer);
        // A metric of their own space alone: a group's, or anyone else's, is not there.
        if (request.metricId !== undefined) metricFor(viewer, spaceId, request.metricId);
        if (countRestDays(db, { spaceId, userId: viewer }) >= MAX_REST_RUNS) {
          throw new Refusal(409, "conflict", `A person keeps at most ${MAX_REST_RUNS} runs of rest days. Delete one to add another.`);
        }
        return addRestDays(
          db,
          { spaceId, createdBy: viewer, from: request.from, to: request.to, metricId: request.metricId ?? null, reason: request.reason ?? null },
          now().toISOString(),
        );
      })
      .immediate();
    return c.json(run satisfies RestDay, 201);
  });

  // One run of the person's rest days deleted.
  app.delete("/api/me/rest-days/:restDayId", requireMember, (c) => {
    const viewer = c.get("user").id;
    const restDayId = c.req.param("restDayId");
    db.transaction(() => {
      if (!deleteRestDays(db, { spaceId: ownSpace(viewer), userId: viewer, restDayId })) throw notFound();
    }).immediate();
    return c.body(null, 204);
  });

  // "Download my numbers": every entry of the person's own space, one line each, sent as it is read.
  app.get("/api/me/numbers.csv", requireMember, (c) => {
    const user = c.get("user");
    const spaceId = db.transaction(() => ownSpace(user.id)).deferred();
    const name = numbersCsvName(localTime(timeZoneOf(user), now()).day);
    return c.body(numbersCsv(db, { viewer: user.id, spaceId }, logError), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      // Sent in chunks from its first line. Without this, @hono/node-server reads the start of an answer before
      // it sends it, takes a stream that fails there for one that ended, and sends what it read with a length:
      // a file whose first page could not be read would arrive as if whole.
      "Transfer-Encoding": "chunked",
    });
  });

  // "Delete all my numbers": every metric of the person's own space with its history, and their rest days, once confirmed.
  app.delete("/api/me/numbers", requireMember, async (c) => {
    const { confirm } = await readOptionalBody(c, deleteNumbersRequestSchema);
    if (confirm !== true) {
      throw new Refusal(409, "confirm_required", "Deleting all of one's numbers cannot be undone. Send confirm: true to confirm.", "confirm");
    }
    const viewer = c.get("user").id;
    db.transaction(() => deleteAllNumbers(db, { spaceId: ownSpace(viewer), userId: viewer })).immediate();
    // secure_delete has overwritten what was deleted in the pages written to the log; written back to the file now,
    // they replace its older copies there, and the log is emptied, rather than at the next automatic checkpoint.
    // The numbers are deleted either way: a checkpoint that fails is told, and the next one does its work. One that
    // another reader of the database (the deploy's copy of it) kept from finishing fails without an error, as busy.
    try {
      const [done] = db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number; log: number; checkpointed: number }[];
      if (done?.busy) {
        logError(
          new Error(
            `The checkpoint after "Delete all my numbers" could not finish while another reader held the log ` +
              `(${done.checkpointed} of ${done.log} pages written back); the next checkpoint does its work.`,
          ),
        );
      }
    } catch (error) {
      logError(error);
    }
    return c.body(null, 204);
  });
}
