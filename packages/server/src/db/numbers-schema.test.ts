/**
 * The migrations that make Hearth a family's numbers over time
 * (docs/quantified.md, "Data model"), each on a database the one before
 * made, with rows in it. Migration 11, which deleted the platform of apps,
 * has its own test (apps-deleted.test.ts).
 *
 * Migration 12, `days-and-units`: each person's own day, units and currency,
 * as columns of `users`. Migration 13, `numbers`: metrics and their
 * entries, with the triggers that keep a group to Wealth's kinds and a
 * metric to its kind. Migration 14, `wealth`: an account's type, who sees a
 * group's money and who is named on it, a space's rate, budgets, and what a
 * move from a deleted app did; migration 15, which moves Money's data into
 * them, has its own test (money-moved.test.ts). Migration 16, `github`:
 * GitHub Trending's lists, Hide list and ranges, in a person's own space
 * alone; migrations 17 and 18, which move its held data and drop the
 * platform's last tables, have theirs (trending-moved.test.ts). Migration
 * 19, `rest-days`: the runs of days a person's streaks skip, in their own
 * space alone. Migration 20, `leaderboard`: whether a person is hidden from
 * every leaderboard, and their metrics' places on their groups', with the
 * triggers that keep a place to an open metric of its person's own space
 * and a newcomer after every place confirmed before them. Sample data only.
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

/**
 * A server of the release before, at migration 12: Sam and Lin, their own
 * spaces, and the group Family with both in it.
 */
function serverAt12(): Db {
  const db = serverAt11();
  migrate(db, upTo(12));
  db.prepare("UPDATE users SET time_zone = 'Asia/Shanghai', jin = 1 WHERE id = 'u-lin'").run();
  const space = db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)");
  space.run("p-sam", "personal", "", "u-sam", T0);
  space.run("p-lin", "personal", "", "u-lin", T0);
  space.run("family", "group", "Family", "u-sam", T0);
  const member = db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)");
  member.run("p-sam", "u-sam", "owner", T0);
  member.run("p-lin", "u-lin", "owner", T0);
  member.run("family", "u-sam", "owner", T0);
  member.run("family", "u-lin", "member", T0);
  return db;
}

/** Puts a metric in a space: Lin's sleep, unless told otherwise. */
function addMetric(db: Db, values: Record<string, unknown> = {}) {
  const row = {
    space_id: "p-lin",
    id: "k-sleep00001",
    created_by: "u-lin",
    kind: "sleep",
    daily: "sum",
    better: "higher",
    color: "purple",
    created_at: T0,
    updated_at: T0,
    ...values,
  };
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO metrics (${columns.join(", ")}) VALUES (${columns.map((column) => `@${column}`).join(", ")})`).run(row);
}

/** Puts an entry on a metric: 450 minutes of Lin's sleep on 1 December, unless told otherwise. */
function addEntry(db: Db, values: Record<string, unknown> = {}) {
  const row = {
    space_id: "p-lin",
    id: "e-0000000001",
    metric_id: "k-sleep00001",
    created_by: "u-lin",
    day: "2026-12-01",
    value: 450,
    source: "hand",
    source_key: "key-1",
    created_at: T0,
    updated_at: T0,
    ...values,
  };
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO entries (${columns.join(", ")}) VALUES (${columns.map((column) => `@${column}`).join(", ")})`).run(row);
}

const refused = /constraint failed|cannot store/;

