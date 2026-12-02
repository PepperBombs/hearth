/**
 * Where numbers are written: metrics and their entries (docs/quantified.md,
 * "Data model"), and the reads a write needs. Every statement names its
 * space (`space_id = @spaceId`, or `@spaceId` bound to `space_id` in an
 * INSERT), and the SQL about numbers lives in `src/numbers` alone
 * (seen.test.ts reads the source). Who may read is `SEEN` (./seen.ts);
 * who may write is checked by the routes (./routes.ts) before they call
 * here, in the same transaction.
 */
import type { Better, Daily, Entry, EntryPatch, MetricColor, MetricKind, MetricPatch, ModelLevel, Period } from "@hearth/shared";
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
function withNewId(prefix: "k-" | "e-", insert: (id: string) => void): string {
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
};

/** Adds a metric after the space's others, and gives its new ID. The caller has checked who may, and what. */
export function createMetric(db: Db, metric: NewMetric, now: string): string {
  const insert = db.prepare(
    `INSERT INTO metrics (space_id, id, created_by, kind, name, unit, daily, better, target, target_per, color, model,
                          position, created_at, updated_at)
     VALUES (@spaceId, @id, @createdBy, @kind, @name, @unit, @daily, @better, @target, @targetPer, @color, @model,
             (SELECT coalesce(max(position) + 1, 0) FROM metrics WHERE space_id = @spaceId), @now, @now)`,
  );
  return withNewId("k-", (id) => insert.run({ ...metric, id, now }));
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

export type NewEntry = {
  spaceId: string;
  metricId: string;
  createdBy: string;
  day: string;
  at: string | null;
  value: number;
  tag: string | null;
  note: string | null;
  source: string;
  key: string;
};

/** Keeps a new entry and answers with it. The caller has checked who may, the key, the day and the value. */
export function addEntry(db: Db, entry: NewEntry, now: string): Entry {
  const insert = db.prepare(
    `INSERT INTO entries (space_id, id, metric_id, created_by, day, at, value, tag, note, source, source_key,
                          created_at, updated_at)
     VALUES (@spaceId, @id, @metricId, @createdBy, @day, @at, @value, @tag, @note, @source, @key, @now, @now)`,
  );
  const id = withNewId("e-", (candidate) => insert.run({ ...entry, id: candidate, now }));
  const kept = findEntry(db, { spaceId: entry.spaceId, entryId: id });
  if (!kept) throw new Error("An entry disappeared while it was being kept.");
  return kept;
}

/** Changes what the patch names in one entry, and nothing else. The caller has checked who may, the day and the value. */
export function updateEntry(db: Db, change: { spaceId: string; entryId: string; patch: EntryPatch }, now: string): void {
  const { spaceId, entryId, patch } = change;
  if (Object.keys(patch).length === 0) return;
  db.prepare(
    `UPDATE entries
        SET day = coalesce(@day, day),
            at = CASE WHEN @setAt = 1 THEN @at ELSE at END,
            value = coalesce(@value, value),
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
