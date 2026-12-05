/**
 * A group's leaderboard (docs/quantified.md, "Leaderboard" and "Data
 * model", step 14): the places its members put on it, and their totals.
 *
 * A place is one open metric of a person's own personal space on one
 * group's leaderboard, of a kind in `LEADERBOARD_KINDS`, one of each kind
 * per person (`leaderboard_metrics`, migration 20, whose keys and triggers
 * say the same). Its totals are read live from its person's own space and
 * never copied, so taking it back is at once: taking it off, archiving or
 * deleting the metric, leaving the group and deleting the group are the
 * database's own keys and triggers, with no code here.
 *
 * This is the one file that reads the rows of `SEEN`'s second part
 * (./seen.ts, `detail = 'leaderboard'`): another member's place gives its
 * totals here and nothing else, anywhere. No answer of this file names
 * anyone else's metric, entry, day or source.
 *
 * Who sees a place is who was in the group when its person last said so
 * (`confirmed_at`): someone who joins later is held back from it until
 * that person says "Show {names}" (`confirmPlaces`). Changing "Count today
 * as I log it" keeps who sees it. Being hidden from every leaderboard
 * (`users.leaderboards_hidden`) keeps the choices.
 *
 * Every statement names its space: the group (`space_id = @spaceId`), or
 * the person's own space, which their places are read from
 * (`source_space_id = @spaceId`). The routes are ./leaderboard-routes.ts.
 */
import {
  LEADERBOARD_KINDS,
  timeZoneOf,
  type Leaderboard,
  type LeaderboardCard,
  type LeaderboardKind,
  type LeaderboardLine,
  type LeaderboardPeriod,
  type LeaderboardPerson,
  type LeaderboardPlace,
  type LeaderboardShown,
  type MyLeaderboards,
  type User,
} from "@hearth/shared";
import { addDays, localTime, monthEnd, monthStart, weekStart } from "../days";
import type { Db } from "../db/database";
import { SEEN } from "./seen";

/** A period's first day and its last, by the viewer's own today: weeks from Monday, months from the 1st. */
export function periodDays(period: LeaderboardPeriod, today: string): { from: string; to: string } {
  if (period === "this_month") return { from: monthStart(today), to: monthEnd(today) };
  const monday = weekStart(today);
  const from = period === "this_week" ? monday : addDays(monday, -7);
  return { from, to: addDays(from, 6) };
}

type Member = LeaderboardPerson & { timeZone: string | null };

/** Everyone in a group now, in the order they joined, with the zone each one's days follow. */
function membersOf(db: Db, spaceId: string): Member[] {
  return db
    .prepare(
      `SELECT u.id, u.name, u.time_zone AS timeZone
         FROM space_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.space_id = @spaceId
        ORDER BY m.created_at, u.id`,
    )
    .all({ spaceId }) as Member[];
}

/** The group's other members now, in the order they joined: who a place put on is shown to. */
export function otherMembers(db: Db, target: { spaceId: string; userId: string }): LeaderboardPerson[] {
  return membersOf(db, target.spaceId)
    .filter((member) => member.id !== target.userId)
    .map(({ id, name }) => ({ id, name }));
}

/**
 * A leaderboard's totals over one period, the plan's statement: `@from`
 * and `@to` are the period's days by the viewer's today, `@todays` each
 * member's own today (SQLite knows no zones), `@kinds` the kinds that go
 * on a leaderboard, in the order of its cards.
 *
 * - `places`: the places on this leaderboard that the viewer sees, their
 *   own or through SEEN's second part, and, for a kind they did not put on,
 *   their first open metric of it in their own space (`'yours'`).
 * - `cards`: a card is a kind someone put on, so a `'yours'` line stands
 *   only beside a place; its `cut` is the first day not yet over for
 *   everyone on it, as the viewer sees it.
 * - `kept`, `totals`: each person's entries of the period on the days that
 *   count, the days before the cut, or with their tick their own days up to
 *   their today; on a day the phone sent a value, its entries alone.
 * - A rank among the lines everyone sees that counted something.
 */
