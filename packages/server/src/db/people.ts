/**
 * Users, spaces, membership and invitations: the tables that say who a
 * request is from and which spaces they may see. Data rows added by later
 * steps are scoped to one of these spaces.
 */
import type {
  Currency,
  Locale,
  PreferencesPatch,
  Space,
  SpaceKind,
  SpaceMember,
  SpaceRole,
  Theme,
  Units,
  User,
} from "@hearth/shared";
import { normaliseEmail } from "../email";
import type { Db } from "./database";
import { newId } from "./ids";

type UserRow = {
  id: string;
  email: string;
  name: string;
  locale: Locale;
  theme: Theme;
  timeZone: string | null;
  units: Units;
  jin: 0 | 1;
  currency: Currency | null;
  leaderboardsHidden: 0 | 1;
};

const USER_COLUMNS = "id, email, name, locale, theme, time_zone AS timeZone, units, jin, currency, leaderboards_hidden AS leaderboardsHidden";

/** A user as the contract has them: `jin` and `leaderboardsHidden` are stored as 0 or 1. */
function userOf(row: UserRow): User {
  return { ...row, jin: row.jin === 1, leaderboardsHidden: row.leaderboardsHidden === 1 };
}

/** For writes: an address that cannot be stored is a mistake in the caller. */
function acceptedEmail(email: string): string {
  const normalised = normaliseEmail(email);
  if (!normalised) throw new Error("This is not an email address Hearth accepts.");
  return normalised;
}

