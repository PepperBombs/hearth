/**
 * Groups and the people in them: creating a group, renaming it, adding
 * people, changing their role, removing them, the invitations of people who
 * are not on the server yet, and the list of all of them for the group's
 * owners (docs/architecture.md, "Groups, people and access").
 *
 * - Only the owners of a group manage it. Anyone in it may leave it.
 * - The only member of a group may leave it too: that deletes the group with
 *   everything in it, once they have typed its name to confirm.
 * - A group keeps at least one owner. The database refuses to remove or
 *   demote the last one (the triggers on `space_members`), and that refusal
 *   is answered with 409 `conflict`.
 * - A personal space is for one person: nobody is added to it, its owner
 *   does not leave it, and it has no name to change.
 * - Who may create a group, and who may invite someone who is not on the
 *   server yet, is `groupRights` (./policy.ts); the route passes its answer in.
 *
 * Every function checks who is asking and makes its change in one immediate
 * transaction, and turns a request down by throwing a Refusal.
 *
 * What of the deleted apps' data a space holds, kept until Hearth's own
 * pages take it in (docs/quantified.md, "Held until moved"), is read and
 * deleted here alone, beside `deleteGroup`: no other file but the
 * migrations names its tables (db/held-boundary.test.ts). Money's was
 * moved into Wealth by migration 15; its rows stay until migration 18 drops
 * them, and go with their group before then.
 *
 * What a person logged in a group's Wealth stays with the group when they
 * leave, unless they leave with `deleteMyEntries` (src/numbers/store.ts).
 */
import type {
  AddMemberRequest,
  Held,
  MemberPatch,
  Space,
  SpaceInvitation,
  SpaceMemberDetail,
  SpacePeople,
  SpaceRole,
} from "@hearth/shared";
import Database from "better-sqlite3";
import type { Db } from "../db/database";
import { newId } from "../db/ids";
import { addInvitation, deleteInvitation, findUserByEmail, listSpacesForUser, membershipOf } from "../db/people";
import { normaliseEmail } from "../email";
import { notFound, Refusal } from "../http/errors";
import { countMetrics, deleteEntriesBy, deleteGroupMetrics } from "../numbers/store";
import type { GroupRights } from "./policy";

/** Who asks about which space. */
export type SpaceRequest = { userId: string; spaceId: string };

/**
 * Checks that the person asking owns the group: 404 when they are not in
 * the space (or it does not exist), 403 when they are a plain member, 409
 * when it is a personal space, which has no members to manage.
 */
function requireGroupOwner(db: Db, { userId, spaceId }: SpaceRequest, action: string): void {
  const member = membershipOf(db, userId, spaceId);
  if (!member) throw notFound();
  if (member.role !== "owner") throw new Refusal(403, "forbidden", `${action} is for the group's owners.`);
  if (member.kind === "personal") throw new Refusal(409, "conflict", "A personal space is for one person: it has no members and no name to change.");
}

/**
 * Makes a change to `space_members`. The database refuses one that would
 * leave a space without an owner; that is answered with 409 `conflict`.
 */
function keepingAnOwner(change: () => void): void {
  try {
    change();
  } catch (error) {
    if (error instanceof Database.SqliteError && error.code === "SQLITE_CONSTRAINT_TRIGGER") {
      throw new Refusal(409, "conflict", "A group must keep at least one owner. Make someone else an owner first.");
    }
    throw error;
  }
}

/**
 * Creates a group with the person asking as its one owner, and answers with
 * it as their session lists it.
 *
 * Throws a Refusal: 403 when this person may not create groups.
 */
export function createGroup(db: Db, rights: GroupRights, request: { userId: string; name: string }): Space {
  if (!rights.canCreateGroups) {
    throw new Refusal(403, "forbidden", "Creating groups is not open to everyone on this server.");
  }
  const spaceId = newId();
  db.transaction(() => {
    const now = new Date().toISOString();
    db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, 'group', ?, ?, ?)").run(
      spaceId,
      request.name,
      request.userId,
      now,
    );
    // The owner first: the database refuses a space whose first member is not one.
    db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").run(
      spaceId,
      request.userId,
      now,
    );
  }).immediate();
  const space = listSpacesForUser(db, request.userId).find((candidate) => candidate.id === spaceId);
  if (!space) throw new Error("A group disappeared while it was being created.");
  return space;
}

