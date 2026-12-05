/**
 * `SEEN`: which metrics one person (`@viewer`) may see, and how much of
 * each (docs/quantified.md, "Data model"). Every read of numbers for a
 * person goes through it, and nothing else says who sees a number: add no
 * second rule.
 *
 * It is the one SQL fragment that reads across spaces, so it alone is not
 * scoped by a space: it starts from the viewer's own memberships. Each row
 * is a metric (`space_id`, `metric_id`), how much of it the viewer sees
 * (`detail`) and, for its second part, through which group (`via`).
 *
 * Its first part gives every metric of a space the viewer is in that its
 * audience lets them see, entries and day values included
 * (`detail = 'all'`): a metric seen by every member (`seen_by =
 * 'members'`, always so in a personal space), and in a group, to its
 * owners every metric, to anyone else one that lists them (`'listed'`,
 * `metric_people`); one seen by `'owners'` alone to nobody else.
 *
 * Its second part (step 14) gives another member's place on the
 * leaderboard of a group the viewer is in (`detail = 'leaderboard'`, `via`
 * the group): the metric is of that person's own personal space, the
 * viewer joined the group by the time its person last said who sees it
 * (`confirmed_at`), and that person is not hidden from every leaderboard.
 * Such a row gives the place's totals on that leaderboard and nothing
 * else: never an entry, a day's value or the metric's own name. Only
 * `leaderboard.ts` reads it. So every reader here, and every reader
 * anywhere but `leaderboard.ts`, takes the rows with `detail = 'all'`, and
 * a test that reads the source holds it (seen.test.ts).
 */
import type { Budget, Entry, Metric, MetricPerson } from "@hearth/shared";
import type { Db } from "../db/database";

/** The fragment, bound with `@viewer`: put it in a statement as `WITH seen AS (${SEEN})`. */
export const SEEN = `SELECT x.space_id, x.id AS metric_id, 'all' AS detail, NULL AS via
  FROM metrics x
  JOIN space_members m ON m.space_id = x.space_id AND m.user_id = @viewer
 WHERE x.seen_by = 'members' OR m.role = 'owner'
    OR (x.seen_by = 'listed' AND EXISTS (SELECT 1 FROM metric_people p
          WHERE p.space_id = x.space_id AND p.metric_id = x.id AND p.user_id = @viewer))
UNION ALL
SELECT l.source_space_id, l.metric_id, 'leaderboard', l.space_id
  FROM leaderboard_metrics l
  JOIN space_members m ON m.space_id = l.space_id AND m.user_id = @viewer AND m.created_at <= l.confirmed_at
  JOIN spaces p ON p.id = l.source_space_id AND p.kind = 'personal' AND p.created_by = l.created_by
  JOIN users u ON u.id = l.created_by AND u.leaderboards_hidden = 0
 WHERE l.created_by <> @viewer`;

/** A metric's columns as the contract has them, from `metrics x`, but its people (`metricPeople`). */
export const METRIC_COLUMNS = `x.id, x.kind, x.name, x.unit, x.daily, x.better, x.target, x.target_per AS targetPer,
       x.color, x.model, x.position, x.archived_at AS archivedAt, x.created_at AS createdAt, x.updated_at AS updatedAt,
       x.currency, x.account, x.seen_by AS seenBy, x.loggers`;

/** An entry's columns as the contract has them, from `entries e`. */
export const ENTRY_COLUMNS = `e.id, e.metric_id AS metricId, e.day, e.at, e.value, e.currency, e.tag, e.note, e.source,
       e.created_by AS createdBy, e.created_at AS createdAt, e.updated_at AS updatedAt`;

/** Who looks, where. */
export type Looking = { viewer: string; spaceId: string };

type MetricRow = Omit<Metric, "people">;

/** The people named on the metrics of a space that the person sees whole, by metric. */
function metricPeople(db: Db, looking: Looking): Map<string, MetricPerson[]> {
  const rows = db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT p.metric_id AS metricId, p.user_id AS userId, p.may_log AS mayLog
         FROM metric_people p
        WHERE p.space_id = @spaceId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = p.space_id AND s.metric_id = p.metric_id AND s.detail = 'all')
        ORDER BY p.metric_id, p.created_at, p.user_id`,
    )
    .all(looking) as { metricId: string; userId: string; mayLog: 0 | 1 }[];
  const people = new Map<string, MetricPerson[]>();
  for (const { metricId, userId, mayLog } of rows) {
    const list = people.get(metricId) ?? [];
    list.push({ userId, mayLog: mayLog === 1 });
    people.set(metricId, list);
  }
  return people;
}

/** Metrics as the contract has them, each with the people named on it. */
function withPeople(db: Db, looking: Looking, rows: readonly MetricRow[]): Metric[] {
  if (rows.length === 0) return [];
  const people = metricPeople(db, looking);
  return rows.map((row) => ({ ...row, people: people.get(row.id) ?? [] }));
}

/** The metrics of a space that the person sees whole, archived ones too, in their order. */
export function seenMetrics(db: Db, looking: Looking): Metric[] {
  const rows = db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT ${METRIC_COLUMNS}
         FROM metrics x
        WHERE x.space_id = @spaceId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = x.space_id AND s.metric_id = x.id AND s.detail = 'all')
        ORDER BY x.position, x.created_at, x.id`,
    )
    .all(looking) as MetricRow[];
  return withPeople(db, looking, rows);
}

/** One metric of a space, when the person sees it whole; else null, as for one that is not there. */
export function seenMetric(db: Db, looking: Looking & { metricId: string }): Metric | null {
  const row = db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT ${METRIC_COLUMNS}
         FROM metrics x
        WHERE x.space_id = @spaceId AND x.id = @metricId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = x.space_id AND s.metric_id = x.id AND s.detail = 'all')`,
    )
    .get(looking) as MetricRow | undefined;
  return row ? (withPeople(db, looking, [row])[0] ?? null) : null;
}

/** One entry of a space and its metric's kind, when the person sees that metric whole; else null. */
export function seenEntry(db: Db, looking: Looking & { entryId: string }): (Entry & { kind: Metric["kind"] }) | null {
  const row = db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT ${ENTRY_COLUMNS}, x.kind
         FROM entries e
         JOIN metrics x ON x.space_id = e.space_id AND x.id = e.metric_id
        WHERE e.space_id = @spaceId AND e.id = @entryId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = e.space_id AND s.metric_id = e.metric_id AND s.detail = 'all')`,
    )
    .get(looking) as (Entry & { kind: Metric["kind"] }) | undefined;
  return row ?? null;
}

/** A budget of a metric of the space's Spending, with its metric. */
export type SeenBudget = Budget & { metricId: string };

/** The budgets of the space's metrics the person sees whole, by metric and category. */
export function seenBudgets(db: Db, looking: Looking): SeenBudget[] {
  return db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT b.metric_id AS metricId, b.category, b.amount, b.currency
         FROM budgets b
        WHERE b.space_id = @spaceId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = b.space_id AND s.metric_id = b.metric_id AND s.detail = 'all')
        ORDER BY b.metric_id, b.category`,
    )
    .all(looking) as SeenBudget[];
}