export function findUserByEmail(db: Db, email: string): User | null {
  const normalised = normaliseEmail(email);
  if (!normalised) return null;
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`).get(normalised) as
    | UserRow
    | undefined;
  return row ? userOf(row) : null;
}

export function findUserById(db: Db, id: string): User | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as
    | UserRow
    | undefined;
  return row ? userOf(row) : null;
}

/**
 * Creates a user together with their personal space, which they own. Their
 * days are UTC's until their zone is set, and their totals of money in
 * their language's currency until they choose one. Metric units unless told.
 */
export function createUserWithPersonalSpace(
  db: Db,
  input: { email: string; locale: Locale; units?: Units },
): User {
  const email = acceptedEmail(input.email);
  const user: User = {
    id: newId(),
    email,
    name: email.split("@")[0] || email,
    locale: input.locale,
    theme: "system",
    timeZone: null,
    units: input.units ?? "metric",
    jin: false,
    currency: null,
    leaderboardsHidden: false,
  };
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      "INSERT INTO users (id, email, name, locale, theme, units, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(user.id, user.email, user.name, user.locale, user.theme, user.units, now);
    const spaceId = newId();
    // A personal space has no name of its own: the interface shows a translated label.
    db.prepare(
      "INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, 'personal', '', ?, ?)",
    ).run(spaceId, user.id, now);
    db.prepare(
      "INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)",
    ).run(spaceId, user.id, now);
  })();
  return user;
}

/**
 * The spaces a person belongs to, personal space first, then groups from
 * oldest to newest, each with everyone in it in the order they joined.
 */
export function listSpacesForUser(db: Db, userId: string): Space[] {
  const spaces = db
    .prepare(
      `SELECT s.id, s.kind, s.name, s.assistant, m.role
         FROM space_members m
         JOIN spaces s ON s.id = m.space_id
        WHERE m.user_id = ?
        ORDER BY CASE s.kind WHEN 'personal' THEN 0 ELSE 1 END, s.created_at, s.id`,
    )
    .all(userId) as Pick<Space, "id" | "kind" | "name" | "role" | "assistant">[];

  // Only the members of spaces this person is in: the join starts from their own memberships.
  const members = db
    .prepare(
      `SELECT m.space_id AS spaceId, u.id, u.name, m.role
         FROM space_members mine
         JOIN space_members m ON m.space_id = mine.space_id
         JOIN users u ON u.id = m.user_id
        WHERE mine.user_id = ?
        ORDER BY m.created_at, u.id`,
    )
    .all(userId) as (SpaceMember & { spaceId: string })[];

  // How many invitations wait in each group this person owns: owners see who they are.
  const waiting = new Map(
    (
      db
        .prepare(
          `SELECT i.space_id AS spaceId, count(*) AS n
             FROM space_members mine
             JOIN space_invitations i ON i.space_id = mine.space_id
            WHERE mine.user_id = ? AND mine.role = 'owner'
            GROUP BY i.space_id`,
        )
        .all(userId) as { spaceId: string; n: number }[]
    ).map(({ spaceId, n }) => [spaceId, n]),
  );

  return spaces.map((space) => ({
    id: space.id,
    kind: space.kind,
    name: space.name,
    role: space.role,
    members: members
      .filter((member) => member.spaceId === space.id)
      .map(({ id, name, role }) => ({ id, name, role })),
    assistant: space.assistant,
    ...(space.kind === "group" && space.role === "owner" ? { pendingInvitations: waiting.get(space.id) ?? 0 } : {}),
  }));
}

/** The ID of a person's own space, which every person has; null for someone not on the server. */
export function personalSpaceOf(db: Db, userId: string): string | null {
  const row = db.prepare("SELECT id FROM spaces WHERE created_by = ? AND kind = 'personal'").get(userId) as { id: string } | undefined;
  return row?.id ?? null;
}

/** A person's place in one space, and what kind of space it is. */
export type Membership = { role: SpaceRole; kind: SpaceKind };

/** The person's place in a space, or null when they are not in it or it does not exist. */
export function membershipOf(db: Db, userId: string, spaceId: string): Membership | null {
  const row = db
    .prepare(
      `SELECT m.role, s.kind
         FROM space_members m
         JOIN spaces s ON s.id = m.space_id
        WHERE m.space_id = ? AND m.user_id = ?`,
    )
    .get(spaceId, userId) as Membership | undefined;
  return row ?? null;
}

/**
 * Changes the given preferences and returns the user as they now are. What
 * is left out stays as it is. The caller has checked that a time zone is
 * one the server knows (`knowsTimeZone`, src/days.ts).
 */
export function updatePreferences(db: Db, userId: string, patch: PreferencesPatch): User | null {
  db.prepare(
    `UPDATE users
        SET name = coalesce(@name, name),
            locale = coalesce(@locale, locale),
            theme = coalesce(@theme, theme),
            time_zone = coalesce(@timeZone, time_zone),
            units = coalesce(@units, units),
            jin = coalesce(@jin, jin),
            currency = coalesce(@currency, currency),
            leaderboards_hidden = coalesce(@leaderboardsHidden, leaderboards_hidden)
      WHERE id = @id`,
  ).run({
    id: userId,
    name: patch.name ?? null,
    locale: patch.locale ?? null,
    theme: patch.theme ?? null,
    timeZone: patch.timeZone ?? null,
    units: patch.units ?? null,
    jin: patch.jin === undefined ? null : patch.jin ? 1 : 0,
    currency: patch.currency ?? null,
    leaderboardsHidden: patch.leaderboardsHidden === undefined ? null : patch.leaderboardsHidden ? 1 : 0,
  });
  return findUserById(db, userId);
}

/** Allows a person in. They become a user the first time they arrive. Safe to repeat. */
export function addInvitation(db: Db, input: { email: string; invitedBy: string }): void {
  db.prepare(
    "INSERT INTO invitations (email, invited_by, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING",
  ).run(acceptedEmail(input.email), input.invitedBy, new Date().toISOString());
}

export function hasInvitation(db: Db, email: string): boolean {
  const normalised = normaliseEmail(email);
  if (!normalised) return false;
  return db.prepare("SELECT 1 FROM invitations WHERE email = ?").get(normalised) !== undefined;
}

export function deleteInvitation(db: Db, email: string): void {
  const normalised = normaliseEmail(email);
  if (normalised) db.prepare("DELETE FROM invitations WHERE email = ?").run(normalised);
}

/**
 * Makes someone who has just arrived a member of every group they were
 * invited to before, with the role each invitation carries, and uses those
 * invitations up. Call it in the
 * transaction that creates the user, so that nobody sees them half joined.
 */
export function joinInvitedSpaces(db: Db, user: Pick<User, "id" | "email">): void {
  const email = acceptedEmail(user.email);
  db.prepare(
    `INSERT INTO space_members (space_id, user_id, role, created_at)
     SELECT space_id, @userId, role, @now
       FROM space_invitations
      WHERE email = @email
         ON CONFLICT (space_id, user_id) DO NOTHING`,
  ).run({ userId: user.id, email, now: new Date().toISOString() });
  db.prepare("DELETE FROM space_invitations WHERE email = ?").run(email);
}
