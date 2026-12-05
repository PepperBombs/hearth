/**
 * The routes of a group's leaderboard (docs/quantified.md, "Leaderboard"
 * and "Routes", step 14). The shapes are in `@hearth/shared`; the SQL, and
 * what a place is, in ./leaderboard.ts.
 *
 * - A leaderboard is a group's, for its members: a personal space, and a
 *   group the person is not in, are 404, whoever asks, the server's owner
 *   too.
 * - A place is its person's alone to put on, change and take off: an
 *   owner of the group has no more say over it than a member. The metric is
 *   one of the person's own space; anyone else's is 404, as one that is
 *   not there.
 * - Who sees a place is named when it is put on, by the group's other
 *   members as the dialog named them: when the group's are not those, 409
 *   at `members`, and nothing is shown to anyone. Someone who joins later
 *   is held back until the person says "Show {names}", which is refused
 *   the same way when someone it did not name is held back.
 * - Changing "Count today as I log it" on a place already there changes
 *   that alone. It is an UPDATE, then an INSERT where it changed nothing,
 *   as budgets are set (./store.ts), since the test that reads the source
 *   finds an INSERT's space in its `VALUES (...)` at the statement's end.
 * - "Hide me from every leaderboard" is `PATCH /api/me`
 *   (`leaderboardsHidden`); archiving or deleting a metric, deleting all
 *   of one's numbers, leaving a group and deleting it take the places they
 *   touch by the database's own keys and triggers.
 *
 * Each check and the change it allows are one immediate transaction, and
 * each read one deferred transaction.
 */
import {
  isLeaderboardKind,
  leaderboardConfirmRequestSchema,
  leaderboardPlaceRequestSchema,
  leaderboardQuerySchema,
  type Leaderboard,
  type MyLeaderboards,
} from "@hearth/shared";
import type { Hono } from "hono";
import type { Db } from "../db/database";
import { membershipOf, personalSpaceOf } from "../db/people";
import { readBody, readQuery } from "../http/body";
import type { Env, RequireMember } from "../http/env";
import { notFound, Refusal } from "../http/errors";
import { addPlace, confirmPlaces, myLeaderboards, myPlacesIn, otherMembers, placeOfKind, readLeaderboard, removePlace, setPlaceToday } from "./leaderboard";
import { seenMetric } from "./seen";

export type LeaderboardRoutesOptions = {
  db: Db;
  requireMember: RequireMember;
  /** The time now, which each person's today is worked out from, and when a place is confirmed. */
  now: () => Date;
};

