/**
 * Where numbers are written: metrics, the people named on a group's money,
 * entries, Spending's budgets, a space's rate, what a move from Money did
 * and a person's rest days (docs/quantified.md, "Data model"), all of a
 * person's own numbers deleted at once ("Your data"), and the reads a
 * write needs. Every statement names its space (`space_id =
 * @spaceId`, or `@spaceId` bound to `space_id` in an INSERT), and the SQL
 * about numbers lives in `src/numbers` alone (seen.test.ts reads the
 * source). Who may read is `SEEN` (./seen.ts); who may write is checked by
 * the routes (./routes.ts, src/wealth/routes.ts) before they call here, in
 * the same transaction.
 */
import {
  wealthNoticeSchema,
  type AccountType,
  type Better,
  type Currency,
  type Daily,
  type Entry,
  type EntryPatch,
  type Loggers,
  type MetricColor,
  type MetricKind,
  type MetricPatch,
  type ModelLevel,
  type Period,
  type RestDay,
  type RestReason,
  type SeenBy,
  type WealthNotice,
} from "@hearth/shared";
import Database from "better-sqlite3";
import type { Db } from "../db/database";
import { shortId } from "../db/ids";
import { ENTRY_COLUMNS } from "./seen";

/** How many metrics a space holds at most, archived ones among them (docs/quantified.md, "Limits"). */
export const MAX_METRICS = 100;

/** How many entries one read gives at most. */
export const MAX_ENTRIES_READ = 1000;

/**
 * Runs an insert with a new short identifier, and again with another in
 * the rare case that one is taken in the space already. The caller holds
 * the transaction, which a failed statement leaves as it was.
 */
function withNewId(prefix: "k-" | "e-" | "r-", insert: (id: string) => void): string {
  for (let attempt = 0; ; attempt += 1) {
    const id = shortId(prefix);
    try {
      insert(id);
      return id;
    } catch (error) {
      const taken = error instanceof Database.SqliteError && error.code === "SQLITE_CONSTRAINT_PRIMARYKEY";
      if (!taken || attempt >= 4) throw error;
    }
  }
}

/** How many metrics the space holds, archived ones too. */
export function countMetrics(db: Db, spaceId: string): number {
  const { n } = db.prepare("SELECT count(*) AS n FROM metrics WHERE space_id = @spaceId").get({ spaceId }) as { n: number };
  return n;
}

/** How many of the space's open metrics have each colour. */
export function colorsInUse(db: Db, spaceId: string): Map<string, number> {
  const rows = db
    .prepare("SELECT color, count(*) AS n FROM metrics WHERE space_id = @spaceId AND archived_at IS NULL GROUP BY color")
    .all({ spaceId }) as { color: string; n: number }[];
  return new Map(rows.map(({ color, n }) => [color, n]));
}

export type NewMetric = {
  spaceId: string;
  createdBy: string;
  kind: MetricKind;
  name: string | null;
  unit: string | null;
  daily: Daily;
  better: Better;
  target: number | null;
  targetPer: Period;
  color: MetricColor;
  model: ModelLevel;
  /** An account's currency and type; null for every other kind. */
  currency: Currency | null;
  account: AccountType | null;
  seenBy: SeenBy;
  loggers: Loggers;
};

/** Adds a metric after the space's others, and gives its new ID. The caller has checked who may, and what. */
export function createMetric(db: Db, metric: NewMetric, now: string): string {
  const insert = db.prepare(
    `INSERT INTO metrics (space_id, id, created_by, kind, name, unit, currency, account, daily, better, target, target_per,
                          color, model, seen_by, loggers, position, created_at, updated_at)
     VALUES (@spaceId, @id, @createdBy, @kind, @name, @unit, @currency, @account, @daily, @better, @target, @targetPer,
             @color, @model, @seenBy, @loggers, (SELECT coalesce(max(position) + 1, 0) FROM metrics WHERE space_id = @spaceId),
             @now, @now)`,
  );
  return withNewId("k-", (id) => insert.run({ ...metric, id, now }));
}

/**
 * Names the people on a group's money metric, in place of whoever was
 * named: who sees it where it is seen by "listed" people, and who logs it
 * where its owners do (`mayLog`). The caller has checked that each is in
 * the group and not an owner.
 */
