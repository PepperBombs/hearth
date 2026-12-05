/**
 * The chat's tools for numbers (docs/quantified.md, "Chat tools"): what a
 * person's own model may do in the space of the conversation, as that
 * person, at the levels the space's owners and the person chose.
 *
 * - `define_metric` adds a metric, once the person agrees, as `POST
 *   /api/spaces/:spaceId/metrics` adds one (src/numbers/writes.ts).
 * - `log` keeps one entry with source "chat" under a key the server makes,
 *   never the tool call's ID, which is whatever the provider sends. The same
 *   value to the same metric by the same person within two minutes is a
 *   double, refused unless `again` is set.
 * - `change_entry` changes an entry this conversation logged, for 24 hours.
 * - `read_numbers` reads metrics at "Log and read" by day, week or month,
 *   with their streaks, at most `MAX_READ_PERIODS` periods a call.
 *
 * No tool deletes: "Undo" beside what the model did goes through the
 * ordinary routes. Each call is one transaction that reads again the
 * space's level, the person's place in it and the metric, so that what
 * changed while the model answered is obeyed; who sees a metric is `SEEN`'s
 * (src/numbers/seen.ts). Values go to the model and come from it in the
 * units its metric's line names (the person's own: hours of sleep, kg, lb or
 * jin, km or mi; money in its currency), and are stored in their kind's. A
 * refusal goes back to the model as the tool's error, in its own words;
 * what was done is sent to the person as an action (`NumberAction`) and kept
 * with the conversation.
 */
import {
  accountTypeSchema,
  createMetricRequestSchema,
  currencySchema,
  dailySchema,
  daySchema,
  KINDS,
  metricKindSchema,
  metricNameSchema,
  metricUnitSchema,
  noteSchema,
  numberActionSchema,
  periodSchema,
  tagSchema,
  timeZoneOf,
  type ChatEntry,
  type ChatEvent,
  type Currency,
  type EntryPatch,
  type MemberAccess,
  type Metric,
  type MetricKind,
  type NumberAction,
  type User,
} from "@hearth/shared";
import { z } from "zod";
import { assistantLevelOf } from "../assistant/level";
import { localTime } from "../days";
import type { Db } from "../db/database";
import { newId } from "../db/ids";
import { membershipOf, type Membership } from "../db/people";
import { notFound, NOTHING_HERE, Refusal } from "../http/errors";
import { checkDay, checkValue, isFlow, requireLogger } from "../numbers/checks";
import { seenEntry, seenMetric, seenMetrics } from "../numbers/seen";
import { dayValues, flowValues, rangeFor, type CurrencyAmount } from "../numbers/series";
import { findEntry, listEntries, listRestDays, MAX_METRICS, recentDouble, updateEntry } from "../numbers/store";
import { readStreak, restFor } from "../numbers/streaks";
import { defineMetric, logEntry } from "../numbers/writes";
import type { ToolCall, ToolOutcome, ToolSpec } from "./providers";

/** The source of an entry the chat logged. */
export const CHAT_SOURCE = "chat";

/** How long after an entry the same value to the same metric, by the same person, is a double: a message sent twice. */
export const DOUBLE_MS = 2 * 60_000;

/** How long an entry this conversation logged may be changed by it, from when it was logged. */
export const CHANGE_MS = 24 * 60 * 60_000;

/** The most periods one call of `read_numbers` reads, all its metrics together (docs/quantified.md, "Limits"). */
export const MAX_READ_PERIODS = 400;

/** The most characters of a tool's answer the model is given. */
const MAX_TOOL_OUTPUT = 40_000;

/** The units a model may name a value in, besides the one its metric's line names. */
export const GIVEN_UNITS = ["kg", "lb", "jin", "斤", "km", "mi", "hours", "minutes"] as const;
type GivenUnit = (typeof GIVEN_UNITS)[number];

/**
 * How many of a stored unit each unit a model may name is, exactly (a pound
 * is 0.45359237 kg, a jin 0.5 kg, a mile 1.609344 km), and the stored unit
 * it is a unit of (`KINDS[kind].stored`): weight's, distance's, or the
 * minutes of sleep, a workout, focus, study, exercise and mindful minutes.
 */