const TOTALS = `WITH seen AS (${SEEN}),
places AS (
  SELECT l.created_by, l.kind, l.source_space_id, l.metric_id, l.today,
         CASE WHEN l.created_by = @viewer AND u.leaderboards_hidden = 1 THEN 'hidden' ELSE 'all' END AS shown
    FROM leaderboard_metrics l JOIN users u ON u.id = l.created_by
   WHERE l.space_id = @spaceId AND l.kind IN (SELECT value FROM json_each(@kinds))
     AND (l.created_by = @viewer OR EXISTS (SELECT 1 FROM seen s WHERE s.detail = 'leaderboard'
          AND s.via = l.space_id AND s.space_id = l.source_space_id AND s.metric_id = l.metric_id))
  UNION ALL
  SELECT x.created_by, x.kind, x.space_id, x.id, 0, 'yours'
    FROM seen s JOIN metrics x ON x.space_id = s.space_id AND x.id = s.metric_id
    JOIN spaces p ON p.id = x.space_id AND p.kind = 'personal' AND p.created_by = @viewer
   WHERE s.detail = 'all' AND x.kind IN (SELECT value FROM json_each(@kinds))
     AND x.id = (SELECT y.id FROM metrics y WHERE y.space_id = x.space_id AND y.kind = x.kind
                    AND y.daily = 'sum' AND y.archived_at IS NULL ORDER BY y.position, y.created_at, y.id LIMIT 1)
     AND NOT EXISTS (SELECT 1 FROM leaderboard_metrics l
                      WHERE l.space_id = @spaceId AND l.created_by = @viewer AND l.kind = x.kind)
),
cards AS (
  SELECT c.*, min(c.person_today) OVER (PARTITION BY c.kind) AS cut
    FROM (SELECT p.*, t.value AS person_today FROM places p JOIN json_each(@todays) t ON t.key = p.created_by
           WHERE p.shown <> 'yours' OR EXISTS (SELECT 1 FROM places o WHERE o.kind = p.kind AND o.shown <> 'yours')) c
),
kept AS (
  SELECT c.source_space_id, c.metric_id, e.value, e.source,
         max(e.source = 'apple_health') OVER (PARTITION BY c.source_space_id, c.metric_id, e.day) AS from_phone
    FROM cards c
    JOIN entries e ON e.space_id = c.source_space_id AND e.metric_id = c.metric_id AND e.day BETWEEN @from AND @to
     AND (e.day < c.cut OR (c.today = 1 AND e.day <= c.person_today))
),
totals AS (
  SELECT source_space_id, metric_id, round(sum(value), 3) AS total FROM kept
   WHERE from_phone = 0 OR source = 'apple_health' GROUP BY source_space_id, metric_id
)
SELECT c.kind, c.created_by AS user_id, u.name, c.shown, c.today,
       CASE WHEN c.created_by = @viewer THEN c.metric_id END AS metric_id, coalesce(t.total, 0) AS total,
       CAST(max(0, julianday(min(@to, date(CASE c.today WHEN 1 THEN c.person_today ELSE c.cut END, '-1 day')))
                   - julianday(@from) + 1) AS INTEGER) AS days,
       c.today = 1 AND c.person_today BETWEEN @from AND @to AS with_today,
       CASE WHEN c.shown = 'all' AND t.total > 0
            THEN rank() OVER (PARTITION BY c.kind, c.shown = 'all' AND t.total > 0 ORDER BY t.total DESC) END AS rank
  FROM cards c JOIN users u ON u.id = c.created_by
  LEFT JOIN totals t ON t.source_space_id = c.source_space_id AND t.metric_id = c.metric_id
 ORDER BY (SELECT k.key FROM json_each(@kinds) k WHERE k.value = c.kind), total DESC, u.name, c.created_by`;

type TotalRow = {
  kind: LeaderboardKind;
  user_id: string;
  name: string;
  shown: LeaderboardShown;
  metric_id: string | null;
  total: number;
  days: number;
  with_today: 0 | 1;
  rank: number | null;
};

/** Whose places: the person, their own space, which the places are read from, and one group's leaderboard or every group's. */
type Mine = { viewer: string; spaceId: string; groupId?: string };

type PlaceRow = { groupId: string; groupName: string; kind: LeaderboardKind; metricId: string; name: string | null; today: 0 | 1 };

