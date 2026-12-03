/**
 * Migration 11, `apps-deleted` (docs/quantified.md, "What goes"), on a
 * server at migration 10 with rows in every table: it holds Money's and
 * GitHub Trending's installs untouched, by what each app is, and deletes
 * every other app's data, the chat's action entries and its requests to
 * delete, and the platform's other tables, unexported. Then the server
 * writes the file anew and checkpoints, so that no deleted row's text stays
 * in the file or its log, also of rows written before `secure_delete` was
 * on. Sample data only.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { as, testApp, testConfig } from "../testing";
import { afterMigrating, migrate, openDatabase, type Db } from "./database";
import { APPS_DELETED, MIGRATIONS } from "./migrations";

const T0 = "2026-11-01T00:00:00.000Z";
const T1 = "2026-11-10T00:00:00.000Z";

const upTo = (id: number) => MIGRATIONS.filter((migration) => migration.id <= id);
const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as Record<string, unknown>[];
const tables = (db: Db) => all(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((row) => row["name"]);
const columns = (db: Db, table: string) => all(db, `SELECT name FROM pragma_table_info('${table}')`).map((row) => row["name"]);
const schema = (db: Db) => all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name");

const MONEY = {
  name: { en: "Money", zh: "记账" },
  icon: "wallet",
  collections: {
    accounts: { fields: { name: { type: "text" }, currency: { type: "choice", options: ["USD", "CNY"] } } },
    transactions: { fields: { kind: { type: "choice", options: ["expense", "income", "transfer", "adjust"] }, amount: { type: "number" } } },
  },
};
const TRENDING = {
  name: { en: "GitHub Trending", zh: "GitHub 热门" },
  icon: "trending-up",
  collections: { hidden: { fields: { githubId: { type: "number" }, fullName: { type: "text" } } } },
};
const LIST = { name: { en: "Grocery list", zh: "购物清单" }, icon: "list", collections: { items: { fields: { name: { type: "text" } } } } };
const IDEAS = { name: { en: "Ideas", zh: "想法" }, icon: "lightbulb", collections: { ideas: { fields: { text: { type: "text" } } } } };
const READING = { name: "Reading list", icon: "book-open", collections: { books: { fields: { title: { type: "text" } } } } };
/** A ledger a model made in the chat, in Money's shape: no built-in's and no copy, so it goes. */
const LEDGER = { ...MONEY, name: "Sample ledger" };

/** What migration 11 holds, as held_apps names it. */
const HELD = [
  { space_id: "family", app_id: "m-famcopy001", what: "money", created_by: "u-sam" },
  { space_id: "family", app_id: "trending", what: "trending", created_by: "u-sam" },
  { space_id: "flat", app_id: "m-flatmoney1", what: "money", created_by: "u-sam" },
  { space_id: "s-kim", app_id: "m-kimcopy001", what: "money", created_by: "u-kim" },
  { space_id: "s-lin", app_id: "m-lincopy001", what: "money", created_by: "u-lin" },
  { space_id: "s-lin", app_id: "m-lintrend01", what: "trending", created_by: "u-lin" },
  { space_id: "s-sam", app_id: "m-sammoney01", what: "money", created_by: "u-sam" },
  { space_id: "s-sam", app_id: "m-samtrend01", what: "trending", created_by: "u-sam" },
];

/** The text of each deleted row, found nowhere once the file is written anew. */
const GONE = [
  "GONE-grocery-milk",
  "GONE-grocery-aisles",
  "GONE-ideas-note",
  "GONE-reading-title",
  "GONE-reading-page-v1",
  "GONE-reading-page-v2",
  "GONE-removed-row",
  "GONE-ledger-account",
  "GONE-old-grocery",
  "GONE-job-error",
  "GONE-published-page",
  "GONE-action-name",
  "GONE-confirm-row",
];

/**
 * A server of the release before, at migration 10: Sam, Lin and Kim, their
 * own spaces, the family and Sam's flat, and every kind of install. Rows of
 * a held app carry "HELD-", of a deleted one "GONE-". `groceries` more rows
 * of the family's grocery list, enough to split pages.
 */