const GIVEN: Readonly<Record<GivenUnit, { per: number; of: "kg" | "km" | "minutes" }>> = {
  kg: { per: 1, of: "kg" },
  lb: { per: 0.45359237, of: "kg" },
  jin: { per: 0.5, of: "kg" },
  "斤": { per: 0.5, of: "kg" },
  km: { per: 1, of: "km" },
  mi: { per: 1.609344, of: "km" },
  hours: { per: 60, of: "minutes" },
  minutes: { per: 1, of: "minutes" },
};

/** Who the tools act for, where, and what they tell the conversation. */
export type ToolContext = {
  db: Db;
  user: User;
  spaceId: string;
  now: () => Date;
  /** The entries this conversation logged, by ID, as it last left each: what `change_entry` may change. */
  logged: Map<string, LoggedHere>;
  /** Sends what was done to the person; the route keeps it with the conversation. */
  emit: (event: ChatEvent) => Promise<void>;
};

/**
 * An entry a conversation logged, and when: its day and its value as the
 * conversation itself last wrote them, which is all a model is told of it.
 * The entry may read otherwise by now, set right by its person on the
 * metric's page, and that is theirs: a metric at "Log only" is not read.
 */
export type LoggedHere = { entryId: string; metricId: string; day: string; value: number; at: string };

/**
 * An entry this conversation logged, after a change of its own that was
 * kept: the day and the value where the change moved them, and as the
 * conversation knew them where it did not. A kept change holds the entry
 * as it was (`previousDay`, `previous`) and as it was left, for its card
 * and Undo, and not which of them the model gave: where the two agree the
 * model wrote nothing new, and what the entry held may be what its person
 * typed since.
 */
function afterChange(known: LoggedHere, change: { day: string; previousDay: string; value: number; previous: number }): LoggedHere {
  return {
    ...known,
    day: change.day === change.previousDay ? known.day : change.day,
    value: change.value === change.previous ? known.value : change.value,
  };
}

/** The entries a conversation logged, from its kept actions, each as the conversation last left it. */
export function loggedIn(entries: readonly ChatEntry[]): Map<string, LoggedHere> {
  const logged = new Map<string, LoggedHere>();
  for (const entry of entries) {
    if (entry.kind !== "action") continue;
    if (entry.action === "number_logged") {
      logged.set(entry.entryId, { entryId: entry.entryId, metricId: entry.metricId, day: entry.day, value: entry.value, at: entry.at });
    } else if (entry.action === "number_changed") {
      const earlier = logged.get(entry.entryId);
      if (earlier) logged.set(entry.entryId, afterChange(earlier, entry));
    }
  }
  return logged;
}

// ---------------------------------------------------------------------------
// Units: how the person reads and gives each metric's values.
// ---------------------------------------------------------------------------

/** Whether a kind's values are money, in cents or fen of a currency. */
const isMoney = (kind: MetricKind) => kind === "balance" || isFlow(kind);

/**
 * How a metric's values are read and given: the words its line uses for
 * them, the words after a number ("7.5 hours"), and how many of its stored
 * unit one of them is.
 */
type Shown = { words: string; after: string; per: number };

/** A metric's values as the person reads them (their `units` and `jin`), and as the model is to give them. */
export function shownOf(metric: Pick<Metric, "kind" | "unit" | "currency" | "account">, user: Pick<User, "units" | "jin">): Shown {
  switch (metric.kind) {
    case "sleep":
      return { words: "hours", after: "hours", per: 60 };
    case "workout":
    case "focus":
    case "study":
    case "exercise":
    case "mindful_minutes":
      return { words: "minutes", after: "minutes", per: 1 };
    case "steps":
      return { words: "steps", after: "steps", per: 1 };
    case "weight":
      if (user.jin) return { words: "jin", after: "jin", per: GIVEN.jin.per };
      return user.units === "us" ? { words: "lb", after: "lb", per: GIVEN.lb.per } : { words: "kg", after: "kg", per: 1 };
    case "mood":
      return { words: "a score from 1 to 5", after: "", per: 1 };
    case "active_energy":
      return { words: "kcal", after: "kcal", per: 1 };
    case "distance":
      return user.units === "us" ? { words: "mi", after: "mi", per: GIVEN.mi.per } : { words: "km", after: "km", per: 1 };
    case "resting_heart_rate":
      return { words: "beats a minute", after: "bpm", per: 1 };
    case "heart_rate_variability":
      return { words: "ms", after: "ms", per: 1 };
    case "own":
      return metric.unit === null ? { words: "no unit", after: "", per: 1 } : { words: JSON.stringify(metric.unit), after: metric.unit, per: 1 };
    case "balance":
      return { words: `${metric.account ?? "other"} account in ${metric.currency ?? "USD"}`, after: metric.currency ?? "USD", per: 100 };
    case "spending":
    case "income":
      return { words: "money, each entry in its own currency (CNY or USD)", after: "", per: 100 };
  }
}

