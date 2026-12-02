/**
 * Migration 8, the chat's history (docs/chat.md, "The chat"), tested as
 * SQL. It must apply on a copy of real data, where the deploy tries each
 * release first, and the rules below are the ones the database itself
 * keeps, whatever the code above it does. Migration 9's requests to delete
 * rows went with the apps, in migration 11 (db/apps-deleted.test.ts).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDatabase, type Db } from "./database";
import { MIGRATIONS } from "./migrations";

const NOW = "2026-11-01T00:00:00.000Z";
const LATER = "2026-11-02T00:00:00.000Z";

const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...params);
const count = (db: Db, table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const schema = (db: Db) => all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name");
const upTo = (id: number) => MIGRATIONS.filter((migration) => migration.id <= id);
const tables = (db: Db) =>
  (all(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name") as { name: string }[]).map((row) => row.name);

/** What a server of the release before the chat's history holds: two people, a group, a made app with two versions, a model. */
function releaseBefore(db: Db): void {
  const user = db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const space = db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at, assistant) VALUES (?, ?, ?, ?, ?, ?)");
  const member = db.prepare("INSERT INTO space_members (space_id, user_id, role, can_add_apps, created_at) VALUES (?, ?, ?, ?, ?)");
  user.run("u-sam", "sam@example.com", "Sam Example", "en", "dark", NOW);
  user.run("u-lin", "lin@example.com", "Lin Example", "zh", "system", LATER);
  space.run("s-sam", "personal", "", "u-sam", NOW, "edit");
  space.run("s-lin", "personal", "", "u-lin", LATER, "none");
  space.run("family", "group", "Family", "u-sam", NOW, "view");
  member.run("s-sam", "u-sam", "owner", 0, NOW);
  member.run("s-lin", "u-lin", "owner", 0, LATER);
  member.run("family", "u-sam", "owner", 0, NOW);
  member.run("family", "u-lin", "member", 1, LATER);
  const manifest = JSON.stringify({ name: "List", icon: "list", collections: { items: { fields: { name: { type: "text" } } } } });
  db.transaction(() => {
    db.prepare(
      `INSERT INTO made_apps (app_id, space_id, manifest, html, version, created_by, updated_by, created_at, updated_at, template, template_hash)
       VALUES ('m-list', 'family', ?, '<p>v2</p>', 2, 'u-sam', 'u-lin', ?, ?, NULL, NULL)`,
    ).run(manifest, NOW, LATER);
    db.prepare("INSERT INTO space_apps (space_id, app_id, created_by, created_at) VALUES ('family', 'm-list', 'u-sam', ?)").run(NOW);
  })();
  const version = db.prepare(
    "INSERT INTO made_app_versions (app_id, version, manifest, html, note, created_by, created_at) VALUES ('m-list', ?, ?, ?, ?, ?, ?)",
  );
  version.run(1, manifest, "<p>v1</p>", "", "u-sam", NOW);
  version.run(2, manifest, "<p>v2</p>", "Bigger", "u-lin", LATER);
  db.prepare(
    `INSERT INTO app_rows (id, space_id, app_id, collection, data, created_by, updated_by, created_at, updated_at)
     VALUES ('row-1', 'family', 'm-list', 'items', '{"name":"Sample item"}', 'u-lin', 'u-lin', ?, ?)`,
  ).run(LATER, LATER);
  db.prepare(
    "INSERT INTO user_models (user_id, protocol, base_url, model, sealed_key, updated_at) VALUES ('u-sam', 'openai', 'https://api.example.com/v1', 'chat-1', 'v1:sealed', ?)",
  ).run(NOW);
}

function addChat(db: Db, id: string, spaceId: string, userId: string, title = "Plan the week"): void {
  db.prepare("INSERT INTO chats (id, space_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    id,
    spaceId,
    userId,
    title,
    NOW,
    NOW,
  );
}

function addEntry(db: Db, chatId: string, seq: number, spaceId: string, userId: string, kind = "user", data = '{"text":"Hello"}'): void {
  db.prepare("INSERT INTO chat_entries (chat_id, seq, space_id, user_id, kind, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    chatId,
    seq,
    spaceId,
    userId,
    kind,
    data,
    NOW,
  );
}

