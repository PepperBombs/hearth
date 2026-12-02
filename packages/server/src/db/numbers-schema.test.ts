/**
 * The migrations that make Hearth a family's numbers over time
 * (docs/quantified.md, "Data model"), each on a database the one before
 * made, with rows in it. Migration 11, which deleted the platform of apps,
 * has its own test (apps-deleted.test.ts).
 *
 * Migration 12, `days-and-units`: each person's own day, units and currency,
 * as columns of `users`. Sample data only.
 */
import { describe, expect, it } from "vitest";
import { migrate, openDatabase, type Db } from "./database";
import { MIGRATIONS } from "./migrations";

const T0 = "2026-11-01T00:00:00.000Z";

const upTo = (id: number) => MIGRATIONS.filter((migration) => migration.id <= id);
const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as Record<string, unknown>[];
const schema = (db: Db) => all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name");

/** A server of the release before, at migration 11: Sam and Lin. */
function serverAt11(): Db {
  const db = openDatabase(":memory:");
  expect(migrate(db, upTo(11)).map((migration) => migration.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const user = db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  user.run("u-sam", "sam@example.com", "Sam", "en", "dark", T0);
  user.run("u-lin", "lin@example.com", "Lin", "zh", "system", T0);
  return db;
}

describe("migration 12 on a server at migration 11", () => {
  it("gives everyone already there metric units, no jin, and no zone or currency of their own, and changes nothing else", () => {
    const db = serverAt11();
    const before = all(db, "SELECT * FROM users ORDER BY id");
    expect(migrate(db, upTo(12)).map((migration) => migration.id)).toEqual([12]);
    expect(all(db, "SELECT * FROM users ORDER BY id")).toEqual(
      before.map((row) => ({ ...row, time_zone: null, units: "metric", jin: 0, currency: null })),
    );
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  });

  it("keeps what each column allows, and refuses the rest", () => {
    const db = serverAt11();
    migrate(db, upTo(12));
    const set = (column: string, value: unknown) => db.prepare(`UPDATE users SET ${column} = ? WHERE id = 'u-lin'`).run(value);

    for (const [column, value] of [
      ["time_zone", "Asia/Shanghai"],
      ["time_zone", "x".repeat(64)],
      ["time_zone", null],
      ["units", "us"],
      ["units", "metric"],
      ["jin", 1],
      ["jin", 0],
      ["currency", "CNY"],
      ["currency", null],
    ] as const) {
      expect(() => set(column, value), `${column} ${String(value)}`).not.toThrow();
    }
    for (const [column, value] of [
      ["time_zone", ""],
      ["time_zone", "x".repeat(65)],
      ["units", "imperial"],
      ["units", null],
      ["jin", 2],
      ["jin", "yes"],
      ["jin", null],
      ["currency", "US"],
      ["currency", "USDT"],
    ] as const) {
      // A CHECK refuses a value of the column's type, and the STRICT table any other.
      expect(() => set(column, value), `${column} ${String(value)}`).toThrow(/constraint failed|cannot store/);
    }
    expect(all(db, "SELECT time_zone, units, jin, currency FROM users WHERE id = 'u-lin'")).toEqual([
      { time_zone: null, units: "metric", jin: 0, currency: null },
    ]);
  });

  it("gives a person written without them the same defaults", () => {
    const db = serverAt11();
    migrate(db, upTo(12));
    db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES ('u-kim', 'kim@example.com', 'Kim', 'en', 'system', ?)").run(T0);
    expect(all(db, "SELECT time_zone, units, jin, currency FROM users WHERE id = 'u-kim'")).toEqual([
      { time_zone: null, units: "metric", jin: 0, currency: null },
    ]);
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = serverAt11();
    migrate(db, upTo(12));
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(12));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(11))).toThrow(/newer build/);
  });
});