/** A stored value as the model reads it, rounded to hundredths. */
function toShown(stored: number, shown: Shown): number {
  return Math.round((stored / shown.per) * 100) / 100;
}

/** A number with what follows it: "7.5 hours", "4". */
const withUnit = (value: number, shown: Shown) => (shown.after === "" ? String(value) : `${value} ${shown.after}`);

/**
 * A value the model gave, in its metric's unit or the one it named, as the
 * entry keeps it: money in whole cents or fen, anything else to a
 * millionth. Refused (400 at `place`) in a unit that is not one of the
 * metric's, or outside its kind's range, which the refusal names in the
 * unit the model gave.
 */
function storedValue(metric: Metric, user: User, value: number, unit: GivenUnit | undefined, place: string): number {
  let shown = shownOf(metric, user);
  if (unit !== undefined) {
    const given = GIVEN[unit];
    if (KINDS[metric.kind].stored !== given.of) {
      throw new Refusal(400, "invalid_request", `unit: ${unit} is not a unit of this metric; give its value in ${shown.words}.`, "unit");
    }
    shown = { words: unit, after: unit, per: given.per };
  }
  const stored = isMoney(metric.kind) ? Math.round(value * 100) : Number((value * shown.per).toFixed(6));
  const rules = KINDS[metric.kind];
  if (stored < rules.min || stored > rules.max || (rules.whole && !Number.isInteger(stored))) {
    const whole = rules.whole && !isMoney(metric.kind) ? "a whole number " : "";
    throw new Refusal(
      400,
      "invalid_request",
      `${place}: A value of this metric is ${whole}from ${toShown(rules.min, shown)} to ${toShown(rules.max, shown)}${shown.after === "" ? "" : ` ${shown.after}`}.`,
      place,
    );
  }
  // The routes' own check too, in the stored unit.
  checkValue(metric.kind, stored, place);
  return stored;
}

// ---------------------------------------------------------------------------
// The prompt's lines about numbers.
// ---------------------------------------------------------------------------

/** What the model knows of the space's numbers: the metrics it may use, and what this conversation logged in the last 24 hours. */
export type NumbersHere = { metrics: readonly Metric[]; logged: readonly LoggedHere[] };

/**
 * What the prompt tells the model of the space's numbers, in one read: the
 * metrics the person sees whole there, open and not hidden from it; and
 * what this conversation logged in the last 24 hours, each as it last left
 * it, that is still there (one taken back with Undo, or deleted on its
 * page, is not).
 */
export function numbersForModel(db: Db, viewer: string, spaceId: string, logged: ReadonlyMap<string, LoggedHere>, now: Date): NumbersHere {
  return db
    .transaction((): NumbersHere => {
      const metrics = seenMetrics(db, { viewer, spaceId }).filter((metric) => metric.archivedAt === null && metric.model !== "hidden");
      const recent = [...logged.values()].filter(
        (entry) => now.getTime() - Date.parse(entry.at) <= CHANGE_MS && seenEntry(db, { viewer, spaceId, entryId: entry.entryId }) !== null,
      );
      return { metrics, logged: recent };
    })
    .deferred();
}

/**
 * One metric as the prompt lists it: `- metric k-3f9x2q7ab4: "Sleep",
 * sleep, hours, a day is its sum, log only`. Its own name, quoted, only
 * when it has one; its target only at "log and read"; never a value.
 */
export function metricLine(metric: Metric, user: Pick<User, "units" | "jin">): string {
  const shown = shownOf(metric, user);
  const parts: string[] = [];
  if (metric.name !== null) parts.push(JSON.stringify(metric.name));
  parts.push(metric.kind, shown.words, `a day is its ${metric.daily === "last" ? "last value" : metric.daily}`);
  parts.push(metric.model === "read" ? "log and read" : "log only");
  if (metric.model === "read" && metric.target !== null && !isMoney(metric.kind)) {
    const better = metric.better === "higher" ? ", the higher the better" : metric.better === "lower" ? ", the lower the better" : "";
    parts.push(`target ${withUnit(toShown(metric.target, shown), shown)} a ${metric.targetPer}${better}`);
  }
  return `- metric ${metric.id}: ${parts.join(", ")}`;
}