export function setMetricPeople(
  db: Db,
  change: { spaceId: string; metricId: string; people: readonly { userId: string; mayLog: boolean }[]; chosenBy: string },
  now: string,
): void {
  const { spaceId, metricId } = change;
  db.prepare("DELETE FROM metric_people WHERE space_id = @spaceId AND metric_id = @metricId").run({ spaceId, metricId });
  const insert = db.prepare(
    `INSERT INTO metric_people (space_id, metric_id, user_id, may_log, created_by, created_at)
     VALUES (@spaceId, @metricId, @userId, @mayLog, @chosenBy, @now)`,
  );
  for (const person of change.people) {
    insert.run({ spaceId, metricId, userId: person.userId, mayLog: person.mayLog ? 1 : 0, chosenBy: change.chosenBy, now });
  }
}

/**
 * Changes what the patch names, and nothing else: a metric keeps its kind
 * and how its day adds up (the database refuses a change of either).
 * Archiving keeps the time it was first archived.
 */
export function updateMetric(db: Db, change: { spaceId: string; metricId: string; patch: MetricPatch }, now: string): void {
  const { spaceId, metricId, patch } = change;
  if (Object.keys(patch).length === 0) return;
  db.prepare(
    `UPDATE metrics
        SET name = CASE WHEN @setName = 1 THEN @name ELSE name END,
            target = CASE WHEN @setTarget = 1 THEN @target ELSE target END,
            target_per = coalesce(@targetPer, target_per),
            better = coalesce(@better, better),
            color = coalesce(@color, color),
            model = coalesce(@model, model),
            position = coalesce(@position, position),
            account = coalesce(@account, account),
            seen_by = coalesce(@seenBy, seen_by),
            loggers = coalesce(@loggers, loggers),
            archived_at = CASE WHEN @archived IS NULL THEN archived_at
                               WHEN @archived = 1 THEN coalesce(archived_at, @now)
                               ELSE NULL END,
            updated_at = @now
      WHERE space_id = @spaceId AND id = @metricId`,
  ).run({
    spaceId,
    metricId,
    setName: patch.name === undefined ? 0 : 1,
    name: patch.name ?? null,
    setTarget: patch.target === undefined ? 0 : 1,
    target: patch.target ?? null,
    targetPer: patch.targetPer ?? null,
    better: patch.better ?? null,
    color: patch.color ?? null,
    model: patch.model ?? null,
    position: patch.position ?? null,
    account: patch.account ?? null,
    seenBy: patch.seenBy ?? null,
    loggers: patch.loggers ?? null,
    archived: patch.archived === undefined ? null : patch.archived ? 1 : 0,
    now,
  });
}

/** Deletes a metric with its whole history (its entries go by the database's cascade). False when it was not there. */
export function deleteMetric(db: Db, target: { spaceId: string; metricId: string }): boolean {
  return db.prepare("DELETE FROM metrics WHERE space_id = @spaceId AND id = @metricId").run(target).changes === 1;
}

/**
 * Deletes every metric of a group, with their entries, for `deleteGroup`
 * (src/groups/members.ts) alone: no cascade from `spaces` reaches them, so
 * that a group holding numbers is never deleted by accident. Nothing for a
 * personal space.
 */
export function deleteGroupMetrics(db: Db, spaceId: string): void {
  db.prepare(
    `DELETE FROM metrics
      WHERE space_id = @spaceId AND EXISTS (SELECT 1 FROM spaces WHERE id = @spaceId AND kind = 'group')`,
  ).run({ spaceId });
}

/** One entry of the space, or null. */
export function findEntry(db: Db, target: { spaceId: string; entryId: string }): Entry | null {
  const row = db
    .prepare(`SELECT ${ENTRY_COLUMNS} FROM entries e WHERE e.space_id = @spaceId AND e.id = @entryId`)
    .get(target) as Entry | undefined;
  return row ?? null;
}

/** The entry a source kept under a key for a metric, whoever wrote it, or null. */
export function entryByKey(db: Db, target: { spaceId: string; metricId: string; source: string; key: string }): Entry | null {
  const row = db
    .prepare(
      `SELECT ${ENTRY_COLUMNS}
         FROM entries e
        WHERE e.space_id = @spaceId AND e.metric_id = @metricId AND e.source = @source AND e.source_key = @key`,
    )
    .get(target) as Entry | undefined;
  return row ?? null;
}

