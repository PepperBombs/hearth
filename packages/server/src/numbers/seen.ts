/**
 * `SEEN`: which metrics one person (`@viewer`) may see, and how much of
 * each (docs/quantified.md, "Data model"). Every read of numbers for a
 * person goes through it, and nothing else says who sees a number: add no
 * second rule.
 *
 * It is the one SQL fragment that reads across spaces, so it alone is not
 * scoped by a space: it starts from the viewer's own memberships. Each row
 * is a metric (`space_id`, `metric_id`), how much of it the viewer sees
 * (`detail`) and, for a later part, through which group (`via`).
 *
 * Its first part, here since step 5, gives every metric of a space the
 * viewer is in, entries and day values included: `detail = 'all'`. Step 6
 * narrows it for a group's money by who sees it (`seen_by`); step 14 adds a
 * second part, a place on a leaderboard, whose rows give totals alone
 * (`detail = 'leaderboard'`). So every reader here, and every reader
 * anywhere but `leaderboard.ts`, takes the rows with `detail = 'all'`, and
 * a test that reads the source holds it (seen.test.ts).
 */
import type { Entry, Metric } from "@hearth/shared";
import type { Db } from "../db/database";

/** The fragment, bound with `@viewer`: put it in a statement as `WITH seen AS (${SEEN})`. */
export const SEEN = `SELECT x.space_id, x.id AS metric_id, 'all' AS detail, NULL AS via
  FROM metrics x
  JOIN space_members m ON m.space_id = x.space_id AND m.user_id = @viewer`;

/** A metric's columns as the contract has them, from `metrics x`. */
export const METRIC_COLUMNS = `x.id, x.kind, x.name, x.unit, x.daily, x.better, x.target, x.target_per AS targetPer,
       x.color, x.model, x.position, x.archived_at AS archivedAt, x.created_at AS createdAt, x.updated_at AS updatedAt`;

/** An entry's columns as the contract has them, from `entries e`. */
export const ENTRY_COLUMNS = `e.id, e.metric_id AS metricId, e.day, e.at, e.value, e.tag, e.note, e.source,
       e.created_by AS createdBy, e.created_at AS createdAt, e.updated_at AS updatedAt`;

/** Who looks, where. */
export type Looking = { viewer: string; spaceId: string };

/** The metrics of a space that the person sees whole, archived ones too, in their order. */
export function seenMetrics(db: Db, looking: Looking): Metric[] {
  return db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT ${METRIC_COLUMNS}
         FROM metrics x
        WHERE x.space_id = @spaceId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = x.space_id AND s.metric_id = x.id AND s.detail = 'all')
        ORDER BY x.position, x.created_at, x.id`,
    )
    .all(looking) as Metric[];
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
    .get(looking) as Metric | undefined;
  return row ?? null;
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