/** One entry this conversation logged, as the prompt lists it: `- entry e-…: metric k-…, 2026-12-01, 7.5 hours`. */
export function loggedLine(logged: LoggedHere, metric: Metric, user: Pick<User, "units" | "jin">): string {
  const shown = shownOf(metric, user);
  return `- entry ${logged.entryId}: metric ${logged.metricId}, ${logged.day}, ${withUnit(toShown(logged.value, shown), shown)}`;
}

// ---------------------------------------------------------------------------
// The tools' inputs, as the model is told them and as they are checked.
// ---------------------------------------------------------------------------

/** A day as the model gives it: the person's own date; 30 February is refused. */
const givenDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => daySchema.safeParse(day).success, { message: "No such day." })
  .describe("YYYY-MM-DD, the person's own date.");

const metricId = z.string().min(1).max(40).describe("A metric's ID from your instructions' list, such as k-3f9x2q7ab4.");
const givenUnit = z
  .enum(GIVEN_UNITS)
  .optional()
  .describe("The unit the value is in, when it is not the one its metric's line names: kg, lb or jin (斤) for weight, km or mi for distance, hours or minutes for sleep and other minutes.");

const INPUTS = {
  define_metric: z.strictObject({
    kind: metricKindSchema.describe("What it tracks; own for anything else, with a name and the label of its values."),
    name: metricNameSchema.optional().describe("The person's own name for it, in their words; needed for own and for an account (balance)."),
    unit: metricUnitSchema.optional().describe("For own alone: the label of its values, such as glasses."),
    daily: dailySchema.optional().describe("For own alone: how a day's values add up, sum (the default), mean or last."),
    target: z.number().min(0).optional().describe("A target, in the unit its line will name: hours of sleep, the person's own units of weight and distance. Not for an account, spending or income."),
    per: periodSchema.optional().describe("What the target is for: day (the default), week or month."),
    currency: currencySchema.optional().describe("For an account (balance) alone, and needed: the currency it is kept in."),
    account: accountTypeSchema.optional().describe("For an account (balance) alone: its type, other when left out."),
  }),
  log: z.strictObject({
    metric: metricId,
    value: z.number().describe("In the unit its metric's line names, or in `unit`; money in its currency, such as 35.5."),
    unit: givenUnit,
    day: givenDay.optional().describe("The day it belongs to, the person's own date; their today when left out. Sleep belongs to the day it ends."),
    note: noteSchema.optional().describe("A few words of the person's own, kept as they are."),
    tag: tagSchema.optional().describe("For spending and income, a category: one of the keys your instructions list; for a workout, its name."),
    currency: currencySchema.optional().describe("For spending and income: the currency it was spent or earned in, the person's own when left out."),
    again: z.boolean().optional().describe("True only when the person means a second value, the same as one logged in the last two minutes."),
  }),
  change_entry: z.strictObject({
    entry: z.string().min(1).max(40).describe("The ID of an entry this conversation logged, such as e-4h8k2m9q1x."),
    value: z.number().optional().describe("The new value, as for log."),
    unit: givenUnit,
    day: givenDay.optional().describe("The new day, the person's own date."),
    note: noteSchema.optional().describe("The new note; an empty one takes the note away."),
  }),
  read_numbers: z.strictObject({
    metrics: z.array(metricId).min(1).max(MAX_METRICS).describe("The IDs of the metrics to read, each at log and read."),
    from: givenDay.describe("The first day read, the person's own date."),
    to: givenDay.describe("The last day read; a week or a month is read whole."),
    by: periodSchema.describe("day, week (from Monday) or month."),
  }),
} as const;

type ToolName = keyof typeof INPUTS;
type Input<Name extends ToolName> = z.infer<(typeof INPUTS)[Name]>;

