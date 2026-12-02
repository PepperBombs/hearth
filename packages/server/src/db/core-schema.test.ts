/**
 * The tables of people and spaces that every release since migration 2 has
 * kept, tested as SQL: a space keeps at least one owner, and an invitation
 * to a group says what the person becomes. The rules below are the ones the
 * database itself keeps, whatever the code above it does.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDatabase, type Db } from "./database";
import { createUserWithPersonalSpace } from "./people";

const NOW = "2026-01-01T00:00:00.000Z";
const LATER = "2026-02-01T00:00:00.000Z";

const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...params);
const count = (db: Db, table: string, where = "1 = 1", ...params: unknown[]) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...params) as { n: number })
    .n;

/** A database with three people, their personal spaces and one group of two. */
function family() {
  const db = openDatabase(":memory:");
  migrate(db);
  const sam = createUserWithPersonalSpace(db, { email: "sam@example.com", locale: "en" });
  const lin = createUserWithPersonalSpace(db, { email: "lin@example.com", locale: "zh" });
  const kim = createUserWithPersonalSpace(db, { email: "kim@example.com", locale: "en" });
  const personal = (userId: string) =>
    (
      db
        .prepare("SELECT id FROM spaces WHERE created_by = ? AND kind = 'personal'")
        .get(userId) as { id: string }
    ).id;
  db.prepare(
    "INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES ('family', 'group', 'Family', ?, ?)",
  ).run(sam.id, NOW);
  const join = db.prepare(
    "INSERT INTO space_members (space_id, user_id, role, created_at) VALUES ('family', ?, ?, ?)",
  );
  join.run(sam.id, "owner", NOW);
  join.run(lin.id, "member", LATER);
  // Kim is on the server but not in the family.
  return {
    db,
    sam,
    lin,
    kim,
    family: "family",
    samsSpace: personal(sam.id),
    linsSpace: personal(lin.id),
  };
}

describe("a space keeps at least one owner", () => {
  let f: ReturnType<typeof family>;
  beforeEach(() => {
    f = family();
  });

  const setRole = (userId: string, role: string) =>
    f.db
      .prepare("UPDATE space_members SET role = ? WHERE space_id = 'family' AND user_id = ?")
      .run(role, userId);
  const leave = (userId: string) =>
    f.db.prepare("DELETE FROM space_members WHERE space_id = 'family' AND user_id = ?").run(userId);
  const owners = () =>
    (
      all(
        f.db,
        "SELECT user_id FROM space_members WHERE space_id = 'family' AND role = 'owner'",
      ) as { user_id: string }[]
    ).map((row) => row.user_id);

  it("lets a group have several owners", () => {
    setRole(f.lin.id, "owner");
    expect(owners().sort()).toEqual([f.sam.id, f.lin.id].sort());
  });

  it("refuses to remove the last owner or make them a plain member", () => {
    expect(() => leave(f.sam.id)).toThrow(/at least one owner/);
    expect(() => setRole(f.sam.id, "member")).toThrow(/at least one owner/);
    expect(owners()).toEqual([f.sam.id]);
    // A plain member comes and goes freely.
    leave(f.lin.id);
    expect(count(f.db, "space_members", "space_id = 'family'")).toBe(1);
  });

  it("lets an owner step down or leave once there is another", () => {
    setRole(f.lin.id, "owner");
    setRole(f.sam.id, "member");
    expect(owners()).toEqual([f.lin.id]);
    // Now Lin is the last one.
    expect(() => setRole(f.lin.id, "member")).toThrow(/at least one owner/);
    expect(() => leave(f.lin.id)).toThrow(/at least one owner/);

    setRole(f.sam.id, "owner");
    leave(f.lin.id);
    expect(owners()).toEqual([f.sam.id]);
  });

  it("refuses to remove every owner in one statement", () => {
    setRole(f.lin.id, "owner");
    expect(() => f.db.prepare("DELETE FROM space_members WHERE space_id = 'family'").run()).toThrow(
      /at least one owner/,
    );
    expect(() =>
      f.db.prepare("UPDATE space_members SET role = 'member' WHERE space_id = 'family'").run(),
    ).toThrow(/at least one owner/);
    expect(owners()).toHaveLength(2);
  });

  it("refuses to move the last owner's membership to another space", () => {
    expect(() =>
      f.db
        .prepare("UPDATE space_members SET space_id = ? WHERE space_id = 'family' AND user_id = ?")
        .run(f.linsSpace, f.sam.id),
    ).toThrow(/at least one owner/);
  });

  it("holds for a personal space too", () => {
    expect(() =>
      f.db.prepare("DELETE FROM space_members WHERE space_id = ?").run(f.samsSpace),
    ).toThrow(/at least one owner/);
    expect(() =>
      f.db.prepare("UPDATE space_members SET role = 'member' WHERE space_id = ?").run(f.samsSpace),
    ).toThrow(/at least one owner/);
  });

  it("refuses a plain member as the first member of a space", () => {
    f.db
      .prepare(
        "INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES ('team', 'group', 'Team', ?, ?)",
      )
      .run(f.sam.id, NOW);
    const join = f.db.prepare(
      "INSERT INTO space_members (space_id, user_id, role, created_at) VALUES ('team', ?, ?, ?)",
    );
    expect(() => join.run(f.lin.id, "member", NOW)).toThrow(/first member of a space/);
    join.run(f.sam.id, "owner", NOW);
    join.run(f.lin.id, "member", NOW);
    expect(count(f.db, "space_members", "space_id = 'team'")).toBe(2);
  });

  it("does not stand in the way of deleting a space that has no apps", () => {
    f.db.prepare("DELETE FROM spaces WHERE id = 'family'").run();
    expect(count(f.db, "space_members", "space_id = 'family'")).toBe(0);
  });
});

describe("space_invitations", () => {
  let f: ReturnType<typeof family>;
  const invite = (email: string, extra: { role?: string; spaceId?: string; by?: string } = {}) =>
    f.db
      .prepare(
        "INSERT INTO space_invitations (space_id, email, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(extra.spaceId ?? f.family, email, extra.role ?? "member", extra.by ?? f.sam.id, NOW);
  beforeEach(() => {
    f = family();
  });

  it("holds one row per address and space, saying what the person becomes", () => {
    invite("pat@example.com", { role: "owner" });
    expect(all(f.db, "SELECT role FROM space_invitations")).toEqual([{ role: "owner" }]);
    expect(() => invite("pat@example.com")).toThrow(/UNIQUE|PRIMARY KEY/);
  });

  it("refuses an address that is not lower-case, an unknown role, space or inviter", () => {
    expect(() => invite("Pat@example.com")).toThrow(/CHECK/);
    expect(() => invite("pat@example.com", { role: "guest" })).toThrow(/CHECK/);
    expect(() => invite("pat@example.com", { spaceId: "nowhere" })).toThrow(/FOREIGN KEY/);
    expect(() => invite("pat@example.com", { by: "nobody" })).toThrow(/FOREIGN KEY/);
  });

  it("goes when its space is deleted", () => {
    invite("pat@example.com");
    f.db.prepare("DELETE FROM spaces WHERE id = 'family'").run();
    expect(count(f.db, "space_invitations")).toBe(0);
  });
});