function serverAt10(db: Db, groceries = 0): void {
  const user = db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES (?, ?, ?, ?, 'system', ?)");
  user.run("u-sam", "sam@example.com", "Sam", "en", T0);
  user.run("u-lin", "lin@example.com", "Lin", "zh", T0);
  user.run("u-kim", "kim@example.com", "Kim", "en", T0);
  const space = db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at, assistant) VALUES (?, ?, ?, ?, ?, ?)");
  space.run("s-sam", "personal", "", "u-sam", T0, "edit");
  space.run("s-lin", "personal", "", "u-lin", T0, "view");
  space.run("s-kim", "personal", "", "u-kim", T0, "none");
  space.run("family", "group", "Family", "u-sam", T0, "edit");
  space.run("flat", "group", "Flat", "u-sam", T0, "none");
  const member = db.prepare("INSERT INTO space_members (space_id, user_id, role, can_add_apps, created_at) VALUES (?, ?, ?, ?, ?)");
  member.run("s-sam", "u-sam", "owner", 0, T0);
  member.run("s-lin", "u-lin", "owner", 0, T0);
  member.run("s-kim", "u-kim", "owner", 0, T0);
  member.run("family", "u-sam", "owner", 0, T0);
  member.run("family", "u-lin", "member", 1, T1);
  member.run("family", "u-kim", "member", 0, T1);
  member.run("flat", "u-sam", "owner", 0, T0);
  db.prepare("INSERT INTO invitations (email, invited_by, created_at) VALUES ('ana@example.com', 'u-sam', ?)").run(T0);
  db.prepare("INSERT INTO space_invitations (space_id, email, role, can_add_apps, invited_by, created_at) VALUES ('family', 'ana@example.com', 'member', 1, 'u-sam', ?)").run(T0);
  db.prepare("INSERT INTO user_models (user_id, protocol, base_url, model, sealed_key, updated_at) VALUES ('u-sam', 'openai', 'https://api.example.com/v1', 'chat-1', 'v1:sealed', ?)").run(T0);

  const made = (
    appId: string,
    spaceId: string,
    by: string,
    manifest: object,
    options: { template?: string; origin?: string; removed?: boolean; page?: string } = {},
  ) =>
    db.transaction(() => {
      const json = JSON.stringify(manifest);
      const page = options.page ?? `<p>${appId}</p>`;
      db.prepare(
        `INSERT INTO made_apps (app_id, space_id, manifest, html, version, created_by, updated_by, created_at, updated_at,
                                template, template_hash, origin, origin_hash, origin_revision)
         VALUES (?, ?, ?, ?, 2, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      ).run(appId, spaceId, json, page, by, by, T0, T1, options.template ?? null, options.origin ?? null, options.origin ? "hash-p" : null, options.origin ? 1 : null);
      db.prepare("INSERT INTO space_apps (space_id, app_id, member_access, created_by, created_at, removed_at) VALUES (?, ?, 'view', ?, ?, ?)").run(
        spaceId,
        appId,
        by,
        T0,
        options.removed ? T1 : null,
      );
      db.prepare("INSERT INTO made_app_versions (app_id, version, manifest, html, note, created_by, created_at) VALUES (?, 1, ?, ?, '', ?, ?)").run(
        appId,
        json,
        options.page === undefined ? `<p>${appId} v1</p>` : `${options.page} v1`,
        by,
        T0,
      );
    })();
  let rows = 0;
  const row = (spaceId: string, appId: string, collection: string, data: object, by = "u-sam") =>
    db
      .prepare("INSERT INTO app_rows (id, space_id, app_id, collection, data, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(`r-${String(++rows).padStart(4, "0")}`, spaceId, appId, collection, JSON.stringify(data), by, by, T0, T0);
  const setting = (spaceId: string, appId: string, userId: string | null, data: object) =>
    db
      .prepare("INSERT INTO app_settings (space_id, app_id, user_id, data, created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(spaceId, appId, userId, JSON.stringify(data), userId ?? "u-sam", userId ?? "u-sam", T0);
  const exception = (spaceId: string, appId: string, userId: string, level: string) =>
    db.prepare("INSERT INTO app_access (space_id, app_id, user_id, level, created_by, updated_at) VALUES (?, ?, ?, ?, 'u-sam', ?)").run(spaceId, appId, userId, level, T0);
  const publish = (id: string, group: string, by: string, fromSpace: string, fromApp: string, page = "<p>listed</p>") =>
    db
      .prepare(
        `INSERT INTO published_apps (id, space_id, created_by, source_space_id, source_app_id, manifest, html, hash, revision, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '{}', ?, 'hash-p', 1, '', ?, ?)`,
      )
      .run(id, group, by, fromSpace, fromApp, page, T0, T0);

  // Held, by the built-in's template: Sam's Money, changed since, and Lin's GitHub Trending.
  made("m-sammoney01", "s-sam", "u-sam", MONEY, { template: "money" });
  row("s-sam", "m-sammoney01", "accounts", { name: "HELD-sam-checking", currency: "USD" });
  setting("s-sam", "m-sammoney01", null, { base: "CNY", rate: 7.1 });
  made("m-lintrend01", "s-lin", "u-lin", TRENDING, { template: "trending" });
  row("s-lin", "m-lintrend01", "hidden", { githubId: 1, fullName: "HELD-lin-hidden" }, "u-lin");
  setting("s-lin", "m-lintrend01", "u-lin", { range: "week" });
  // Held, an old install keyed "trending" in the family, with no app made for it, and its job's status.
  db.prepare("INSERT INTO space_apps (space_id, app_id, member_access, created_by, created_at) VALUES ('family', 'trending', 'view', 'u-sam', ?)").run(T0);
  row("family", "trending", "hidden", { githubId: 2, fullName: "HELD-family-hidden" });
  setting("family", "trending", null, { languages: ["rust"] });
  exception("family", "trending", "u-lin", "edit");
  db.prepare("INSERT INTO app_jobs (space_id, app_id, job, next_run_at) VALUES ('family', 'trending', 'refresh', ?)").run(T0);
  // Held, copies from the app center: Lin's of Sam's Money; Kim's of Lin's copy, whose listing Lin then took back.
  publish("p-sammoney", "family", "u-sam", "s-sam", "m-sammoney01");
  made("m-lincopy001", "s-lin", "u-lin", MONEY, { origin: "p-sammoney" });
  row("s-lin", "m-lincopy001", "accounts", { name: "HELD-lin-savings", currency: "CNY" }, "u-lin");
  publish("p-lincopy", "family", "u-lin", "s-lin", "m-lincopy001");
  made("m-kimcopy001", "s-kim", "u-kim", MONEY, { origin: "p-lincopy" });
  row("s-kim", "m-kimcopy001", "accounts", { name: "HELD-kim-pocket", currency: "USD" }, "u-kim");
  db.prepare("DELETE FROM published_apps WHERE id = 'p-lincopy'").run();
  // Held, the family's copy of a second Money of Sam's, which Sam then deleted for good, its listing kept.
  made("m-sammoney02", "s-sam", "u-sam", MONEY, { template: "money" });
  publish("p-sammoney2", "family", "u-sam", "s-sam", "m-sammoney02");
  made("m-famcopy001", "family", "u-sam", MONEY, { origin: "p-sammoney2" });
  row("family", "m-famcopy001", "accounts", { name: "HELD-family-fund", currency: "USD" });
  exception("family", "m-famcopy001", "u-kim", "none");
  db.prepare("DELETE FROM space_apps WHERE space_id = 's-sam' AND app_id = 'm-sammoney02'").run();
  // Held, Sam's copy of Lin's GitHub Trending.
  publish("p-lintrend", "family", "u-lin", "s-lin", "m-lintrend01");
  made("m-samtrend01", "s-sam", "u-sam", TRENDING, { origin: "p-lintrend" });
  row("s-sam", "m-samtrend01", "hidden", { githubId: 3, fullName: "HELD-sam-hidden" });
  // Held, the flat's Money, which Sam alone is in.
  made("m-flatmoney1", "flat", "u-sam", MONEY, { template: "money" });
  row("flat", "m-flatmoney1", "accounts", { name: "HELD-flat-bills", currency: "CNY" });
  setting("flat", "m-flatmoney1", null, { base: "CNY" });

  // Deleted: the family's grocery list, with an exception, a switch and a person's settings.
  made("m-grocery01", "family", "u-sam", LIST, { template: "grocery" });
  row("family", "m-grocery01", "items", { name: "GONE-grocery-milk" }, "u-lin");
  for (let n = 0; n < groceries; n++) row("family", "m-grocery01", "items", { name: `GONE-grocery-${String(n).padStart(4, "0")}`, note: "x".repeat(200) }, "u-lin");
  setting("family", "m-grocery01", null, { aisles: ["GONE-grocery-aisles"] });
  setting("family", "m-grocery01", "u-lin", { hideDone: true });
  exception("family", "m-grocery01", "u-lin", "edit");
  db.prepare("INSERT INTO app_prefs (space_id, app_id, user_id, enabled, pinned) VALUES ('family', 'm-grocery01', 'u-lin', 1, 1)").run();
  // Deleted: Lin's Ideas, Kim's reading list made in the chat and published, a removed app, Sam's ledger and an old grocery install.
  made("m-ideas0001", "s-lin", "u-lin", IDEAS, { template: "ideas" });
  row("s-lin", "m-ideas0001", "ideas", { text: "GONE-ideas-note" }, "u-lin");
  made("m-reading01", "s-kim", "u-kim", READING, { page: "<p>GONE-reading-page-v2</p>" });
  db.prepare("UPDATE made_app_versions SET html = '<p>GONE-reading-page-v1</p>' WHERE app_id = 'm-reading01'").run();
  row("s-kim", "m-reading01", "books", { title: "GONE-reading-title" }, "u-kim");
  publish("p-reading", "family", "u-kim", "s-kim", "m-reading01", "<p>GONE-published-page</p>");
  made("m-removed01", "family", "u-sam", READING, { removed: true });
  row("family", "m-removed01", "books", { title: "GONE-removed-row" });
  made("m-ledger001", "s-sam", "u-sam", LEDGER);
  row("s-sam", "m-ledger001", "accounts", { name: "GONE-ledger-account", currency: "USD" });
  db.prepare("INSERT INTO space_apps (space_id, app_id, created_by, created_at) VALUES ('s-sam', 'grocery', 'u-sam', ?)").run(T0);
  row("s-sam", "grocery", "items", { name: "GONE-old-grocery" });
  db.prepare("INSERT INTO app_jobs (space_id, app_id, job, next_run_at, last_error) VALUES ('s-sam', 'grocery', 'refresh', ?, 'GONE-job-error')").run(T0);

  // The chat: what was said stays; the change the model made, and its request to delete, go.
  db.prepare("INSERT INTO chats (id, space_id, user_id, title, created_at, updated_at) VALUES ('c-sam', 'family', 'u-sam', 'Plan the week', ?, ?)").run(T0, T0);
  const entry = db.prepare("INSERT INTO chat_entries (chat_id, seq, space_id, user_id, kind, data, created_at) VALUES ('c-sam', ?, 'family', 'u-sam', ?, ?, ?)");
  entry.run(1, "user", JSON.stringify({ text: "Plan the week" }), T0);
  entry.run(2, "model", JSON.stringify({ text: "Here is a plan." }), T0);
  entry.run(3, "action", JSON.stringify({ action: "row_added", appId: "m-grocery01", appName: "GONE-action-name" }), T0);
  entry.run(4, "failure", JSON.stringify({ failure: "model_failed", detail: "Cut off." }), T0);
  db.prepare(
    `INSERT INTO chat_confirmations (id, chat_id, space_id, user_id, app_id, collection, row_ids, status, created_at)
     VALUES ('confirm-1', 'c-sam', 'family', 'u-sam', 'm-grocery01', 'items', '["GONE-confirm-row"]', 'pending', ?)`,
  ).run(T0);
}

/** The rows of a held app's tables that belong to held installs. */
const heldRows = (db: Db) =>
  Object.fromEntries(
    ["space_apps", "app_rows", "app_settings", "app_access"].map((table) => [
      table,
      all(db, `SELECT * FROM ${table} ORDER BY space_id, app_id, rowid`).filter((row) =>
        HELD.some((held) => held.space_id === row["space_id"] && held.app_id === row["app_id"]),
      ),
    ]),
  );

/** A server at migration 10 in memory, as `serverAt10` fills it. */
function before(): Db {
  const db = openDatabase(":memory:");
  expect(migrate(db, upTo(10)).map((migration) => migration.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  serverAt10(db);
  return db;
}

describe("migration 11 on a server at migration 10", () => {
  it("holds Money's and GitHub Trending's installs by what each app is, and their rows untouched", () => {
    const db = before();
    const kept = heldRows(db);
    expect(migrate(db, upTo(APPS_DELETED)).map((migration) => migration.id)).toEqual([APPS_DELETED]);

    expect(all(db, "SELECT * FROM held_apps ORDER BY space_id, app_id")).toEqual(HELD);
    expect(heldRows(db)).toEqual(kept);
    // Nothing of any other app is left.
    const installs = (table: string) => all(db, `SELECT DISTINCT space_id, app_id FROM ${table} ORDER BY space_id, app_id`);
    const held = HELD.map(({ space_id, app_id }) => ({ space_id, app_id }));
    expect(installs("space_apps")).toEqual(held);
    for (const table of ["app_rows", "app_settings", "app_access"]) {
      for (const install of installs(table)) expect(held, table).toContainEqual(install);
    }
    expect(all(db, "SELECT data FROM app_rows ORDER BY id").map((row) => JSON.parse(row["data"] as string).name ?? JSON.parse(row["data"] as string).fullName)).toEqual([
      "HELD-sam-checking",
      "HELD-lin-hidden",
      "HELD-family-hidden",
      "HELD-lin-savings",
      "HELD-kim-pocket",
      "HELD-family-fund",
      "HELD-sam-hidden",
      "HELD-flat-bills",
    ]);
  });

  it("drops the platform's other tables and the right to add apps, and keeps what was said in the chat", () => {
    const db = before();
    const untouched = ["users", "spaces", "invitations", "user_models", "chats"];
    const was = Object.fromEntries(untouched.map((table) => [table, all(db, `SELECT * FROM ${table} ORDER BY rowid`)]));
    const people = all(db, "SELECT space_id, user_id, role, created_at FROM space_members ORDER BY rowid");
    migrate(db, upTo(APPS_DELETED));

    for (const table of ["made_apps", "made_app_versions", "published_apps", "app_jobs", "app_prefs", "chat_confirmations"]) {
      expect(tables(db), table).not.toContain(table);
    }
    expect(columns(db, "space_members")).not.toContain("can_add_apps");
    expect(columns(db, "space_invitations")).not.toContain("can_add_apps");
    expect(all(db, "SELECT * FROM space_members ORDER BY rowid")).toEqual(people);
    expect(all(db, "SELECT space_id, email, role FROM space_invitations")).toEqual([{ space_id: "family", email: "ana@example.com", role: "member" }]);
    for (const table of untouched) expect(all(db, `SELECT * FROM ${table} ORDER BY rowid`), table).toEqual(was[table]);
    // Every action entry goes; what the person and the model said, and why a turn failed, stay.
    expect(all(db, "SELECT seq, kind, data FROM chat_entries ORDER BY seq")).toEqual([
      { seq: 1, kind: "user", data: JSON.stringify({ text: "Plan the week" }) },
      { seq: 2, kind: "model", data: JSON.stringify({ text: "Here is a plan." }) },
      { seq: 4, kind: "failure", data: JSON.stringify({ failure: "model_failed", detail: "Cut off." }) },
    ]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  });

  it("leaves the schema a new database has, which an older build refuses", () => {
    const db = before();
    migrate(db);
    const fresh = openDatabase(":memory:");
    migrate(fresh);
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(10))).toThrow(/newer build/);
  });

  it("ends, after the later migrations, with each person's own GitHub Trending back, nothing held, and a group deleted with what it holds", async () => {
    const db = before();
    migrate(db);
    const { app, errors } = testApp({ db, config: testConfig() });
    const call = (who: string, path: string, init: RequestInit = {}) =>
      app.request(`http://hearth.example.com${path}`, { ...init, headers: as(who, init.body ? { "content-type": "application/json" } : {}) });
    // Migration 17 moved Lin's and Sam's GitHub Trending into their own spaces, and nothing of the family's; 18 dropped the rest.
    expect(all(db, "SELECT space_id FROM github_spaces ORDER BY space_id")).toEqual([{ space_id: "s-lin" }, { space_id: "s-sam" }]);
    // Their Hide rows here are markers, no owner/name GitHub could have given: skipped, and counted.
    expect(all(db, "SELECT * FROM github_hidden")).toEqual([]);
    expect(all(db, "SELECT space_id, source_app_id, json_extract(counts, '$.skipped') AS skipped FROM moves WHERE what = 'trending' ORDER BY space_id")).toEqual([
      { space_id: "s-lin", source_app_id: "m-lintrend01", skipped: 1 },
      { space_id: "s-sam", source_app_id: "m-samtrend01", skipped: 1 },
    ]);
    for (const table of ["held_apps", "space_apps", "app_rows", "app_settings", "app_access"]) expect(tables(db), table).not.toContain(table);
    // The session marks nothing as held any more.
    const session = (await (await call("sam@example.com", "/api/session")).json()) as { spaces: Record<string, unknown>[] };
    expect(session.spaces.map((space) => space["id"])).toEqual(["s-sam", "family", "flat"]);
    expect(session.spaces.filter((space) => "held" in space)).toEqual([]);
    // The people route counts the family's metrics: the account its copy of Money held.
    expect(await (await call("sam@example.com", "/api/spaces/family/people")).json()).toMatchObject({ metrics: 1 });

    const response = await call("sam@example.com", "/api/spaces/flat/members/u-sam", { method: "DELETE", body: JSON.stringify({ confirm: "Flat" }) });
    expect(response.status).toBe(204);
    for (const table of ["space_members", "metrics", "entries", "moves"]) {
      expect(all(db, `SELECT * FROM ${table} WHERE space_id = 'flat'`), table).toEqual([]);
    }
    expect(all(db, "SELECT count(*) AS n FROM metrics WHERE space_id = 'family'")).toEqual([{ n: 1 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(errors).toEqual([]);
  });
});

describe("the file, written anew after migration 11", () => {
  it("holds nothing of a deleted row, nor does its log, though the rows were written before secure_delete was on", () => {
    const path = join(mkdtempSync(join(tmpdir(), "hearth-deleted-")), "hearth.db");
    const bytesOf = (file: string) => readFileSync(file);
    const found = (markers: readonly string[], file: string) => {
      const bytes = bytesOf(file);
      return markers.filter((marker) => bytes.includes(Buffer.from(marker)));
    };

    // The release before: no secure_delete, and enough rows of the grocery list to split pages.
    const groceries = Array.from({ length: 60 }, (_, n) => `GONE-grocery-${String(n).padStart(4, "0")}`);
    const markers = [...GONE, ...groceries];
    const old = new Database(path);
    old.pragma("journal_mode = WAL");
    old.pragma("foreign_keys = ON");
    expect(old.pragma("secure_delete", { simple: true })).toBe(0);
    migrate(old, upTo(10));
    serverAt10(old, groceries.length);
    // An edit moves a row, leaving its old text behind in a page.
    old.prepare(`UPDATE app_rows SET data = json_set(data, '$.note', '${"y".repeat(300)}') WHERE app_id = 'm-grocery01'`).run();
    old.close();
    // The search finds what is there: every deleted row's text is in the file now.
    expect(found(markers, path)).toEqual(markers);

    const db = openDatabase(path);
    try {
      const applied = migrate(db, upTo(APPS_DELETED));
      expect(applied.map((migration) => migration.id)).toEqual([APPS_DELETED]);
      expect(afterMigrating(db, applied)).toBe(true);
      // The server still open: the file and its log as they are now. Without the VACUUM, the text of a
      // row written before secure_delete was on stays where a page split left a copy of it.
      expect(found(markers, path)).toEqual([]);
      expect(found(markers, `${path}-wal`)).toEqual([]);
      expect(found(["HELD-sam-checking", "HELD-family-hidden", "HELD-flat-bills"], path)).toEqual(["HELD-sam-checking", "HELD-family-hidden", "HELD-flat-bills"]);
      expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });
});