/**
 * Renames a group. Leaving the name out changes nothing.
 *
 * Throws a Refusal: 404 when the person is not in the space, 403 when they
 * do not own it, 409 for a personal space.
 */
export function renameGroup(db: Db, request: SpaceRequest & { name?: string }): void {
  db.transaction(() => {
    requireGroupOwner(db, request, "Renaming a group");
    if (request.name === undefined) return;
    db.prepare("UPDATE spaces SET name = ? WHERE id = ?").run(request.name, request.spaceId);
  }).immediate();
}

/**
 * Adds someone to a group by their email address. Someone already on the
 * server becomes a member at once ("added"). Anyone else is invited, if the
 * person asking may invite people: they are let onto the server, and become
 * a member with the role asked for when they first arrive ("invited").
 *
 * Throws a Refusal: 404, 403 and 409 as `requireGroupOwner`; 400 for an
 * address Hearth does not accept; 403 for an address that is not on the
 * server when the person asking may not invite people; 409 when the person
 * is already in the group, or already invited to it.
 */
export function addMember(
  db: Db,
  rights: GroupRights,
  request: SpaceRequest & AddMemberRequest,
): "added" | "invited" {
  const { userId, spaceId } = request;
  return db
    .transaction((): "added" | "invited" => {
      requireGroupOwner(db, request, "Adding people to a group");
      const email = normaliseEmail(request.email);
      if (!email) throw new Refusal(400, "invalid_request", "email: This is not an email address Hearth accepts.");
      const role: SpaceRole = request.role ?? "member";
      const now = new Date().toISOString();

      const user = findUserByEmail(db, email);
      if (user) {
        if (membershipOf(db, user.id, spaceId)) {
          throw new Refusal(409, "conflict", "This person is already in the group.");
        }
        db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)").run(
          spaceId,
          user.id,
          role,
          now,
        );
        return "added";
      }

      if (!rights.canInvitePeople) {
        throw new Refusal(
          403,
          "forbidden",
          "Nobody with this address is on this server yet, and inviting new people is not open to everyone here.",
        );
      }
      const invited = db.prepare("SELECT 1 FROM space_invitations WHERE space_id = ? AND email = ?").get(spaceId, email);
      if (invited) throw new Refusal(409, "conflict", "This address is already invited to the group.");
      // Lets them onto the server; the row below makes them a member when they arrive.
      addInvitation(db, { email, invitedBy: userId });
      db.prepare(
        `INSERT INTO space_invitations (space_id, email, role, invited_by, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(spaceId, email, role, userId, now);
      return "invited";
    })
    .immediate();
}

/**
 * Changes a member's role. Leaving it out changes nothing.
 *
 * Throws a Refusal: 404, 403 and 409 as `requireGroupOwner`; 404 when the
 * person to change is not in the group; 409 when it would leave the group
 * without an owner.
 */
export function changeMember(db: Db, request: SpaceRequest & { memberId: string; patch: MemberPatch }): void {
  const { spaceId, memberId, patch } = request;
  db.transaction(() => {
    requireGroupOwner(db, request, "Changing what a member may do");
    if (!membershipOf(db, memberId, spaceId)) throw notFound();
    const role = patch.role;
    if (role === undefined) return;
    keepingAnOwner(() =>
      db.prepare("UPDATE space_members SET role = ? WHERE space_id = ? AND user_id = ?").run(role, spaceId, memberId),
    );
  }).immediate();
}

/**
 * Takes someone out of a group: an owner removing a member, or anyone
 * leaving. Their conversations with their model there go with them (the
 * database cascades), and so do the places they were named on the group's
 * money. What they logged in its Wealth stays, as a former member's,
 * unless they leave with `deleteMyEntries`: then it goes too. Removing
 * someone else ignores it.
 *
 * When the person leaving is the only one in the group, leaving deletes the
 * group (`deleteGroup`), and `confirm` must be the group's name, trimmed.
 * A name sent by someone leaving a group others are in (someone joined
 * after they were told leaving would delete it) is refused, so that a
 * deletion they confirmed never becomes a plain leave. Removing someone
 * else does not read `confirm`.
 *
 * Throws a Refusal: 404 when the person asking is not in the space, or the
 * person to remove is not; 403 when a plain member removes someone else;
 * 409 for a personal space, and when it would leave the group without an
 * owner; 409 `confirm_required` when leaving would delete the group and
 * `confirm` is not its name; 409 `conflict` when the person leaving sent a
 * name but someone else is in the group.
 */
export function removeMember(
  db: Db,
  request: SpaceRequest & { memberId: string; confirm?: string; deleteMyEntries?: boolean },
): void {
  const { userId, spaceId, memberId } = request;
  db.transaction(() => {
    const caller = membershipOf(db, userId, spaceId);
    if (!caller) throw notFound();
    const leaving = memberId === userId;
    if (!leaving && caller.role !== "owner") {
      throw new Refusal(403, "forbidden", "Removing someone from a group is for the group's owners.");
    }
    if (caller.kind === "personal") {
      throw new Refusal(409, "conflict", "A personal space is for one person: nobody joins or leaves it.");
    }
    if (leaving && aloneIn(db, spaceId)) {
      const { name } = db.prepare("SELECT name FROM spaces WHERE id = ?").get(spaceId) as { name: string };
      const typed = request.confirm?.trim() ?? "";
      if (typed === "" || typed !== name.trim()) {
        throw new Refusal(
          409,
          "confirm_required",
          "Nobody else is in this group, so leaving it deletes it with everything in it. Type its name to confirm.",
        );
      }
      deleteGroup(db, spaceId);
      return;
    }
    // A name sent means the person was shown that leaving deletes the group. Someone has joined
    // since (an invitation taken up, perhaps as an owner): leaving would hand them the group
    // instead, so nothing changes and the person sees who is in it now.
    if (leaving && (request.confirm?.trim() ?? "") !== "") {
      throw new Refusal(
        409,
        "conflict",
        "Someone else is in this group now, so it was not deleted, and you are still in it.",
      );
    }
    if (!leaving && !membershipOf(db, memberId, spaceId)) throw notFound();
    keepingAnOwner(() =>
      db.prepare("DELETE FROM space_members WHERE space_id = ? AND user_id = ?").run(spaceId, memberId),
    );
    // What they logged in the group's Wealth stays with it, as a former member's, unless they take it.
    if (leaving && request.deleteMyEntries === true) deleteEntriesBy(db, { spaceId, userId });
  }).immediate();
}

/** Whether the space has one member: the person asking, who the caller has checked is in it. */
function aloneIn(db: Db, spaceId: string): boolean {
  const row = db.prepare("SELECT count(*) AS n FROM space_members WHERE space_id = ?").get(spaceId) as { n: number };
  return row.n === 1;
}

/**
 * Deletes a group and everything in it, for good: what it holds of the
 * deleted apps' data, rows and settings first, since the database refuses to
 * drop an install while it has either, then the installs, whose cascades
 * take who could use them; its metrics with their entries, budgets and the
 * people named on them, which no cascade from the space reaches, on purpose
 * (src/numbers/store.ts); the pending invitations, with the right onto the
 * server of an address whose last invitation that was (as
 * `withdrawInvitation`); then the space, whose cascades take its members,
 * and with them their conversations, what it held, and what moves of
 * Money's data into it did. The caller holds an immediate transaction and
 * has checked that the person asking may do this. Never for a personal
 * space.
 */
function deleteGroup(db: Db, spaceId: string): void {
  db.prepare("DELETE FROM app_rows WHERE space_id = ?").run(spaceId);
  db.prepare("DELETE FROM app_settings WHERE space_id = ?").run(spaceId);
  db.prepare("DELETE FROM space_apps WHERE space_id = ?").run(spaceId);
  deleteGroupMetrics(db, spaceId);

  const invited = db.prepare("SELECT email FROM space_invitations WHERE space_id = ?").all(spaceId) as { email: string }[];
  db.prepare("DELETE FROM space_invitations WHERE space_id = ?").run(spaceId);
  const elsewhere = db.prepare("SELECT 1 FROM space_invitations WHERE email = ?");
  for (const { email } of invited) {
    if (!elsewhere.get(email)) deleteInvitation(db, email);
  }

  // With the space gone, the triggers that keep an owner let its members go.
  const deleted = db.prepare("DELETE FROM spaces WHERE id = ? AND kind = 'group'").run(spaceId);
  if (deleted.changes !== 1) throw new Error("A group to delete was not there, or was not a group.");
}

/**
 * Takes back the invitation of someone who has not arrived yet. When it was
 * their last invitation to a group, they are no longer let onto the server
 * either: inviting them to a group is what let them in.
 *
 * Throws a Refusal: 404, 403 and 409 as `requireGroupOwner`; 404 when the
 * group has no invitation for this address.
 */
export function withdrawInvitation(db: Db, request: SpaceRequest & { email: string }): void {
  const { spaceId } = request;
  db.transaction(() => {
    requireGroupOwner(db, request, "Taking back an invitation");
    const email = normaliseEmail(request.email);
    if (!email) throw notFound();
    const removed = db.prepare("DELETE FROM space_invitations WHERE space_id = ? AND email = ?").run(spaceId, email);
    if (removed.changes === 0) throw notFound();
    const elsewhere = db.prepare("SELECT 1 FROM space_invitations WHERE email = ?").get(email);
    if (!elsewhere) deleteInvitation(db, email);
  }).immediate();
}

/**
 * Everyone in a group and everyone invited to it, as its owners see them,
 * and how many metrics it holds, which deleting it deletes too with their
 * history (`SpacePeople`).
 *
 * Throws a Refusal: 404, 403 and 409 as `requireGroupOwner`.
 */
export function listPeople(db: Db, request: SpaceRequest): SpacePeople {
  const { spaceId } = request;
  return db
    .transaction((): SpacePeople => {
      requireGroupOwner(db, request, "Listing a group's people with their addresses");
      return { members: listMemberDetails(db, spaceId), invitations: listInvitations(db, spaceId), metrics: countMetrics(db, spaceId) };
    })
    .deferred();
}

/**
 * Everyone in a space as its owners see them, in the order they joined, with
 * their email address, which the session does not tell other members. The
 * caller has checked that the person asking owns the space.
 */
function listMemberDetails(db: Db, spaceId: string): SpaceMemberDetail[] {
  return db
    .prepare(
      `SELECT u.id, u.name, u.email, m.role
         FROM space_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.space_id = ?
        ORDER BY m.created_at, u.id`,
    )
    .all(spaceId) as SpaceMemberDetail[];
}

/** The people invited to a space who have not arrived yet, oldest invitation first. The caller has checked who asks. */
function listInvitations(db: Db, spaceId: string): SpaceInvitation[] {
  return db
    .prepare(
      `SELECT email, role
         FROM space_invitations
        WHERE space_id = ?
        ORDER BY created_at, email`,
    )
    .all(spaceId) as SpaceInvitation[];
}

/**
 * A person's spaces as the session lists them, each marked with what it
 * holds of the deleted apps' data that has not come back (`Space.held`):
 * "trending" in a personal space that holds GitHub Trending's. A group's
 * GitHub Trending, which does not come back, is never named, and neither is
 * Money's, which migration 15 moved into Wealth.
 */
export function withHeld(db: Db, userId: string, spaces: readonly Space[]): Space[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT h.space_id AS spaceId, h.what
         FROM space_members m
         JOIN spaces s ON s.id = m.space_id
         JOIN held_apps h ON h.space_id = m.space_id
        WHERE m.user_id = ? AND h.what = 'trending' AND s.kind = 'personal'
        ORDER BY h.space_id, h.what`,
    )
    .all(userId) as { spaceId: string; what: Held }[];
  return spaces.map((space) => {
    const held = rows.filter((row) => row.spaceId === space.id).map((row) => row.what);
    return held.length === 0 ? space : { ...space, held };
  });
}