const DESCRIPTIONS: Readonly<Record<ToolName, string>> = {
  define_metric:
    "Adds a metric to this space, only once the person agrees to it: of any kind in their own space; in a group only its owners add one, and only an account (balance), spending or income. Answers with its ID and its line.",
  log:
    'Logs one value to a metric, on the person\'s today unless day is given. The same value to the same metric within two minutes of the last is taken for one said twice, and refused unless again is true. Answers "logged" with the new entry\'s ID and its day; for a metric at log and read, also the values the person logged for that day before, so that you can ask whether this one replaces one or adds to them.',
  change_entry:
    'Changes the value, day or note of an entry this conversation logged, within 24 hours of logging it, as when the person says "no, 6.5". Nothing else is changed here: older entries are changed on their metric\'s page.',
  read_numbers: `Reads metrics at log and read from one day to another, by day, week or month: each period's value, how many of its days have one, whether it and its days met the target, and each metric's current and best streak. Spending and income come by currency and category. At most ${MAX_READ_PERIODS} periods a call, all its metrics together.`,
};

/** A tool's input as JSON Schema, without the `$schema` line the providers do not want. */
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

/** The tools offered where an assistant may do this: all four where it may change, `read_numbers` alone where it may only read. */
export function toolsFor(level: MemberAccess): ToolSpec[] {
  const names: readonly ToolName[] =
    level === "edit" ? ["log", "change_entry", "define_metric", "read_numbers"] : level === "view" ? ["read_numbers"] : [];
  return names.map((name) => ({ name, description: DESCRIPTIONS[name], inputSchema: jsonSchemaOf(INPUTS[name]) }));
}

// ---------------------------------------------------------------------------
// Running a call.
// ---------------------------------------------------------------------------

/** What the model is told when what it named is not there, or not one it may use: no more than that. */
const NOT_HERE = "There is no such metric or entry here, or it is not one you may use.";

/** A tool's answer, or as much of it as the model is given. */
function output(value: unknown): string {
  const text = JSON.stringify(value);
  return text.length <= MAX_TOOL_OUTPUT ? text : `${text.slice(0, MAX_TOOL_OUTPUT)}\n[cut short: read fewer metrics, fewer days, or by week or month]`;
}

/** What a tool did: its answer for the model, and what the person is shown, if anything was done. */
type Done = { answer: unknown; action: NumberAction | null };

/**
 * The person's place in the space, while an assistant may still do this
 * there; else a refusal. A space switched off while the model answered
 * stops every tool.
 */
function allowed(db: Db, userId: string, spaceId: string, need: "view" | "edit"): Membership {
  const membership = membershipOf(db, userId, spaceId);
  const level = assistantLevelOf(db, spaceId);
  if (!membership || level === null) throw notFound();
  if (level === "none") throw new Refusal(403, "forbidden", "The assistant was switched off in this space: do nothing more here.");
  if (need === "edit" && level !== "edit") {
    throw new Refusal(403, "forbidden", "This space's owners let an assistant read only: nothing is logged, changed or added here.");
  }
  return membership;
}

/** A metric the model may use: one the person sees whole, not hidden from it, and open. */
function usable(db: Db, viewer: string, spaceId: string, id: string, place: string): Metric {
  const metric = seenMetric(db, { viewer, spaceId, metricId: id });
  if (!metric || metric.model === "hidden") throw notFound();
  if (metric.archivedAt !== null) {
    throw new Refusal(409, "conflict", `${place}: This metric is archived; the person opens it again on its page first.`, place);
  }
  return metric;
}

/** A metric as an action names it. */
const named = (metric: Metric) => ({ metricId: metric.id, metricName: metric.name, metricKind: metric.kind });