describe("migration 13 on a server at migration 12", () => {
  it("adds metrics and entries, empty, and changes nothing else", () => {
    const db = serverAt12();
    const before = Object.fromEntries(["users", "spaces", "space_members"].map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    expect(migrate(db, upTo(13)).map((migration) => migration.id)).toEqual([13]);
    for (const [table, rows] of Object.entries(before)) expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(rows);
    expect(all(db, "SELECT count(*) AS n FROM metrics")).toEqual([{ n: 0 }]);
    expect(all(db, "SELECT count(*) AS n FROM entries")).toEqual([{ n: 0 }]);
    expect(all(db, "SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name IN ('metrics', 'entries') AND sql IS NOT NULL ORDER BY name")).toEqual([
      { name: "entries_by_day" },
      { name: "entries_once" },
      { name: "metrics_in_a_group" },
      { name: "metrics_keep_kind" },
    ]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  });

  it("gives a metric its defaults: a target per day, Log only, logged by every member, first in its space", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    addMetric(db);
    expect(all(db, "SELECT name, unit, currency, target, target_per, model, loggers, position, archived_at FROM metrics")).toEqual([
      { name: null, unit: null, currency: null, target: null, target_per: "day", model: "log", loggers: "members", position: 0, archived_at: null },
    ]);
  });

  it("keeps what each column of a metric allows, and refuses the rest", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    let n = 0;
    const tryMetric = (values: Record<string, unknown>) => addMetric(db, { id: `k-try${String((n += 1)).padStart(7, "0")}`, ...values });
    for (const values of [
      { kind: "x".repeat(24) },
      { name: "x".repeat(60) },
      { unit: "x".repeat(16) },
      { currency: "CNY" },
      { daily: "mean" },
      { daily: "last" },
      { better: "lower" },
      { better: "neither" },
      { target: 0 },
      { target: 7.5 },
      { target_per: "week" },
      { target_per: "month" },
      { color: "x".repeat(16) },
      { model: "hidden" },
      { model: "read" },
      { loggers: "owners" },
      { position: 12 },
      { archived_at: T0 },
    ]) {
      expect(() => tryMetric(values), JSON.stringify(values)).not.toThrow();
    }
    for (const values of [
      { kind: "" },
      { kind: "x".repeat(25) },
      { name: "" },
      { name: "x".repeat(61) },
      { unit: "" },
      { unit: "x".repeat(17) },
      { currency: "US" },
      { daily: "max" },
      { daily: null },
      { better: "more" },
      { target: -1 },
      { target: "7.5 hours" },
      { target_per: "year" },
      { color: "" },
      { color: "x".repeat(17) },
      { model: "write" },
      { loggers: "anyone" },
      { position: 1.5 },
      { space_id: "nowhere" },
      { created_by: "nobody" },
    ]) {
      expect(() => tryMetric(values), JSON.stringify(values)).toThrow(/constraint failed|cannot store|FOREIGN KEY/);
    }
  });

  it("keeps an entry on a day that exists, written as one, and refuses 30 February", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    addMetric(db);
    let n = 0;
    const tryEntry = (values: Record<string, unknown>) => {
      n += 1;
      addEntry(db, { id: `e-try${String(n).padStart(7, "0")}`, source_key: `key-try-${n}`, ...values });
    };
    for (const values of [
      { day: "2024-02-29" },
      { day: "2026-12-31" },
      { at: "2026-12-01T07:05:00+08:00" },
      { value: -1.5 },
      { currency: "USD" },
      { tag: "x".repeat(40) },
      { note: "" },
      { note: "x".repeat(500) },
      { source: "x".repeat(24) },
      { source_key: "x".repeat(100) },
    ]) {
      expect(() => tryEntry(values), JSON.stringify(values)).not.toThrow();
    }
    for (const values of [
      { day: "2026-02-30" },
      { day: "2026-13-01" },
      { day: "2026-2-01" },
      { day: "2026-12-01T00:00:00Z" },
      { day: "today" },
      { value: null },
      { value: "450 minutes" },
      { currency: "YUAN" },
      { tag: "" },
      { tag: "x".repeat(41) },
      { note: "x".repeat(501) },
      { source: "" },
      { source: "x".repeat(25) },
      { source_key: "" },
      { source_key: "x".repeat(101) },
    ]) {
      expect(() => tryEntry(values), JSON.stringify(values)).toThrow(refused);
    }
  });

  it("keeps an entry once for a source's key, and only on a metric of its own space", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    addMetric(db);
    addMetric(db, { space_id: "p-sam", id: "k-steps00001", created_by: "u-sam", kind: "steps" });
    addEntry(db);
    // The same key again, from the same source, is refused; from another source it is another entry.
    expect(() => addEntry(db, { id: "e-0000000002" })).toThrow(/UNIQUE constraint failed/);
    expect(() => addEntry(db, { id: "e-0000000002", source: "chat" })).not.toThrow();
    // A metric is found by its space and its ID: Lin's space has no metric k-steps00001.
    expect(() => addEntry(db, { id: "e-0000000003", source_key: "key-3", metric_id: "k-steps00001" })).toThrow(/FOREIGN KEY/);
    expect(() => addEntry(db, { id: "e-0000000004", source_key: "key-4", created_by: "nobody" })).toThrow(/FOREIGN KEY/);
  });

  it("keeps a group to Wealth's kinds, and a personal space to any", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    for (const kind of ["balance", "spending", "income"]) {
      expect(() => addMetric(db, { space_id: "family", id: `k-${kind}`, created_by: "u-sam", kind }), kind).not.toThrow();
    }
    for (const kind of ["sleep", "steps", "weight", "own", "anything"]) {
      expect(() => addMetric(db, { space_id: "family", id: `k-${kind}`, created_by: "u-sam", kind }), kind).toThrow(
        /A group keeps Wealth's metrics alone/,
      );
      expect(() => addMetric(db, { space_id: "p-sam", id: `k-${kind}`, created_by: "u-sam", kind }), kind).not.toThrow();
    }
    expect(all(db, "SELECT kind FROM metrics WHERE space_id = 'family' ORDER BY kind").map((row) => row["kind"])).toEqual([
      "balance",
      "income",
      "spending",
    ]);
  });

  it("keeps a metric's space, kind and way of adding up a day, and lets the rest change", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    addMetric(db);
    addMetric(db, { space_id: "p-sam", id: "k-sleep00002", created_by: "u-sam" });
    const update = (set: string) => db.prepare(`UPDATE metrics SET ${set} WHERE space_id = 'p-lin' AND id = 'k-sleep00001'`).run();
    for (const set of ["kind = 'steps'", "daily = 'mean'", "space_id = 'p-sam'", "kind = 'balance', daily = 'last'"]) {
      expect(() => update(set), set).toThrow(/A metric keeps its space, its kind and how its day adds up/);
    }
    for (const set of ["kind = kind, daily = daily, space_id = space_id", "name = 'Night'", "target = 450, target_per = 'week'", "archived_at = '2026-12-01'"]) {
      expect(() => update(set), set).not.toThrow();
    }
    expect(all(db, "SELECT space_id, kind, daily, name, target, target_per FROM metrics WHERE id = 'k-sleep00001'")).toEqual([
      { space_id: "p-lin", kind: "sleep", daily: "sum", name: "Night", target: 450, target_per: "week" },
    ]);
  });

  it("deletes a metric's entries with it, and never a group's metrics with the group", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    addMetric(db);
    addEntry(db);
    addEntry(db, { id: "e-0000000002", source_key: "key-2", day: "2026-12-02" });
    addMetric(db, { space_id: "family", id: "k-account001", created_by: "u-sam", kind: "balance", daily: "last", currency: "USD" });
    addEntry(db, { space_id: "family", id: "e-0000000003", metric_id: "k-account001", created_by: "u-lin", value: 12345, currency: "USD" });

    // No cascade from spaces: the group goes only once its metrics have gone (deleteGroup).
    expect(() => db.prepare("DELETE FROM spaces WHERE id = 'family'").run()).toThrow(/FOREIGN KEY/);
    expect(all(db, "SELECT count(*) AS n FROM metrics WHERE space_id = 'family'")).toEqual([{ n: 1 }]);

    db.prepare("DELETE FROM metrics WHERE space_id = 'p-lin' AND id = 'k-sleep00001'").run();
    expect(all(db, "SELECT space_id, id FROM entries")).toEqual([{ space_id: "family", id: "e-0000000003" }]);
    db.prepare("DELETE FROM metrics WHERE space_id = 'family'").run();
    db.prepare("DELETE FROM spaces WHERE id = 'family'").run();
    expect(all(db, "SELECT count(*) AS n FROM entries")).toEqual([{ n: 0 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("reads a metric's days by the index entries_by_day", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    const plan = all(
      db,
      `EXPLAIN QUERY PLAN SELECT day, sum(value) FROM entries
        WHERE space_id = 'p-lin' AND metric_id = 'k-sleep00001' AND day BETWEEN '2021-12-01' AND '2026-12-01' GROUP BY day`,
    ).map((row) => String(row["detail"]));
    expect(plan.some((detail) => detail.includes("USING INDEX entries_by_day") || detail.includes("USING COVERING INDEX entries_by_day"))).toBe(true);
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = serverAt12();
    migrate(db, upTo(13));
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(13));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(12))).toThrow(/newer build/);
  });
});