describe("migration 8 on a database that migration 7 made", () => {
  it("applies with data in place, leaves that data as it was and starts with no conversation", () => {
    const path = join(mkdtempSync(join(tmpdir(), "hearth-migrate-")), "hearth.db");
    let db = openDatabase(path);
    expect(migrate(db, upTo(7)).map((migration) => migration.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    releaseBefore(db);
    const before = Object.fromEntries(tables(db).filter((table) => table !== "migrations").map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    db.close();

    // The release with the chat's history starts on the same file.
    db = openDatabase(path);
    try {
      expect(migrate(db, upTo(8)).map((migration) => migration.id)).toEqual([8]);
      expect(all(db, "SELECT id, name FROM migrations ORDER BY id")).toEqual(upTo(8).map(({ id, name }) => ({ id, name })));
      for (const [table, rows] of Object.entries(before)) {
        expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(rows);
      }
      expect(count(db, "chats")).toBe(0);
      expect(count(db, "chat_entries")).toBe(0);
      expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");

      // The people from before can keep conversations at once.
      addChat(db, "c-1", "family", "u-lin");
      addEntry(db, "c-1", 1, "family", "u-lin");
      expect(count(db, "chat_entries")).toBe(1);
    } finally {
      db.close();
    }
  });

  it("gives the same schema as a new database", () => {
    const fresh = openDatabase(":memory:");
    migrate(fresh);
    const upgraded = openDatabase(":memory:");
    migrate(upgraded, upTo(7));
    releaseBefore(upgraded);
    migrate(upgraded);
    expect(schema(upgraded)).toEqual(schema(fresh));
  });
});

describe("chats and chat_entries", () => {
  /** At migration 10, which releaseBefore's rows are written for: migration 11 drops some of their tables. */
  function world() {
    const db = openDatabase(":memory:");
    migrate(db, upTo(10));
    releaseBefore(db);
    return db;
  }

  it("belong to a person in the space, and to nobody outside it", () => {
    const db = world();
    addChat(db, "c-sam", "family", "u-sam");
    // Lin is not in Sam's personal space, and nobody is on the server as u-kim.
    expect(() => addChat(db, "c-1", "s-sam", "u-lin")).toThrow(/FOREIGN KEY/);
    expect(() => addChat(db, "c-2", "family", "u-kim")).toThrow(/FOREIGN KEY/);
  });

  it("keep an entry only with its own conversation's space and person", () => {
    const db = world();
    addChat(db, "c-sam", "family", "u-sam");
    addEntry(db, "c-sam", 1, "family", "u-sam");
    expect(() => addEntry(db, "c-sam", 2, "family", "u-lin")).toThrow(/FOREIGN KEY/);
    expect(() => addEntry(db, "c-sam", 2, "s-sam", "u-sam")).toThrow(/FOREIGN KEY/);
    expect(() => addEntry(db, "c-none", 1, "family", "u-sam")).toThrow(/FOREIGN KEY/);
    // One entry for each place in the order.
    expect(() => addEntry(db, "c-sam", 1, "family", "u-sam")).toThrow(/UNIQUE/);
  });

  it("accept only the kinds, titles, places and data the contract names", () => {
    const db = world();
    expect(() => addChat(db, "c-1", "family", "u-sam", "")).toThrow(/CHECK/);
    expect(() => addChat(db, "c-1", "family", "u-sam", "x".repeat(201))).toThrow(/CHECK/);
    addChat(db, "c-1", "family", "u-sam", "x".repeat(200));
    expect(() => addEntry(db, "c-1", 0, "family", "u-sam")).toThrow(/CHECK/);
    expect(() => addEntry(db, "c-1", 1, "family", "u-sam", "assistant")).toThrow(/CHECK/);
    expect(() => addEntry(db, "c-1", 1, "family", "u-sam", "user", "not json")).toThrow(/CHECK/);
    for (const [seq, kind] of ["user", "model", "action", "failure"].entries()) addEntry(db, "c-1", seq + 1, "family", "u-sam", kind);
  });

  it("go with their person's place in the space, and with their conversation, and nothing else goes", () => {
    const db = world();
    addChat(db, "c-sam", "family", "u-sam");
    addEntry(db, "c-sam", 1, "family", "u-sam");
    addChat(db, "c-lin", "family", "u-lin");
    addEntry(db, "c-lin", 1, "family", "u-lin");
    addChat(db, "c-lin-own", "s-lin", "u-lin");
    addEntry(db, "c-lin-own", 1, "s-lin", "u-lin");

    db.prepare("DELETE FROM space_members WHERE space_id = 'family' AND user_id = 'u-lin'").run();
    expect(all(db, "SELECT id FROM chats ORDER BY id")).toEqual([{ id: "c-lin-own" }, { id: "c-sam" }]);
    expect(all(db, "SELECT chat_id AS chatId FROM chat_entries ORDER BY chat_id")).toEqual([{ chatId: "c-lin-own" }, { chatId: "c-sam" }]);
    // What Lin wrote in the group's apps stays.
    expect(count(db, "app_rows")).toBe(1);

    db.prepare("DELETE FROM chats WHERE id = 'c-sam'").run();
    expect(all(db, "SELECT chat_id AS chatId FROM chat_entries")).toEqual([{ chatId: "c-lin-own" }]);
  });

  it("can be listed for one person in one space, newest first, through an index", () => {
    const db = world();
    const plan = all(
      db,
      "EXPLAIN QUERY PLAN SELECT id FROM chats WHERE space_id = 'family' AND user_id = 'u-sam' ORDER BY updated_at DESC, id",
    ) as { detail: string }[];
    expect(plan.map((step) => step.detail).join("\n")).toMatch(/USING INDEX chats_of_person/);
  });
});