function defineTool(context: ToolContext, input: Input<"define_metric">): Done {
  const { db, user, spaceId } = context;
  const instant = context.now();
  // Nothing of Wealth's reads a target: what a month may cost is a budget, which the person sets on Wealth's page.
  if (input.target !== undefined && isMoney(input.kind)) {
    throw new Refusal(
      400,
      "invalid_request",
      "target: An account, spending and income take no target. What a month may cost is a budget, which the person sets on Wealth's page.",
      "target",
    );
  }
  if (input.per !== undefined && input.target === undefined) {
    throw new Refusal(400, "invalid_request", "per: What a target is for goes with a target.", "per");
  }
  const draft = { kind: input.kind, unit: input.unit ?? null, currency: input.currency ?? null, account: input.account ?? null };
  const shown = shownOf(draft, user);
  const target = input.target === undefined ? undefined : Number((input.target * shown.per).toFixed(6));
  const request = createMetricRequestSchema.safeParse({
    kind: input.kind,
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.unit === undefined ? {} : { unit: input.unit }),
    ...(input.daily === undefined ? {} : { daily: input.daily }),
    ...(target === undefined ? {} : { target }),
    ...(input.per === undefined ? {} : { targetPer: input.per }),
    ...(input.currency === undefined ? {} : { currency: input.currency }),
    ...(input.account === undefined ? {} : { account: input.account }),
  });
  if (!request.success) throw new Refusal(400, "invalid_request", `The metric is not valid: ${z.prettifyError(request.error)}`);
  return db
    .transaction((): Done => {
      const membership = allowed(db, user.id, spaceId, "edit");
      const id = defineMetric(db, { userId: user.id, spaceId, membership, metric: request.data }, instant);
      const metric = seenMetric(db, { viewer: user.id, spaceId, metricId: id });
      if (!metric) throw new Error("A metric the chat added is not seen by its person.");
      // No dialog said who sees a group's new metric, as Wealth's page does: the model is told, to say so.
      const audience =
        membership.kind === "group"
          ? { note: "Every member of the group sees it and may log to it. Its owners change who does on Wealth's page: tell the person so." }
          : {};
      return {
        answer: { added: id, line: metricLine(metric, user), ...audience },
        action: { action: "metric_added", ...named(metric), unit: metric.unit },
      };
    })
    .immediate();
}

/**
 * Another entry of the day as `log`'s answer lists it: its value in its
 * metric's unit, with the currency and the category of money. No note: a
 * metric at "Log and read" has its numbers read, not what was written
 * beside them.
 */
function listed(entry: { value: number; currency: Currency | null; tag: string | null }, shown: Shown) {
  return {
    value: toShown(entry.value, shown),
    ...(entry.currency === null ? {} : { currency: entry.currency }),
    ...(entry.tag === null ? {} : { tag: entry.tag }),
  };
}

function logTool(context: ToolContext, input: Input<"log">): Done {
  const { db, user, spaceId } = context;
  const instant = context.now();
  const { done, logged } = db
    .transaction((): { done: Done; logged: LoggedHere } => {
      const membership = allowed(db, user.id, spaceId, "edit");
      const metric = usable(db, user.id, spaceId, input.metric, "metric");
      requireLogger(membership, metric, user.id);
      const value = storedValue(metric, user, input.value, input.unit, "value");
      let currency: Currency | undefined;
      if (input.currency !== undefined) {
        if (metric.kind === "balance" && input.currency !== metric.currency) {
          throw new Refusal(400, "invalid_request", `currency: This account is kept in ${metric.currency}: give its balance in ${metric.currency}.`, "currency");
        }
        if (!isMoney(metric.kind)) throw new Refusal(400, "invalid_request", "currency: Only money takes a currency.", "currency");
        if (isFlow(metric.kind)) currency = input.currency;
      }
      const day = input.day ?? localTime(timeZoneOf(user), instant).day;
      checkDay(user, day, instant);
      if (input.again !== true) {
        const since = new Date(instant.getTime() - DOUBLE_MS).toISOString();
        const double = recentDouble(db, { spaceId, metricId: metric.id, createdBy: user.id, value, since });
        if (double) {
          // Which entry it was is said only of one this conversation logged, and with the day the conversation gave
          // it, which it knows already: nothing is read here from a metric at "Log only", not a day its person moved
          // the entry to since.
          const known = context.logged.get(double.id);
          const earlier = known ? ` (entry ${known.entryId}, for ${known.day})` : "";
          throw new Refusal(
            409,
            "conflict",
            `again: This very value was logged to this metric less than two minutes ago${earlier}, so this is taken for the same one, said twice, and is not logged again. Only if the person means a second value, log it with again: true.`,
            "again",
          );
        }
      }
      const entry = logEntry(
        db,
        {
          user,
          spaceId,
          membership,
          metric,
          value: {
            day,
            at: null,
            value,
            ...(currency === undefined ? {} : { currency }),
            tag: input.tag ?? null,
            note: input.note ?? null,
            source: CHAT_SOURCE,
            // Made here, once per call: the call's ID is the provider's, and repeats.
            key: newId(),
          },
        },
        instant,
      );
      const at = instant.toISOString();
      // At "Log and read", the person's other entries of the day, so that the model can ask whether this one replaces
      // one or adds to them: their own alone, since in a group's Wealth no one's entry replaces anyone else's.
      const shown = shownOf(metric, user);
      const others =
        metric.model === "read"
          ? {
              others: listEntries(db, { spaceId, metricId: metric.id, from: entry.day, to: entry.day })
                .filter((other) => other.id !== entry.id && other.createdBy === user.id)
                .map((other) => listed(other, shown)),
            }
          : {};
      return {
        done: {
          answer: { logged: true, entry: entry.id, day: entry.day, ...others },
          action: {
            action: "number_logged",
            ...named(metric),
            unit: metric.unit,
            currency: entry.currency,
            entryId: entry.id,
            day: entry.day,
            value: entry.value,
            at,
          },
        },
        logged: { entryId: entry.id, metricId: metric.id, day: entry.day, value: entry.value, at },
      };
    })
    .immediate();
  // Once it is kept: what this conversation may change from now on.
  context.logged.set(logged.entryId, logged);
  return done;
}