describe("migration 14 on a server at migration 13", () => {
  /** At migration 13, with Lin's sleep and a Family account holding one entry of Lin's. */
  function serverAt13(): Db {
    const db = serverAt12();
    migrate(db, upTo(13));
    addMetric(db);
    addMetric(db, { space_id: "family", id: "k-account001", created_by: "u-sam", kind: "balance", daily: "last", currency: "USD" });
    addEntry(db, { space_id: "family", id: "e-0000000001", metric_id: "k-account001", created_by: "u-lin", value: 12_345, currency: "USD" });
    return db;
  }

  it("gives every metric no type and its members as audience, adds its tables empty and spaces no rate, and changes nothing else", () => {
    const db = serverAt13();
    const before = Object.fromEntries(["users", "space_members", "entries"].map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    const metrics = all(db, "SELECT * FROM metrics ORDER BY rowid");
    const spaces = all(db, "SELECT * FROM spaces ORDER BY rowid");
    expect(migrate(db, upTo(14)).map((migration) => migration.id)).toEqual([14]);
    for (const [table, rows] of Object.entries(before)) expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(rows);
    expect(all(db, "SELECT * FROM metrics ORDER BY rowid")).toEqual(metrics.map((row) => ({ ...row, account: null, seen_by: "members" })));
    expect(all(db, "SELECT * FROM spaces ORDER BY rowid")).toEqual(spaces.map((row) => ({ ...row, cny_per_usd: null })));
    for (const table of ["metric_people", "budgets", "moves"]) expect(all(db, `SELECT count(*) AS n FROM ${table}`), table).toEqual([{ n: 0 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  });

  it("keeps what each new column allows, and refuses the rest", () => {
    const db = serverAt13();
    migrate(db, upTo(14));
    const setMetric = (column: string, value: unknown) => db.prepare(`UPDATE metrics SET ${column} = ? WHERE id = 'k-account001'`).run(value);
    const setRate = (value: unknown) => db.prepare("UPDATE spaces SET cny_per_usd = ? WHERE id = 'family'").run(value);
    for (const value of ["cash", "checking", "savings", "credit", "investment", "loan", "other", null]) expect(() => setMetric("account", value), String(value)).not.toThrow();
    for (const value of ["members", "owners", "listed"]) expect(() => setMetric("seen_by", value), value).not.toThrow();
    for (const value of [0.01, 7.2, 1000, null]) expect(() => setRate(value), String(value)).not.toThrow();
    for (const value of ["wallet", "", 3]) expect(() => setMetric("account", value), String(value)).toThrow(refused);
    for (const value of ["everyone", null]) expect(() => setMetric("seen_by", value), String(value)).toThrow(refused);
    for (const value of [0, 0.009, 1000.01, "seven"]) expect(() => setRate(value), String(value)).toThrow(refused);
  });

  it("names a member on a group's metric until they leave or it goes, and keeps budgets and moves with their metric and space", () => {
    const db = serverAt13();
    migrate(db, upTo(14));
    const person = db.prepare("INSERT INTO metric_people (space_id, metric_id, user_id, may_log, created_by, created_at) VALUES ('family', ?, ?, ?, 'u-sam', ?)");
    person.run("k-account001", "u-lin", 1, T0);
    // Someone not in the group, a metric not there, and a may_log that is not a switch, are refused.
    expect(() => person.run("k-account001", "u-kim", 0, T0)).toThrow(/FOREIGN KEY/);
    expect(() => person.run("k-nothing0001", "u-sam", 0, T0)).toThrow(/FOREIGN KEY/);
    expect(() => db.prepare("UPDATE metric_people SET may_log = 2").run()).toThrow(refused);
    const budget = db.prepare("INSERT INTO budgets (space_id, metric_id, category, amount, currency, created_by, updated_at) VALUES ('family', 'k-account001', ?, ?, ?, 'u-sam', ?)");
    budget.run("food", 30_000, "USD", T0);
    for (const [category, amount, currency] of [["", 1, "USD"], ["x".repeat(41), 1, "USD"], ["rent", -1, "USD"], ["rent", 1, "US"]] as const) {
      expect(() => budget.run(category, amount, currency, T0), `${category} ${amount} ${currency}`).toThrow(refused);
    }
    const move = db.prepare("INSERT INTO moves (space_id, source_app_id, what, created_by, counts, moved_at) VALUES ('family', ?, ?, 'u-sam', ?, ?)");
    move.run("m-money01", "money", '{"accounts":1}', T0);
    expect(() => move.run("m-money02", "grocery", "{}", T0)).toThrow(refused);
    expect(() => move.run("m-money03", "money", "not json", T0)).toThrow(refused);

    // Leaving the group takes Lin off the metric; her entry stays with the group.
    db.prepare("DELETE FROM space_members WHERE space_id = 'family' AND user_id = 'u-lin'").run();
    expect(all(db, "SELECT * FROM metric_people")).toEqual([]);
    expect(all(db, "SELECT id FROM entries WHERE space_id = 'family'")).toEqual([{ id: "e-0000000001" }]);
    // Deleting the metric takes its budgets; deleting the space, once its metrics are gone, what moves did there.
    db.prepare("DELETE FROM metrics WHERE space_id = 'family'").run();
    expect(all(db, "SELECT * FROM budgets")).toEqual([]);
    expect(all(db, "SELECT count(*) AS n FROM moves")).toEqual([{ n: 1 }]);
    db.prepare("DELETE FROM spaces WHERE id = 'family'").run();
    expect(all(db, "SELECT * FROM moves")).toEqual([]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = serverAt13();
    migrate(db, upTo(14));
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(14));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(13))).toThrow(/newer build/);
  });
});

describe("migration 16 on a server at migration 15", () => {
  /** At migration 15, with Lin's sleep: nothing held, so 15 moved nothing. */
  function serverAt15(): Db {
    const db = serverAt12();
    migrate(db, upTo(15));
    addMetric(db);
    return db;
  }

  /** Turns GitHub Trending on in a space, as its person. */
  const turnOn = (db: Db, spaceId: string, userId: string) =>
    db.prepare("INSERT INTO github_spaces (space_id, created_by, created_at) VALUES (?, ?, ?)").run(spaceId, userId, T0);

  it("adds GitHub Trending's four tables empty, and changes nothing else", () => {
    const db = serverAt15();
    const before = Object.fromEntries(["users", "spaces", "space_members", "metrics"].map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    expect(migrate(db, upTo(16)).map((migration) => migration.id)).toEqual([16]);
    for (const [table, rows] of Object.entries(before)) expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(rows);
    for (const table of ["github_spaces", "github_repos", "github_hidden", "github_prefs"]) expect(all(db, `SELECT count(*) AS n FROM ${table}`), table).toEqual([{ n: 0 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("keeps GitHub Trending in a person's own space, never a group's, and never moves it out", () => {
    const db = serverAt15();
    migrate(db, upTo(16));
    turnOn(db, "p-lin", "u-lin");
    expect(all(db, "SELECT space_id, languages, off_at, done, total, ok FROM github_spaces")).toEqual([
      { space_id: "p-lin", languages: "[]", off_at: null, done: 0, total: 0, ok: null },
    ]);
    expect(() => turnOn(db, "family", "u-sam")).toThrow(/personal spaces alone/);
    expect(() => db.prepare("UPDATE github_spaces SET space_id = 'p-sam' WHERE space_id = 'p-lin'").run()).toThrow(/keeps its space/);
    expect(() => db.prepare("UPDATE github_spaces SET space_id = 'family' WHERE space_id = 'p-lin'").run()).toThrow(/keeps its space/);
  });

  it("keeps what each column allows, and refuses the rest", () => {
    const db = serverAt15();
    migrate(db, upTo(16));
    turnOn(db, "p-lin", "u-lin");
    const set = (column: string, value: unknown) => db.prepare(`UPDATE github_spaces SET ${column} = ? WHERE space_id = 'p-lin'`).run(value);
    for (const languages of ["[]", '["rust"]', JSON.stringify(Array.from({ length: 10 }, (_, n) => `l${n}`))]) expect(() => set("languages", languages), languages).not.toThrow();
    for (const languages of ["not json", JSON.stringify(Array.from({ length: 11 }, (_, n) => `l${n}`))]) expect(() => set("languages", languages), languages).toThrow(refused);
    expect(() => db.prepare("UPDATE github_spaces SET total = 9, done = 3, ok = NULL WHERE space_id = 'p-lin'").run()).not.toThrow();
    expect(() => db.prepare("UPDATE github_spaces SET done = 10 WHERE space_id = 'p-lin'").run()).toThrow(refused);
    for (const value of [2, -1]) expect(() => set("ok", value), String(value)).toThrow(refused);
    expect(() => set("error", "x".repeat(201))).toThrow(refused);

    const repo = db.prepare(
      `INSERT INTO github_repos (space_id, range, language, position, github_id, full_name, description, repo_language, stars, forks, repo_created_at, created_by)
       VALUES ('p-lin', @range, @language, @position, @githubId, @fullName, @description, NULL, @stars, 0, @at, 'u-lin')`,
    );
    const good = { range: "week", language: "", position: 1, githubId: 9001, fullName: "sample-org/quill", description: null, stars: 10, at: T0 };
    repo.run(good);
    repo.run({ ...good, language: "typescript", position: 25, description: "d".repeat(350) });
    for (const bad of [
      { range: "today" },
      { position: 0 },
      { position: 26 },
      { githubId: 0 },
      { fullName: "ab" },
      { fullName: "x".repeat(141) },
      { description: "d".repeat(351) },
      { stars: -1 },
      { language: "x".repeat(17) },
    ]) {
      expect(() => repo.run({ ...good, position: 2, ...bad }), JSON.stringify(bad)).toThrow(refused);
    }
    const hide = db.prepare("INSERT INTO github_hidden (space_id, github_id, full_name, created_by, created_at) VALUES ('p-lin', ?, ?, 'u-lin', ?)");
    hide.run(9001, "sample-org/quill", T0);
    expect(() => hide.run(9001, "sample-org/quill", T0)).toThrow(/UNIQUE|PRIMARY KEY/);
    expect(() => hide.run(-1, "sample-org/quill", T0)).toThrow(refused);
    const prefs = db.prepare("INSERT INTO github_prefs (space_id, created_by, range, hide_descriptions) VALUES ('p-lin', ?, ?, ?)");
    expect(() => prefs.run("u-lin", "yesterday", 0)).toThrow(refused);
    expect(() => prefs.run("u-lin", "day", 2)).toThrow(refused);
    // Only the space's own people keep a range there.
    expect(() => prefs.run("u-sam", "day", 0)).toThrow(/FOREIGN KEY/);
    prefs.run("u-lin", "day", 1);
    // Lists, the Hide list and ranges need GitHub Trending turned on in their space.
    expect(() =>
      db.prepare("INSERT INTO github_hidden (space_id, github_id, full_name, created_by, created_at) VALUES ('p-sam', 1, 'a/b', 'u-sam', ?)").run(T0),
    ).toThrow(/FOREIGN KEY/);
  });

  it("deletes the lists, the Hide list and the ranges with their GitHub Trending, and it with its space", () => {
    const db = serverAt15();
    migrate(db, upTo(16));
    turnOn(db, "p-sam", "u-sam");
    db.prepare("INSERT INTO github_hidden (space_id, github_id, full_name, created_by, created_at) VALUES ('p-sam', 1, 'a/b', 'u-sam', ?)").run(T0);
    db.prepare("INSERT INTO github_prefs (space_id, created_by) VALUES ('p-sam', 'u-sam')").run();
    db.prepare(
      "INSERT INTO github_repos (space_id, range, language, position, github_id, full_name, stars, forks, repo_created_at, created_by) VALUES ('p-sam', 'day', '', 1, 2, 'c/d', 0, 0, ?, 'u-sam')",
    ).run(T0);
    db.prepare("DELETE FROM github_spaces WHERE space_id = 'p-sam'").run();
    for (const table of ["github_repos", "github_hidden", "github_prefs"]) expect(all(db, `SELECT count(*) AS n FROM ${table}`), table).toEqual([{ n: 0 }]);
    turnOn(db, "p-sam", "u-sam");
    db.prepare("DELETE FROM spaces WHERE id = 'p-sam'").run();
    expect(all(db, "SELECT count(*) AS n FROM github_spaces")).toEqual([{ n: 0 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = serverAt15();
    migrate(db, upTo(16));
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(16));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(15))).toThrow(/newer build/);
  });
});

describe("migration 19 on a server at migration 18", () => {
  /** At migration 18, with Lin's sleep and Sam's steps. */
  function serverAt18(): Db {
    const db = serverAt12();
    migrate(db, upTo(18));
    addMetric(db);
    addMetric(db, { space_id: "p-sam", id: "k-steps00001", created_by: "u-sam", kind: "steps" });
    return db;
  }

  /** Puts a run of rest days in a space: Lin's, for every metric, on 4 and 5 December, unless told otherwise. */
  const rest = (db: Db, values: Record<string, unknown> = {}) => {
    const row = { space_id: "p-lin", id: "r-0000000001", created_by: "u-lin", metric_id: null, from_day: "2026-12-04", to_day: "2026-12-05", reason: null, created_at: T0, ...values };
    const columns = Object.keys(row);
    db.prepare(`INSERT INTO rest_days (${columns.join(", ")}) VALUES (${columns.map((column) => `@${column}`).join(", ")})`).run(row);
  };

  it("adds rest_days, empty, and changes nothing else", () => {
    const db = serverAt18();
    const before = Object.fromEntries(["users", "spaces", "space_members", "metrics", "entries"].map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    expect(migrate(db, upTo(19)).map((migration) => migration.id)).toEqual([19]);
    for (const [table, rows] of Object.entries(before)) expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(rows);
    expect(all(db, "SELECT count(*) AS n FROM rest_days")).toEqual([{ n: 0 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("keeps a person's rest days in their own space, never a group's or anyone else's, and never moves them", () => {
    const db = serverAt18();
    migrate(db, upTo(19));
    rest(db);
    rest(db, { id: "r-0000000002", metric_id: "k-sleep00001", reason: "ill" });
    expect(all(db, "SELECT space_id, id, created_by, metric_id, from_day, to_day, reason FROM rest_days ORDER BY id")).toEqual([
      { space_id: "p-lin", id: "r-0000000001", created_by: "u-lin", metric_id: null, from_day: "2026-12-04", to_day: "2026-12-05", reason: null },
      { space_id: "p-lin", id: "r-0000000002", created_by: "u-lin", metric_id: "k-sleep00001", from_day: "2026-12-04", to_day: "2026-12-05", reason: "ill" },
    ]);
    // Not in a group, by its owner or a member, nor in someone else's own space.
    for (const values of [
      { space_id: "family", created_by: "u-sam" },
      { space_id: "family", created_by: "u-lin" },
      { space_id: "p-sam", created_by: "u-lin" },
      { space_id: "p-lin", created_by: "u-sam" },
    ]) {
      expect(() => rest(db, { id: "r-0000000003", ...values }), JSON.stringify(values)).toThrow(/own space alone/);
    }
    for (const change of ["space_id = 'p-sam'", "space_id = 'family'", "created_by = 'u-sam'"]) {
      expect(() => db.prepare(`UPDATE rest_days SET ${change} WHERE id = 'r-0000000001'`).run(), change).toThrow(/keep their space/);
    }
    db.prepare("UPDATE rest_days SET to_day = '2026-12-06', reason = 'travel' WHERE id = 'r-0000000001'").run();
    expect(all(db, "SELECT to_day, reason FROM rest_days WHERE id = 'r-0000000001'")).toEqual([{ to_day: "2026-12-06", reason: "travel" }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("keeps what each column allows, and refuses the rest", () => {
    const db = serverAt18();
    migrate(db, upTo(19));
    let n = 10;
    const next = (values: Record<string, unknown>) => {
      n += 1;
      rest(db, { id: `r-00000000${n}`, ...values });
    };
    for (const values of [{ to_day: "2026-12-04" }, { reason: "ill" }, { reason: "travel" }, { from_day: "2024-02-29", to_day: "2025-02-28" }, { metric_id: "k-sleep00001" }]) {
      expect(() => next(values), JSON.stringify(values)).not.toThrow();
    }
    for (const values of [
      { from_day: "2026-02-30" },
      { from_day: "2026-12-4" },
      { to_day: "2026-12-03" },
      { to_day: "2026-13-01" },
      { reason: "" },
      { reason: "x".repeat(17) },
      { from_day: 20261204 },
    ]) {
      expect(() => next(values), JSON.stringify(values)).toThrow(refused);
    }
    // A metric of its own space alone, and one that is there.
    expect(() => next({ metric_id: "k-steps00001" })).toThrow(/FOREIGN KEY/);
    expect(() => next({ metric_id: "k-nothing001" })).toThrow(/FOREIGN KEY/);
    expect(() => rest(db, { id: "r-0000000011" })).toThrow(/UNIQUE|PRIMARY KEY/);
  });

  it("deletes the rest days set for a metric with it, and keeps those for every metric", () => {
    const db = serverAt18();
    migrate(db, upTo(19));
    rest(db);
    rest(db, { id: "r-0000000002", metric_id: "k-sleep00001" });
    db.prepare("DELETE FROM metrics WHERE space_id = 'p-lin' AND id = 'k-sleep00001'").run();
    expect(all(db, "SELECT id, metric_id FROM rest_days")).toEqual([{ id: "r-0000000001", metric_id: null }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = serverAt18();
    migrate(db, upTo(19));
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(19));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(18))).toThrow(/newer build/);
  });
});

describe("migration 20 on a server at migration 19", () => {
  const T1 = "2026-11-02T08:00:00.000Z";
  const T2 = "2026-11-03T09:30:00.123Z";
  const T3 = "2026-11-04T00:00:00.000Z";
  const allowed = /open metric of its person's own space, of a kind that adds up, in a group/;

  const addUser = (db: Db, id: string, name: string) =>
    db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES (?, ?, ?, 'en', 'system', ?)").run(id, `${name.toLowerCase()}@example.com`, name, T0);
  const join = (db: Db, spaceId: string, userId: string, role: string, at: string) =>
    db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)").run(spaceId, userId, role, at);
  const joined = (db: Db, spaceId: string, userId: string) =>
    db.prepare("SELECT created_at FROM space_members WHERE space_id = ? AND user_id = ?").pluck().get(spaceId, userId);

  /**
   * At migration 19: Lin's sleep and steps, with an entry, Sam's steps and
   * Kim's, in their own spaces; the group Family, Sam's, with Lin in it; and
   * the group Flat, Lin's, with Kim in it.
   */
  function serverAt19(): Db {
    const db = serverAt12();
    migrate(db, upTo(19));
    addUser(db, "u-kim", "Kim");
    const space = db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)");
    space.run("p-kim", "personal", "", "u-kim", T0);
    space.run("flat", "group", "Flat", "u-lin", T0);
    join(db, "p-kim", "u-kim", "owner", T0);
    join(db, "flat", "u-lin", "owner", T0);
    join(db, "flat", "u-kim", "member", T0);
    addMetric(db);
    addMetric(db, { id: "k-steps00001", kind: "steps" });
    addMetric(db, { space_id: "p-sam", id: "k-steps00002", created_by: "u-sam", kind: "steps" });
    addMetric(db, { space_id: "p-kim", id: "k-steps00003", created_by: "u-kim", kind: "steps" });
    addEntry(db, { metric_id: "k-steps00001", value: 8000 });
    return db;
  }

  /** Puts a metric on a leaderboard: Lin's steps on Family's, confirmed at T1, unless told otherwise. */
  const place = (db: Db, values: Record<string, unknown> = {}) => {
    const row = {
      space_id: "family",
      created_by: "u-lin",
      kind: "steps",
      source_space_id: "p-lin",
      metric_id: "k-steps00001",
      today: 0,
      confirmed_at: T1,
      created_at: T1,
      ...values,
    };
    const columns = Object.keys(row);
    db.prepare(`INSERT INTO leaderboard_metrics (${columns.join(", ")}) VALUES (${columns.map((column) => `@${column}`).join(", ")})`).run(row);
  };
  const sams = { created_by: "u-sam", source_space_id: "p-sam", metric_id: "k-steps00002" };
  const kims = { space_id: "flat", created_by: "u-kim", source_space_id: "p-kim", metric_id: "k-steps00003" };
  const places = (db: Db) =>
    all(db, "SELECT space_id, created_by, kind, metric_id FROM leaderboard_metrics ORDER BY space_id, created_by, kind").map((row) => Object.values(row).join(" "));

  it("hides nobody already there, adds leaderboard_metrics, empty, and changes nothing else", () => {
    const db = serverAt19();
    const tables = ["spaces", "space_members", "metrics", "entries", "rest_days"];
    const users = all(db, "SELECT * FROM users ORDER BY id");
    const before = Object.fromEntries(tables.map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    expect(migrate(db, upTo(20)).map((migration) => migration.id)).toEqual([20]);
    expect(all(db, "SELECT * FROM users ORDER BY id")).toEqual(users.map((row) => ({ ...row, leaderboards_hidden: 0 })));
    for (const [table, rows] of Object.entries(before)) expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(rows);
    expect(all(db, "SELECT count(*) AS n FROM leaderboard_metrics")).toEqual([{ n: 0 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  });

  it("keeps whether a person is hidden from every leaderboard to a switch, off for a person written without it", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    const set = (value: unknown) => db.prepare("UPDATE users SET leaderboards_hidden = ? WHERE id = 'u-lin'").run(value);
    for (const value of [1, 0]) expect(() => set(value), String(value)).not.toThrow();
    for (const value of [2, -1, "yes", null]) expect(() => set(value), String(value)).toThrow(refused);
    addUser(db, "u-noa", "Noa");
    expect(all(db, "SELECT id, leaderboards_hidden FROM users ORDER BY id")).toEqual(
      ["u-kim", "u-lin", "u-noa", "u-sam"].map((id) => ({ id, leaderboards_hidden: 0 })),
    );
  });

  it("keeps a place to an open metric of its person's own space, of a kind that adds up, in a group they are in, one of each kind", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    // Lin's steps on both of her groups' leaderboards, beside Sam's and Kim's.
    place(db);
    place(db, { space_id: "flat" });
    place(db, sams);
    place(db, kims);
    expect(all(db, "SELECT today, confirmed_at, created_at FROM leaderboard_metrics WHERE space_id = 'family' AND created_by = 'u-lin'")).toEqual([
      { today: 0, confirmed_at: T1, created_at: T1 },
    ]);

    // Every kind that goes on a leaderboard, each beside the others.
    const kinds = ["distance", "exercise", "workout", "mindful_minutes", "focus", "study"];
    kinds.forEach((kind, index) => {
      addMetric(db, { space_id: "p-kim", id: `k-kind00000${index}`, created_by: "u-kim", kind });
      expect(() => place(db, { ...kims, kind, metric_id: `k-kind00000${index}` }), kind).not.toThrow();
    });
    expect(places(db)).toHaveLength(10);

    // No other kind, whatever its metric: what is averaged, weighed, felt or owned compares nobody. Nor a kind spelt another way.
    const others = ["sleep", "weight", "mood", "active_energy", "resting_heart_rate", "heart_rate_variability", "own", "balance", "spending", "income", "Steps", "steps "];
    others.forEach((kind, index) => {
      addMetric(db, { id: `k-other0000${String(index).padStart(2, "0")}`, kind });
      expect(() => place(db, { space_id: "flat", kind, metric_id: `k-other0000${String(index).padStart(2, "0")}` }), kind).toThrow(allowed);
    });

    addMetric(db, { id: "k-steps00004", kind: "steps" });
    addMetric(db, { id: "k-steps00005", kind: "steps", daily: "last" });
    addMetric(db, { id: "k-steps00006", kind: "steps", daily: "mean" });
    addMetric(db, { id: "k-steps00007", kind: "steps", archived_at: T1 });
    addMetric(db, { id: "k-walk000001", kind: "distance" });
    for (const [why, values] of Object.entries({
      "a kind that is not its metric's": { space_id: "flat", kind: "distance" },
      "a metric whose day is its last value": { space_id: "flat", kind: "steps", metric_id: "k-steps00005" },
      "a metric whose day is a mean": { space_id: "flat", kind: "steps", metric_id: "k-steps00006" },
      "an archived metric": { space_id: "flat", kind: "steps", metric_id: "k-steps00007" },
      "a metric that is not there": { kind: "distance", metric_id: "k-nothing001" },
      "someone else's metric": { kind: "distance", source_space_id: "p-sam", metric_id: "k-steps00002" },
      "someone else's metric, as theirs": { created_by: "u-lin", kind: "distance", source_space_id: "p-kim", metric_id: "k-kind000000" },
      "a place in their own space": { space_id: "p-lin", kind: "distance", metric_id: "k-walk000001" },
      "a place in someone else's own space": { space_id: "p-sam", kind: "distance", metric_id: "k-walk000001" },
    })) {
      expect(() => place(db, values), why).toThrow(allowed);
    }

    // The keys say the rest: a member of the group, and one metric of each kind.
    expect(() => place(db, { ...kims, space_id: "family" }), "someone not in the group").toThrow(/FOREIGN KEY/);
    expect(() => place(db, { space_id: "nowhere", kind: "distance", metric_id: "k-walk000001" }), "a group that is not there").toThrow(allowed);
    expect(() => place(db, { metric_id: "k-steps00004" }), "a second metric of one kind").toThrow(/UNIQUE|PRIMARY KEY/);
    expect(() => place(db), "the same metric again").toThrow(/UNIQUE|PRIMARY KEY/);

    for (const values of [{ today: 2 }, { today: "yes" }, { today: null }, { confirmed_at: null }, { created_at: null }]) {
      expect(() => place(db, { kind: "distance", metric_id: "k-walk000001", ...values }), JSON.stringify(values)).toThrow(refused);
    }
    expect(() => place(db, { kind: "distance", metric_id: "k-walk000001", today: 1 })).not.toThrow();
    expect(places(db)).toHaveLength(11);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("takes a place from a group's own metric even where a group could keep one of its kind", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    // Only a trigger keeps steps out of a group (migration 13). Without it, a group's steps still go on no leaderboard,
    // though the group is its creator's and they are in it: a place is of a person's own space.
    db.exec("DROP TRIGGER metrics_in_a_group");
    addMetric(db, { space_id: "family", id: "k-steps00008", created_by: "u-sam", kind: "steps" });
    expect(() => place(db, { created_by: "u-sam", source_space_id: "family", metric_id: "k-steps00008" })).toThrow(allowed);
    expect(() => place(db, { space_id: "flat", created_by: "u-lin", source_space_id: "family", metric_id: "k-steps00008" })).toThrow(allowed);
    expect(places(db)).toEqual([]);
  });

  it("never moves a place: its tick and when it was confirmed change, and nothing else", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    addMetric(db, { id: "k-steps00004", kind: "steps" });
    addMetric(db, { id: "k-walk000001", kind: "distance" });
    place(db);
    const change = (set: string) => db.prepare(`UPDATE leaderboard_metrics SET ${set} WHERE space_id = 'family' AND created_by = 'u-lin'`).run();
    for (const set of [
      "space_id = 'flat'",
      "created_by = 'u-sam'",
      "kind = 'distance'",
      "kind = 'distance', metric_id = 'k-walk000001'",
      "source_space_id = 'p-sam'",
      "source_space_id = 'p-sam', metric_id = 'k-steps00002'",
      "metric_id = 'k-steps00004'",
    ]) {
      expect(() => change(set), set).toThrow(/taken off a leaderboard and put on again, never moved/);
    }
    // Written again as it is, it passes.
    expect(() => change("space_id = 'family', created_by = 'u-lin', kind = 'steps', source_space_id = 'p-lin', metric_id = 'k-steps00001'")).not.toThrow();
    change(`today = 1, confirmed_at = '${T2}'`);
    expect(all(db, "SELECT * FROM leaderboard_metrics")).toEqual([
      { space_id: "family", created_by: "u-lin", kind: "steps", source_space_id: "p-lin", metric_id: "k-steps00001", today: 1, confirmed_at: T2, created_at: T1 },
    ]);
    // And its metric keeps its kind and how its day adds up, as before (migration 13): written as they are, they pass.
    const metric = (set: string) => db.prepare(`UPDATE metrics SET ${set} WHERE space_id = 'p-lin' AND id = 'k-steps00001'`).run();
    for (const set of ["kind = 'sleep'", "daily = 'mean'", "space_id = 'p-sam'"]) expect(() => metric(set), set).toThrow(/keeps its space, its kind and how its day adds up/);
    expect(() => metric("space_id = 'p-lin', kind = 'steps', daily = 'sum', name = 'Walks'")).not.toThrow();
    expect(places(db)).toEqual(["family u-lin steps k-steps00001"]);
  });

  it("takes a metric off every leaderboard when it is archived, and for no other change to it", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    place(db);
    place(db, { space_id: "flat" });
    place(db, sams);
    place(db, kims);
    const lins = (set: string) => db.prepare(`UPDATE metrics SET ${set} WHERE space_id = 'p-lin' AND id = 'k-steps00001'`).run();

    // A change that names archived_at and leaves it empty, as every change of a metric's does, takes nothing off.
    lins("name = 'Walks', target = 9000, position = 3, archived_at = NULL");
    lins("color = 'green'");
    expect(places(db)).toHaveLength(4);

    lins(`archived_at = '${T2}'`);
    expect(places(db)).toEqual(["family u-sam steps k-steps00002", "flat u-kim steps k-steps00003"]);
    // Opened again, it is on none until its person puts it on again, and then it is.
    lins("archived_at = NULL");
    expect(places(db)).toHaveLength(2);
    expect(() => place(db)).not.toThrow();
    // Its entries stay through all of it.
    expect(all(db, "SELECT count(*) AS n FROM entries WHERE metric_id = 'k-steps00001'")).toEqual([{ n: 1 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("takes a place with its metric, with its person's place in the group, and with the group", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    join(db, "family", "u-kim", "member", T0);
    place(db);
    place(db, { space_id: "flat" });
    place(db, sams);
    place(db, kims);
    place(db, { ...kims, space_id: "family" });
    expect(places(db)).toHaveLength(5);

    // Kim leaves Flat: her place there goes, and the one on Family's stays.
    db.prepare("DELETE FROM space_members WHERE space_id = 'flat' AND user_id = 'u-kim'").run();
    expect(places(db)).toEqual([
      "family u-kim steps k-steps00003",
      "family u-lin steps k-steps00001",
      "family u-sam steps k-steps00002",
      "flat u-lin steps k-steps00001",
    ]);
    // Flat is deleted: its members go with it, and their places there with them.
    db.prepare("DELETE FROM spaces WHERE id = 'flat'").run();
    expect(places(db)).toEqual(["family u-kim steps k-steps00003", "family u-lin steps k-steps00001", "family u-sam steps k-steps00002"]);
    // Lin deletes her steps: the place goes with the metric and its entries.
    db.prepare("DELETE FROM metrics WHERE space_id = 'p-lin' AND id = 'k-steps00001'").run();
    expect(places(db)).toEqual(["family u-kim steps k-steps00003", "family u-sam steps k-steps00002"]);
    expect(all(db, "SELECT count(*) AS n FROM entries")).toEqual([{ n: 0 }]);
    // Nobody else's metric, and nothing else of the group's, went with any of it.
    expect(all(db, "SELECT space_id, id FROM metrics ORDER BY space_id, id")).toEqual([
      { space_id: "p-kim", id: "k-steps00003" },
      { space_id: "p-lin", id: "k-sleep00001" },
      { space_id: "p-sam", id: "k-steps00002" },
    ]);
    expect(all(db, "SELECT user_id FROM space_members WHERE space_id = 'family' ORDER BY user_id")).toEqual([{ user_id: "u-kim" }, { user_id: "u-lin" }, { user_id: "u-sam" }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("has whoever joins a group join after every place on its leaderboard was confirmed, whatever the clock says", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    for (const [id, name] of [["u-noa", "Noa"], ["u-ana", "Ana"], ["u-ben", "Ben"], ["u-eve", "Eve"]] as const) addUser(db, id, name);

    // No place on it yet: a group takes whoever joins at the time given, as before.
    join(db, "family", "u-noa", "member", T0);
    expect(joined(db, "family", "u-noa")).toBe(T0);

    place(db);
    place(db, { ...sams, confirmed_at: T2 });
    // In the very millisecond the latest place was confirmed: a millisecond after it.
    join(db, "family", "u-kim", "member", T2);
    expect(joined(db, "family", "u-kim")).toBe("2026-11-03T09:30:00.124Z");
    // With the clock set back, before either: after both all the same.
    join(db, "family", "u-ana", "owner", T0);
    expect(joined(db, "family", "u-ana")).toBe("2026-11-03T09:30:00.124Z");
    // Between the two: after the later.
    join(db, "family", "u-ben", "member", "2026-11-02T12:00:00.000Z");
    expect(joined(db, "family", "u-ben")).toBe("2026-11-03T09:30:00.124Z");
    // Later than both: when they joined.
    join(db, "family", "u-eve", "member", T3);
    expect(joined(db, "family", "u-eve")).toBe(T3);
    // So each place is seen by those in the group when it was confirmed, and by nobody who joined since.
    expect(
      all(
        db,
        `SELECT l.created_by AS place, group_concat(m.user_id, ' ' ORDER BY m.user_id) AS seen FROM leaderboard_metrics l
           JOIN space_members m ON m.space_id = l.space_id AND m.created_at <= l.confirmed_at AND m.user_id <> l.created_by
          GROUP BY l.created_by ORDER BY l.created_by`,
      ),
    ).toEqual([
      { place: "u-lin", seen: "u-noa u-sam" },
      { place: "u-sam", seen: "u-lin u-noa" },
    ]);
    // Nobody already there moved, and another space's places move nobody: Flat has none.
    expect(joined(db, "family", "u-sam")).toBe(T0);
    expect(joined(db, "family", "u-lin")).toBe(T0);
    join(db, "flat", "u-noa", "member", T0);
    expect(joined(db, "flat", "u-noa")).toBe(T0);

    // The last millisecond of a year is followed by the first of the next, written as every time here is.
    place(db, { space_id: "flat", confirmed_at: "2026-12-31T23:59:59.999Z" });
    join(db, "flat", "u-ana", "member", "2026-12-31T23:59:59.999Z");
    expect(joined(db, "flat", "u-ana")).toBe("2027-01-01T00:00:00.000Z");
    expect(new Date(String(joined(db, "flat", "u-ana"))).toISOString()).toBe(joined(db, "flat", "u-ana"));
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = serverAt19();
    migrate(db, upTo(20));
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(20));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(19))).toThrow(/newer build/);
  });
});