/**
 * The newest entry a person wrote to a metric with this very value since
 * `since`, for any day and from any source, or null: what the chat's `log`
 * takes for the double of a message sent twice (src/model/tools.ts). Only
 * the person's own count: in a group, what another member logged neither
 * stops a log nor is told to anyone's model.
 */
export function recentDouble(
  db: Db,
  target: { spaceId: string; metricId: string; createdBy: string; value: number; since: string },
): Entry | null {
  const row = db
    .prepare(
      `SELECT ${ENTRY_COLUMNS}
         FROM entries e
        WHERE e.space_id = @spaceId AND e.metric_id = @metricId AND e.created_by = @createdBy
          AND e.value = @value AND e.created_at >= @since
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 1`,
    )
    .get(target) as Entry | undefined;
  return row ?? null;
}

export type NewEntry = {
  spaceId: string;
  metricId: string;
  createdBy: string;
  day: string;
  at: string | null;
  value: number;
  /** Money's: an account's balance is in its currency, Spending's and Income's in the one it was spent or earned in. */
  currency: Currency | null;
  tag: string | null;
  note: string | null;
  source: string;
  key: string;
};

/** Keeps a new entry and answers with it. The caller has checked who may, the key, the day and the value. */
export function addEntry(db: Db, entry: NewEntry, now: string): Entry {
  const insert = db.prepare(
    `INSERT INTO entries (space_id, id, metric_id, created_by, day, at, value, currency, tag, note, source, source_key,
                          created_at, updated_at)
     VALUES (@spaceId, @id, @metricId, @createdBy, @day, @at, @value, @currency, @tag, @note, @source, @key, @now, @now)`,
  );
  const id = withNewId("e-", (candidate) => insert.run({ ...entry, id: candidate, now }));
  const kept = findEntry(db, { spaceId: entry.spaceId, entryId: id });
  if (!kept) throw new Error("An entry disappeared while it was being kept.");
  return kept;
}

/** Changes what the patch names in one entry, and nothing else. The caller has checked who may, the day, the value and the currency. */
export function updateEntry(db: Db, change: { spaceId: string; entryId: string; patch: EntryPatch }, now: string): void {
  const { spaceId, entryId, patch } = change;
  if (Object.keys(patch).length === 0) return;
  db.prepare(
    `UPDATE entries
        SET day = coalesce(@day, day),
            at = CASE WHEN @setAt = 1 THEN @at ELSE at END,
            value = coalesce(@value, value),
            currency = coalesce(@currency, currency),
            tag = CASE WHEN @setTag = 1 THEN @tag ELSE tag END,
            note = CASE WHEN @setNote = 1 THEN @note ELSE note END,
            updated_at = @now
      WHERE space_id = @spaceId AND id = @entryId`,
  ).run({
    spaceId,
    entryId,
    day: patch.day ?? null,
    setAt: patch.at === undefined ? 0 : 1,
    at: patch.at ?? null,
    value: patch.value ?? null,
    currency: patch.currency ?? null,
    setTag: patch.tag === undefined ? 0 : 1,
    tag: patch.tag ?? null,
    setNote: patch.note === undefined ? 0 : 1,
    // An empty note is none.
    note: patch.note || null,
    now,
  });
}

/** Deletes one entry. False when it was not there. */
export function deleteEntry(db: Db, target: { spaceId: string; entryId: string }): boolean {
  return db.prepare("DELETE FROM entries WHERE space_id = @spaceId AND id = @entryId").run(target).changes === 1;
}

/** How many entries a person wrote in a space, whichever metrics they are of. */
export function countEntriesBy(db: Db, target: { spaceId: string; userId: string }): number {
  const { n } = db
    .prepare("SELECT count(*) AS n FROM entries WHERE space_id = @spaceId AND created_by = @userId")
    .get(target) as { n: number };
  return n;
}

/**
 * Deletes every entry a person wrote in a group, for someone leaving it
 * with their entries (`removeMember`, src/groups/members.ts). Nothing in a
 * personal space, whose entries go with its metrics alone.
 */