function changeTool(context: ToolContext, input: Input<"change_entry">): Done {
  const { db, user, spaceId } = context;
  const instant = context.now();
  if (input.value === undefined && input.day === undefined && input.note === undefined) {
    throw new Refusal(400, "invalid_request", "Give a value, a day or a note to change.");
  }
  if (input.unit !== undefined && input.value === undefined) throw new Refusal(400, "invalid_request", "unit: A unit goes with a value.", "unit");
  const { done, left } = db
    .transaction((): { done: Done; left: LoggedHere } => {
      const membership = allowed(db, user.id, spaceId, "edit");
      const known = context.logged.get(input.entry);
      if (!known) {
        throw new Refusal(404, "not_found", "entry: This conversation logged no entry with that ID; older entries are changed on their metric's page.", "entry");
      }
      const before = seenEntry(db, { viewer: user.id, spaceId, entryId: input.entry });
      if (!before || before.createdBy !== user.id) throw notFound();
      const metric = usable(db, user.id, spaceId, before.metricId, "entry");
      requireLogger(membership, metric, user.id);
      if (instant.getTime() - Date.parse(before.createdAt) > CHANGE_MS) {
        throw new Refusal(409, "conflict", "entry: It was logged more than 24 hours ago: the person changes it on its metric's page.", "entry");
      }
      const patch: EntryPatch = {};
      if (input.value !== undefined) patch.value = storedValue(metric, user, input.value, input.unit, "value");
      if (input.day !== undefined) {
        checkDay(user, input.day, instant);
        patch.day = input.day;
      }
      if (input.note !== undefined) patch.note = input.note;
      updateEntry(db, { spaceId, entryId: before.id, patch }, instant.toISOString());
      const after = findEntry(db, { spaceId, entryId: before.id });
      if (!after) throw new Error("An entry disappeared while the chat changed it.");
      // What the model is told of it from here on: the day and the value it gave, now or before. The action holds
      // the entry as it is, which its person alone is shown.
      const left: LoggedHere = {
        ...known,
        day: input.day === undefined ? known.day : after.day,
        value: input.value === undefined ? known.value : after.value,
      };
      return {
        done: {
          answer: { changed: true, entry: after.id, day: left.day },
          action: {
            action: "number_changed",
            ...named(metric),
            unit: metric.unit,
            currency: after.currency,
            entryId: after.id,
            day: after.day,
            value: after.value,
            note: after.note,
            previousDay: before.day,
            previous: before.value,
            previousNote: before.note,
            at: instant.toISOString(),
          },
        },
        left,
      };
    })
    .immediate();
  // Once it is kept: the entry as this conversation now left it.
  context.logged.set(left.entryId, left);
  return done;
}

/** Money as the model reads it: in its currency, not in cents or fen. */
const inCurrency = (amount: CurrencyAmount) => ({ currency: amount.currency, amount: amount.amount / 100 });

