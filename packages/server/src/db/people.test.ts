import { beforeEach, describe, expect, it } from "vitest";
import { spaceSchema } from "@hearth/shared";
import { testDatabase } from "../testing";
import type { Db } from "./database";
import { createUserWithPersonalSpace, findUserById, listSpacesForUser, updatePreferences } from "./people";

describe("listSpacesForUser", () => {
  let db: Db;
  let sam: string;
  let lin: string;
  let kim: string;

  /** No route creates groups yet, so the rows are written here as that route will write them. */
  function group(id: string, name: string, createdAt: string, members: [string, string][]) {
    db.prepare(
      "INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, 'group', ?, ?, ?)",
    ).run(id, name, members[0]![0], createdAt);
    members.forEach(([userId, role], index) => {
      db.prepare(
        "INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)",
      ).run(id, userId, role, `${createdAt.slice(0, 10)}T00:00:0${index}.000Z`);
    });
  }

  beforeEach(() => {
    db = testDatabase();
    sam = createUserWithPersonalSpace(db, { email: "sam@example.com", locale: "en" }).id;
    lin = createUserWithPersonalSpace(db, { email: "lin@example.com", locale: "zh" }).id;
    kim = createUserWithPersonalSpace(db, { email: "kim@example.com", locale: "en" }).id;
    updatePreferences(db, sam, { name: "Sam Example" });
    updatePreferences(db, lin, { name: "Lin Example" });
    updatePreferences(db, kim, { name: "Kim Example" });
  });

  it("lists the personal space first, then groups from oldest to newest", () => {
    group("team", "Team", "2026-03-01T00:00:00.000Z", [[sam, "owner"]]);
    group("family", "Family", "2026-02-01T00:00:00.000Z", [[sam, "owner"]]);
    expect(listSpacesForUser(db, sam).map((space) => [space.kind, space.name])).toEqual([
      ["personal", ""],
      ["group", "Family"],
      ["group", "Team"],
    ]);
  });

  it("gives each space its members in the order they joined, with their roles", () => {
    group("family", "Family", "2026-02-01T00:00:00.000Z", [
      [sam, "owner"],
      [lin, "member"],
      [kim, "owner"],
    ]);
    const family = listSpacesForUser(db, lin).find((space) => space.id === "family");
    expect(family).toEqual({
      id: "family",
      kind: "group",
      name: "Family",
      role: "member",
      assistant: "none",
      members: [
        { id: sam, name: "Sam Example", role: "owner" },
        { id: lin, name: "Lin Example", role: "member" },
        { id: kim, name: "Kim Example", role: "owner" },
      ],
    });
    // Nothing but what the contract names: a member's email address stays out.
    spaceSchema.extend({ members: spaceSchema.shape.members.element.strict().array() }).strict().parse(family);
  });

  it("says nothing of adding apps, owners included, since Hearth has none", () => {
    group("family", "Family", "2026-02-01T00:00:00.000Z", [
      [sam, "owner"],
      [lin, "member"],
    ]);
    for (const userId of [sam, lin]) {
      const spaces = listSpacesForUser(db, userId);
      expect(spaces.map((space) => space.kind)).toEqual(["personal", "group"]);
      for (const space of spaces) expect(Object.keys(space)).not.toContain("canAddApps");
    }
  });

  it("shows nothing of a space the person is not in", () => {
    group("family", "Family", "2026-02-01T00:00:00.000Z", [
      [sam, "owner"],
      [lin, "member"],
    ]);
    const spaces = listSpacesForUser(db, kim);
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toMatchObject({
      kind: "personal",
      members: [{ id: kim, name: "Kim Example", role: "owner" }],
    });
    expect(JSON.stringify(spaces)).not.toContain("Family");
    expect(JSON.stringify(spaces)).not.toContain("Sam Example");
  });
});

describe("a person's own day, units and currency", () => {
  let db: Db;

  beforeEach(() => {
    db = testDatabase();
  });

  it("start with no zone, metric units unless asked, no jin and no currency of their own", () => {
    const lin = createUserWithPersonalSpace(db, { email: "lin@example.com", locale: "zh" });
    const sam = createUserWithPersonalSpace(db, { email: "sam@example.com", locale: "en", units: "us" });
    expect(lin).toMatchObject({ timeZone: null, units: "metric", jin: false, currency: null });
    expect(findUserById(db, lin.id)).toEqual(lin);
    expect(findUserById(db, sam.id)).toMatchObject({ timeZone: null, units: "us", jin: false, currency: null });
  });

  it("are kept as given, and only what is given changes", () => {
    const lin = createUserWithPersonalSpace(db, { email: "lin@example.com", locale: "zh" }).id;
    const kim = createUserWithPersonalSpace(db, { email: "kim@example.com", locale: "en" }).id;
    expect(updatePreferences(db, lin, { timeZone: "Asia/Shanghai", jin: true, currency: "CNY" })).toMatchObject({
      timeZone: "Asia/Shanghai",
      units: "metric",
      jin: true,
      currency: "CNY",
    });
    expect(updatePreferences(db, lin, { units: "us", jin: false })).toMatchObject({
      timeZone: "Asia/Shanghai",
      units: "us",
      jin: false,
      currency: "CNY",
    });
    expect(updatePreferences(db, lin, {})).toMatchObject({ timeZone: "Asia/Shanghai", units: "us", jin: false, currency: "CNY" });
    // Nobody else's.
    expect(findUserById(db, kim)).toMatchObject({ timeZone: null, units: "metric", jin: false, currency: null });
  });

  it("are on the leaderboards they put a number on until they hide themselves, which nothing else changes", () => {
    const lin = createUserWithPersonalSpace(db, { email: "lin@example.com", locale: "zh" });
    const kim = createUserWithPersonalSpace(db, { email: "kim@example.com", locale: "en" }).id;
    expect(lin.leaderboardsHidden).toBe(false);
    expect(findUserById(db, lin.id)?.leaderboardsHidden).toBe(false);

    expect(updatePreferences(db, lin.id, { leaderboardsHidden: true })).toEqual({ ...lin, leaderboardsHidden: true });
    expect(updatePreferences(db, lin.id, { name: "Lin", jin: true })).toEqual({ ...lin, name: "Lin", jin: true, leaderboardsHidden: true });
    expect(updatePreferences(db, lin.id, {})?.leaderboardsHidden).toBe(true);
    expect(findUserById(db, kim)?.leaderboardsHidden).toBe(false);

    expect(updatePreferences(db, lin.id, { leaderboardsHidden: false })?.leaderboardsHidden).toBe(false);
    expect(db.prepare("SELECT leaderboards_hidden FROM users ORDER BY email").pluck().all()).toEqual([0, 0]);
  });
});