export function deleteEntriesBy(db: Db, target: { spaceId: string; userId: string }): number {
  return db
    .prepare(
      `DELETE FROM entries
        WHERE space_id = @spaceId AND created_by = @userId
          AND EXISTS (SELECT 1 FROM spaces WHERE id = @spaceId AND kind = 'group')`,
    )
    .run(target).changes;
}

/**
 * A metric's entries on days from `from` to `to`, the newest first (by day,
 * then as written), at most `MAX_ENTRIES_READ`. The caller has found the
 * metric through `SEEN`.
 */
export function listEntries(db: Db, range: { spaceId: string; metricId: string; from: string; to: string }): Entry[] {
  return db
    .prepare(
      `SELECT ${ENTRY_COLUMNS}
         FROM entries e
        WHERE e.space_id = @spaceId AND e.metric_id = @metricId AND e.day BETWEEN @from AND @to
        ORDER BY e.day DESC, e.created_at DESC, e.id DESC
        LIMIT @limit`,
    )
    .all({ ...range, limit: MAX_ENTRIES_READ }) as Entry[];
}

/**
 * Sets the most to spend each month on a category of a metric of Spending,
 * in place of the budget it had; who first set it stays its writer. The
 * caller holds the transaction, and has checked who may, and that the
 * metric is Spending.
 */
export function setBudget(
  db: Db,
  budget: { spaceId: string; metricId: string; category: string; amount: number; currency: Currency; createdBy: string },
  now: string,
): void {
  const values = { ...budget, now };
  const changed = db
    .prepare(
      `UPDATE budgets SET amount = @amount, currency = @currency, updated_at = @now
        WHERE space_id = @spaceId AND metric_id = @metricId AND category = @category`,
    )
    .run(values).changes;
  if (changed > 0) return;
  db.prepare(
    `INSERT INTO budgets (space_id, metric_id, category, amount, currency, created_by, updated_at)
     VALUES (@spaceId, @metricId, @category, @amount, @currency, @createdBy, @now)`,
  ).run(values);
}

/** Takes a category's budget away. False when it had none. */
export function deleteBudget(db: Db, target: { spaceId: string; metricId: string; category: string }): boolean {
  return db.prepare("DELETE FROM budgets WHERE space_id = @spaceId AND metric_id = @metricId AND category = @category").run(target).changes === 1;
}

/** A space's yuan to a dollar, or null when none is set. */
export function rateOf(db: Db, spaceId: string): number | null {
  const row = db.prepare("SELECT cny_per_usd AS rate FROM spaces WHERE id = @spaceId").get({ spaceId }) as { rate: number | null } | undefined;
  return row?.rate ?? null;
}

/** Sets a space's yuan to a dollar, or takes it away. The caller has checked who may, and that it is in range. */
export function setRate(db: Db, change: { spaceId: string; rate: number | null }): void {
  db.prepare("UPDATE spaces SET cny_per_usd = @rate WHERE id = @spaceId").run(change);
}

/**
 * What each move of Money's data into the space did, for its owners, the
 * oldest first, until one of them closes them (`closeMoneyNotices`); the
 * people listed are those still in the space.
 */
export function moneyNotices(db: Db, spaceId: string): WealthNotice[] {
  const rows = db
    .prepare(
      `SELECT counts, moved_at AS movedAt
         FROM moves
        WHERE space_id = @spaceId AND what = 'money' AND json_extract(counts, '$.closed') IS NOT 1
        ORDER BY moved_at, source_app_id`,
    )
    .all({ spaceId }) as { counts: string; movedAt: string }[];
  if (rows.length === 0) return [];
  const members = new Set(
    (db.prepare("SELECT user_id AS userId FROM space_members WHERE space_id = @spaceId").all({ spaceId }) as { userId: string }[]).map(
      (row) => row.userId,
    ),
  );
  return rows.map(({ counts, movedAt }) => {
    // As migration 15 counted it; whether it was closed is not part of the notice.
    const notice = wealthNoticeSchema.parse({ ...(JSON.parse(counts) as object), movedAt });
    return { ...notice, listed: notice.listed.filter((userId) => members.has(userId)) };
  });
}