function readTool(context: ToolContext, input: Input<"read_numbers">): Done {
  const { db, user, spaceId } = context;
  const instant = context.now();
  if (input.from > input.to) throw new Refusal(400, "invalid_request", "to: The last day comes before the first.", "to");
  const ids = [...new Set(input.metrics)];
  const range = rangeFor(input.by, input.from, input.to);
  if (range.periods * ids.length > MAX_READ_PERIODS) {
    throw new Refusal(
      400,
      "invalid_request",
      `from: One call reads at most ${MAX_READ_PERIODS} periods, all its metrics together; this one asks for ${ids.length} × ${range.periods}. Read fewer metrics, fewer days, or by week or month.`,
      "from",
    );
  }
  return db
    .transaction((): Done => {
      allowed(db, user.id, spaceId, "view");
      const metrics = ids.map((id) => usable(db, user.id, spaceId, id, "metrics"));
      for (const metric of metrics) {
        if (metric.model !== "read") {
          throw new Refusal(
            403,
            "forbidden",
            `metrics: ${metric.id} is at log only: you may log to it but not read it. Its person lets you read it by choosing "Log and read" on its page.`,
            "metrics",
          );
        }
      }
      const today = localTime(timeZoneOf(user), instant).day;
      // The person's rest days, which are in their own space alone: none for a group's metric.
      const rest = listRestDays(db, { spaceId, userId: user.id });
      const read = metrics.map((metric) => {
        const about = { metric: metric.id, ...(metric.name === null ? {} : { name: metric.name }), kind: metric.kind };
        const streak = readStreak(db, { spaceId, metric, rest: restFor(rest, metric.id), today });
        if (isFlow(metric.kind)) {
          const flows = flowValues(db, metric, { spaceId, from: range.from, to: range.to, by: input.by });
          return {
            ...about,
            unit: "money, by currency",
            periods: flows.periods.map((period) => ({ start: period.start, days: period.days, amounts: period.amounts.map(inCurrency) })),
            summary: {
              days: flows.summary.days,
              amounts: flows.summary.amounts.map(inCurrency),
              categories: flows.summary.categories.map((category) => ({ ...inCurrency(category), category: category.category })),
            },
            streak,
          };
        }
        const shown = shownOf(metric, user);
        const values = dayValues(db, metric, { spaceId, from: range.from, to: range.to, by: input.by });
        return {
          ...about,
          unit: metric.kind === "balance" ? metric.currency : shown.words,
          periods: values.periods.map((period) => ({
            start: period.start,
            value: toShown(period.value, shown),
            ...(input.by === "day" ? {} : { mean: toShown(period.mean, shown) }),
            days: period.days,
            ...(period.met === null ? {} : { met: period.met }),
            ...(period.daysMet === null ? {} : { daysOnTarget: period.daysMet }),
          })),
          summary: {
            average: values.summary.average === null ? null : toShown(values.summary.average, shown),
            days: values.summary.days,
            ...(values.summary.daysMet === null ? {} : { daysOnTarget: values.summary.daysMet }),
          },
          streak,
        };
      });
      return {
        answer: { from: range.from, to: range.to, by: input.by, today, metrics: read },
        action: { action: "numbers_read", metrics: metrics.map(named), from: range.from, to: range.to, by: input.by },
      };
    })
    .deferred();
}

const isToolName = (name: string): name is ToolName => Object.hasOwn(INPUTS, name);

/**
 * Runs one call of the model's, for the person, and tells the conversation
 * what was done. Its answer, or why it was refused, goes back to the model;
 * anything but a refusal is the server's own fault, and is thrown.
 */
export async function runTool(context: ToolContext, call: ToolCall): Promise<ToolOutcome> {
  const fail = (message: string): ToolOutcome => ({ id: call.id, content: message, isError: true });
  if (!isToolName(call.name)) return fail(`There is no tool "${call.name}".`);
  const parsed = INPUTS[call.name].safeParse(call.input);
  if (!parsed.success) return fail(`The input does not fit the tool: ${z.prettifyError(parsed.error)}`);
  let done: Done;
  try {
    switch (call.name) {
      case "define_metric":
        done = defineTool(context, parsed.data as Input<"define_metric">);
        break;
      case "log":
        done = logTool(context, parsed.data as Input<"log">);
        break;
      case "change_entry":
        done = changeTool(context, parsed.data as Input<"change_entry">);
        break;
      case "read_numbers":
        done = readTool(context, parsed.data as Input<"read_numbers">);
        break;
    }
  } catch (error) {
    // The bare "nothing here" says no more than that; a refusal with its own reason says it.
    if (error instanceof Refusal) return fail(error.message === NOTHING_HERE ? NOT_HERE : error.message);
    throw error;
  }
  if (done.action !== null) await context.emit({ type: "action", ...numberActionSchema.parse(done.action) });
  return { id: call.id, content: output(done.answer), isError: false };
}