/** Adds the routes to the application. Call it before the catch-all for unknown `/api` paths. */
export function registerLeaderboardRoutes(app: Hono<Env>, options: LeaderboardRoutesOptions): void {
  const { db, requireMember, now } = options;

  /** 404 unless the space is a group the person is in: only a group has a leaderboard, and only for its members. */
  const requireGroup = (userId: string, spaceId: string): void => {
    if (membershipOf(db, userId, spaceId)?.kind !== "group") throw notFound();
  };

  /** The person's own space, which every person on the server has. */
  const ownSpace = (userId: string): string => {
    const spaceId = personalSpaceOf(db, userId);
    if (spaceId === null) throw new Error("A person on the server has no space of their own.");
    return spaceId;
  };

  /** 409 at `members`: the people a request named are not those its change would show a place to. */
  const notThoseNamed = () =>
    new Refusal(409, "conflict", "members: The group's other members are not those named. Check who will see it, then try again.", "members");

  // The person's places by group, with who is held back in each: Me's "Leaderboards".
  app.get("/api/me/leaderboards", requireMember, (c) => {
    const viewer = c.get("user").id;
    const body: MyLeaderboards = db.transaction(() => myLeaderboards(db, { viewer, spaceId: ownSpace(viewer) })).deferred();
    return c.json(body);
  });

  // A group's leaderboard over this week, the last or this month, by the viewer's own today.
  app.get("/api/spaces/:groupId/leaderboard", requireMember, (c) => {
    const period = readQuery(c, leaderboardQuerySchema).period ?? "this_week";
    const viewer = c.get("user");
    const spaceId = c.req.param("groupId");
    const instant = now();
    const body: Leaderboard = db
      .transaction(() => {
        requireGroup(viewer.id, spaceId);
        return readLeaderboard(db, { viewer, spaceId, ownSpace: ownSpace(viewer.id), period }, instant);
      })
      .deferred();
    return c.json(body);
  });

  // "Show {names}": the person's places there, to everyone now in the group.
  app.post("/api/spaces/:groupId/leaderboard/confirm", requireMember, async (c) => {
    const request = await readBody(c, leaderboardConfirmRequestSchema);
    const viewer = c.get("user").id;
    const spaceId = c.req.param("groupId");
    const instant = now().toISOString();
    db.transaction(() => {
      requireGroup(viewer, spaceId);
      const others = new Set(otherMembers(db, { spaceId, userId: viewer }).map((person) => person.id));
      const named = new Set(request.members);
      const { heldBack } = myPlacesIn(db, { viewer, spaceId: ownSpace(viewer), groupId: spaceId });
      // Someone named has left, or someone not named has joined since and is held back: the person looks again first.
      if (request.members.some((id) => !others.has(id)) || heldBack.some((person) => !named.has(person.id))) throw notThoseNamed();
      confirmPlaces(db, { spaceId, userId: viewer }, instant);
    }).immediate();
    return c.body(null, 204);
  });

  // One of the person's own metrics put on the group's leaderboard; on one already there, "Count today as I log it" alone.
  app.put("/api/spaces/:groupId/leaderboard/:metricId", requireMember, async (c) => {
    const request = await readBody(c, leaderboardPlaceRequestSchema);
    const viewer = c.get("user").id;
    const { groupId: spaceId, metricId } = c.req.param();
    const instant = now().toISOString();
    db.transaction(() => {
      requireGroup(viewer, spaceId);
      const sourceSpaceId = ownSpace(viewer);
      // A metric of their own space alone: a group's, or anyone else's, is not there.
      const metric = seenMetric(db, { viewer, spaceId: sourceSpaceId, metricId });
      if (!metric) throw notFound();
      if (!isLeaderboardKind(metric.kind)) {
        throw new Refusal(400, "invalid_request", "kind: This kind of number cannot go on a leaderboard.", "kind");
      }
      const place = { spaceId, userId: viewer, metricId };
      // Already on it: the tick alone changes, and who sees the place stays as its person last said.
      if (setPlaceToday(db, { ...place, today: request.today })) return;
      if (metric.archivedAt !== null) {
        throw new Refusal(400, "invalid_request", "archived: An archived metric cannot go on a leaderboard. Open it again first.", "archived");
      }
      if (placeOfKind(db, { spaceId, userId: viewer, kind: metric.kind }) !== null) {
        throw new Refusal(409, "conflict", "kind: Another of your metrics of this kind is on this leaderboard. Take it off first.", "kind");
      }
      // Shown to exactly those the dialog named: a member more, or one fewer, and the person looks again first.
      const others = otherMembers(db, { spaceId, userId: viewer });
      const named = new Set(request.members);
      if (others.length !== named.size || others.some((person) => !named.has(person.id))) throw notThoseNamed();
      addPlace(db, { ...place, kind: metric.kind, sourceSpaceId, today: request.today }, instant);
    }).immediate();
    return c.body(null, 204);
  });

  // "Stop showing": the person's place taken off the group's leaderboard.
  app.delete("/api/spaces/:groupId/leaderboard/:metricId", requireMember, (c) => {
    const viewer = c.get("user").id;
    const { groupId: spaceId, metricId } = c.req.param();
    db.transaction(() => {
      requireGroup(viewer, spaceId);
      if (!removePlace(db, { spaceId, userId: viewer, metricId })) throw notFound();
    }).immediate();
    return c.body(null, 204);
  });
}