/** The person's own places, by group, the oldest group first, in the kinds' order, each with its metric's own name. */
function placeRows(db: Db, mine: Mine, kinds: readonly string[]): PlaceRow[] {
  return db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT l.space_id AS groupId, g.name AS groupName, l.kind, l.metric_id AS metricId, x.name, l.today
         FROM leaderboard_metrics l
         JOIN spaces g ON g.id = l.space_id
         JOIN metrics x ON x.space_id = l.source_space_id AND x.id = l.metric_id
        WHERE l.source_space_id = @spaceId AND l.created_by = @viewer
          AND (@groupId IS NULL OR l.space_id = @groupId)
          AND l.kind IN (SELECT value FROM json_each(@kinds))
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = x.space_id AND s.metric_id = x.id AND s.detail = 'all')
        ORDER BY g.created_at, g.id, (SELECT k.key FROM json_each(@kinds) k WHERE k.value = l.kind)`,
    )
    .all({ viewer: mine.viewer, spaceId: mine.spaceId, groupId: mine.groupId ?? null, kinds: JSON.stringify(kinds) }) as PlaceRow[];
}

type HeldBackRow = { groupId: string; kind: LeaderboardKind; id: string; name: string };

/**
 * Who is held back from each of the person's places: the group's other
 * members who joined after the place was last confirmed, in the order they
 * joined. What SEEN's second part does not give them.
 */
function heldBackRows(db: Db, mine: Mine, kinds: readonly string[]): HeldBackRow[] {
  return db
    .prepare(
      `SELECT l.space_id AS groupId, l.kind, u.id, u.name
         FROM leaderboard_metrics l
         JOIN space_members m ON m.space_id = l.space_id AND m.user_id <> l.created_by AND m.created_at > l.confirmed_at
         JOIN users u ON u.id = m.user_id
        WHERE l.source_space_id = @spaceId AND l.created_by = @viewer
          AND (@groupId IS NULL OR l.space_id = @groupId)
          AND l.kind IN (SELECT value FROM json_each(@kinds))
        ORDER BY m.created_at, u.id`,
    )
    .all({ viewer: mine.viewer, spaceId: mine.spaceId, groupId: mine.groupId ?? null, kinds: JSON.stringify(kinds) }) as HeldBackRow[];
}

type GroupPlaces = MyLeaderboards["groups"][number];

/** The person's places by group, each with who is held back from it, and each group with everyone held back in it. */
function placesByGroup(db: Db, mine: Mine, kinds: readonly string[]): GroupPlaces[] {
  const held = heldBackRows(db, mine, kinds);
  const groups: GroupPlaces[] = [];
  for (const row of placeRows(db, mine, kinds)) {
    let group = groups.find((candidate) => candidate.spaceId === row.groupId);
    if (!group) {
      group = { spaceId: row.groupId, name: row.groupName, places: [], heldBack: [] };
      groups.push(group);
    }
    const heldBack = held.filter((person) => person.groupId === row.groupId && person.kind === row.kind).map(({ id, name }) => ({ id, name }));
    group.places.push({ kind: row.kind, metricId: row.metricId, name: row.name, today: row.today === 1, heldBack });
  }
  for (const group of groups) {
    // In the order they joined, each once.
    for (const { id, name } of held.filter((person) => person.groupId === group.spaceId)) {
      if (!group.heldBack.some((person) => person.id === id)) group.heldBack.push({ id, name });
    }
  }
  return groups;
}

/** The person's places on one group's leaderboard, and everyone held back from at least one of them. */
export function myPlacesIn(
  db: Db,
  mine: Required<Mine>,
  kinds: readonly string[] = LEADERBOARD_KINDS,
): { places: LeaderboardPlace[]; heldBack: LeaderboardPerson[] } {
  const [group] = placesByGroup(db, mine, kinds);
  return { places: group?.places ?? [], heldBack: group?.heldBack ?? [] };
}

/** The person's places on every group's leaderboard, for Me: the groups they put something on, the oldest first. */
export function myLeaderboards(db: Db, mine: { viewer: string; spaceId: string }, kinds: readonly string[] = LEADERBOARD_KINDS): MyLeaderboards {
  return { groups: placesByGroup(db, mine, kinds) };
}

/**
 * A group's leaderboard over one period, as one of its members sees it at
 * `now`. `ownSpace` is the viewer's own space, which their places are read
 * from. `kinds` are the kinds that go on one, in the cards' order: a place
 * of any other kind is left off. The caller has checked that the viewer is
 * in the group.
 */
export function readLeaderboard(
  db: Db,
  looking: { viewer: Pick<User, "id" | "timeZone">; spaceId: string; ownSpace: string; period: LeaderboardPeriod },
  now: Date,
  kinds: readonly string[] = LEADERBOARD_KINDS,
): Leaderboard {
  const { viewer, spaceId, period } = looking;
  const { from, to } = periodDays(period, localTime(timeZoneOf(viewer), now).day);
  const members = membersOf(db, spaceId);
  // Each person is counted on their own dates.
  const todays = Object.fromEntries(members.map((member) => [member.id, localTime(timeZoneOf(member), now).day]));
  const rows = db
    .prepare(TOTALS)
    .all({ viewer: viewer.id, spaceId, kinds: JSON.stringify(kinds), todays: JSON.stringify(todays), from, to }) as TotalRow[];

  const cards: LeaderboardCard[] = [];
  for (const row of rows) {
    const line: LeaderboardLine = {
      userId: row.user_id,
      name: row.name,
      total: row.total,
      days: row.days,
      withToday: row.with_today === 1,
      rank: row.rank,
      shown: row.shown,
      ...(row.metric_id === null ? {} : { metricId: row.metric_id }),
    };
    const card = cards.at(-1);
    if (card?.kind === row.kind) card.lines.push(line);
    else cards.push({ kind: row.kind, lines: [line] });
  }
  return {
    period,
    from,
    to,
    cards,
    ...myPlacesIn(db, { viewer: viewer.id, spaceId: looking.ownSpace, groupId: spaceId }, kinds),
    members: members.filter((member) => member.id !== viewer.id).map(({ id, name }) => ({ id, name })),
  };
}

/** A person's place on one group's leaderboard: the group, the person, and which metric of their own space. */
export type PlaceTarget = { spaceId: string; userId: string; metricId: string };

/** Which of the person's metrics is on a group's leaderboard for a kind, or null: one of each kind. */
export function placeOfKind(db: Db, target: { spaceId: string; userId: string; kind: string }): string | null {
  const row = db
    .prepare("SELECT metric_id AS metricId FROM leaderboard_metrics WHERE space_id = @spaceId AND created_by = @userId AND kind = @kind")
    .get(target) as { metricId: string } | undefined;
  return row?.metricId ?? null;
}

/**
 * Changes "Count today as I log it" on a place already there, and nothing
 * else: who sees it stays as it is. False when the metric is not on that
 * leaderboard.
 */
export function setPlaceToday(db: Db, target: PlaceTarget & { today: boolean }): boolean {
  return (
    db
      .prepare("UPDATE leaderboard_metrics SET today = @today WHERE space_id = @spaceId AND created_by = @userId AND metric_id = @metricId")
      .run({ ...target, today: target.today ? 1 : 0 }).changes === 1
  );
}

/**
 * Puts a metric on a group's leaderboard, shown to everyone now in the
 * group: confirmed now, or when the last of them joined where the clock
 * says that is later, so that it is those the dialog named whatever the
 * clock says. The caller has checked the metric, its kind and who was
 * named; the database refuses anything but an open metric of the person's
 * own space, of a kind that goes on one, in a group.
 */
export function addPlace(db: Db, place: PlaceTarget & { kind: string; sourceSpaceId: string; today: boolean }, now: string): void {
  db.prepare(
    `INSERT INTO leaderboard_metrics (space_id, created_by, kind, source_space_id, metric_id, today, confirmed_at, created_at)
     VALUES (@spaceId, @userId, @kind, @sourceSpaceId, @metricId, @today,
             max(@now, (SELECT max(m.created_at) FROM space_members m WHERE m.space_id = @spaceId)), @now)`,
  ).run({ ...place, today: place.today ? 1 : 0, now });
}

/** Takes a person's metric off a group's leaderboard. False when it was not on it. */
export function removePlace(db: Db, target: PlaceTarget): boolean {
  return (
    db.prepare("DELETE FROM leaderboard_metrics WHERE space_id = @spaceId AND created_by = @userId AND metric_id = @metricId").run(target)
      .changes === 1
  );
}

/**
 * "Show {names}": every place of the person's on a group's leaderboard is
 * shown to everyone now in the group, as `addPlace` shows a new one. The
 * caller has checked who was named.
 */
export function confirmPlaces(db: Db, target: { spaceId: string; userId: string }, now: string): void {
  db.prepare(
    `UPDATE leaderboard_metrics
        SET confirmed_at = max(@now, (SELECT max(m.created_at) FROM space_members m WHERE m.space_id = @spaceId))
      WHERE space_id = @spaceId AND created_by = @userId`,
  ).run({ ...target, now });
}