/** Closes the notices of what moves of Money's data did, for every owner of the space. */
export function closeMoneyNotices(db: Db, spaceId: string): void {
  db.prepare(
    `UPDATE moves SET counts = json_set(counts, '$.closed', json('true'))
      WHERE space_id = @spaceId AND what = 'money'`,
  ).run({ spaceId });
}

/*
 * Rest days: runs of days a person's streaks skip, in their own space alone
 * (migration 19's trigger refuses any other), for one metric of it or for
 * every metric (`metric_id` null). Each statement names the space and the
 * person both.
 */

/** A rest day's columns as the contract has them. */
const REST_DAY_COLUMNS = `id, from_day AS "from", to_day AS "to", metric_id AS metricId, reason, created_at AS createdAt`;

/** A person's rest days in their own space, the latest first: by their first day, then as written. */
export function listRestDays(db: Db, target: { spaceId: string; userId: string }): RestDay[] {
  return db
    .prepare(
      `SELECT ${REST_DAY_COLUMNS}
         FROM rest_days
        WHERE space_id = @spaceId AND created_by = @userId
        ORDER BY from_day DESC, created_at DESC, id DESC`,
    )
    .all(target) as RestDay[];
}

/** How many runs of rest days a person keeps in their own space. */
export function countRestDays(db: Db, target: { spaceId: string; userId: string }): number {
  const { n } = db
    .prepare("SELECT count(*) AS n FROM rest_days WHERE space_id = @spaceId AND created_by = @userId")
    .get(target) as { n: number };
  return n;
}

export type NewRestDays = {
  /** The person's own space. */
  spaceId: string;
  createdBy: string;
  from: string;
  to: string;
  /** A metric of their own space; null for every metric. */
  metricId: string | null;
  reason: RestReason | null;
};

/** Keeps a run of rest days and answers with it. The caller has checked the days, the metric and how many the person keeps. */
export function addRestDays(db: Db, run: NewRestDays, now: string): RestDay {
  const insert = db.prepare(
    `INSERT INTO rest_days (space_id, id, created_by, metric_id, from_day, to_day, reason, created_at)
     VALUES (@spaceId, @id, @createdBy, @metricId, @from, @to, @reason, @now)`,
  );
  const id = withNewId("r-", (candidate) => insert.run({ ...run, id: candidate, now }));
  const kept = db
    .prepare(`SELECT ${REST_DAY_COLUMNS} FROM rest_days WHERE space_id = @spaceId AND id = @id`)
    .get({ spaceId: run.spaceId, id }) as RestDay | undefined;
  if (!kept) throw new Error("A run of rest days disappeared while it was being kept.");
  return kept;
}

/** Deletes one run of a person's rest days. False when they have none by that ID. */
export function deleteRestDays(db: Db, target: { spaceId: string; userId: string; restDayId: string }): boolean {
  return (
    db.prepare("DELETE FROM rest_days WHERE space_id = @spaceId AND created_by = @userId AND id = @restDayId").run(target).changes === 1
  );
}

/**
 * "Delete all my numbers" (step 12), in a person's own space alone, which
 * `spaceId` must be: every run of their rest days; every metric, archived
 * ones and Wealth's too, whose entries, budgets, people, rest days and
 * (from migration 20) places on leaderboards go by the database's
 * cascade; and Wealth's notices of what Money's move into the space
 * counted, which counted what is now gone. Nothing of a group's, where
 * what they logged stays (decision 9); not the space's rate, nor GitHub
 * Trending's. The caller holds the transaction.
 */
export function deleteAllNumbers(db: Db, target: { spaceId: string; userId: string }): void {
  db.prepare("DELETE FROM rest_days WHERE space_id = @spaceId AND created_by = @userId").run(target);
  db.prepare(
    `DELETE FROM metrics
      WHERE space_id = @spaceId
        AND EXISTS (SELECT 1 FROM spaces WHERE id = @spaceId AND kind = 'personal' AND created_by = @userId)`,
  ).run(target);
  db.prepare(
    `DELETE FROM moves
      WHERE space_id = @spaceId AND what = 'money'
        AND EXISTS (SELECT 1 FROM spaces WHERE id = @spaceId AND kind = 'personal' AND created_by = @userId)`,
  ).run(target);
}
