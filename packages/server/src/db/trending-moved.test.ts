/**
 * Migration 17, `trending-moved` (docs/quantified.md, "GitHub Trending, as
 * Hearth's own", "The move: migration 17"), on a server at migration 16
 * that holds GitHub Trending's installs as migration 11 left them, their
 * rows and settings written as the deleted app wrote them (catalog/trending
 * of commit 92551be): `hidden` rows of `{ githubId, fullName }`, `repos`
 * and `refreshes` rows, the space's `{ languages }` and each person's
 * `{ range, hideDescriptions }`. Then migration 18, which drops the
 * platform's last tables, and a group's GitHub Trending with them. Sample
 * data only.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubSchema } from "@hearth/shared";
import { describe, expect, it } from "vitest";
import { as, testApp, testConfig } from "../testing";
import { afterMigrating, migrate, openDatabase, type Db } from "./database";
import { MIGRATIONS } from "./migrations";

const TRENDING_MOVED = 17;
const APPS_DROPPED = 18;
const upTo = (id: number) => MIGRATIONS.filter((migration) => migration.id <= id);
const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as Record<string, unknown>[];
const tables = (db: Db) => all(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((row) => row["name"]);
const schema = (db: Db) => all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name");

/** The platform's last tables, which migration 18 drops. */
const PLATFORM = ["app_access", "app_rows", "app_settings", "held_apps", "space_apps"];

/** A time on a day of November 2026, UTC. */
const at = (day: number, hour: number, minute = 0) =>
  `2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;

/**
 * A server of the release before, at migration 16: Sam, Lin, Kim and Noa,
 * their own spaces, and Family (Sam its owner, Lin and Kim members).
 */
function serverAt16(db: Db = openDatabase(":memory:")): Db {
  expect(migrate(db, upTo(16)).map((migration) => migration.id).slice(-1)).toEqual([16]);
  const user = db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES (?, ?, ?, ?, 'system', ?)");
  const space = db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)");
  const member = db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)");
  for (const [who, email] of [["u-sam", "sam@example.com"], ["u-lin", "lin@example.com"], ["u-kim", "kim@example.com"], ["u-noa", "noa@example.com"]] as const) {
    user.run(who, email, who.slice(2), "en", at(1, 0));
    space.run(`s-${who.slice(2)}`, "personal", "", who, at(1, 0));
    member.run(`s-${who.slice(2)}`, who, "owner", at(1, 0));
  }
  space.run("family", "group", "Family", "u-sam", at(1, 0));
  member.run("family", "u-sam", "owner", at(1, 0));
  member.run("family", "u-lin", "member", at(1, 1));
  member.run("family", "u-kim", "member", at(1, 2));
  return db;
}

type Install = {
  addedAt: string;
  removedAt?: string;
  /** The space's settings, as the settings dialog saved them: `{ languages }` and whatever else was there. */
  space?: unknown;
  /** Each person's own settings, by user: `{ range, hideDescriptions }`. */
  own?: Record<string, unknown>;
};

/**
 * A held GitHub Trending as migration 11 left it: its install and its line
 * in held_apps, its settings, and rows added as its page did through the
 * store, each with its writer and time.
 */
function heldTrending(db: Db, spaceId: string, appId: string, addedBy: string, install: Install) {
  db.prepare("INSERT INTO space_apps (space_id, app_id, member_access, created_by, created_at, removed_at) VALUES (?, ?, 'view', ?, ?, ?)").run(
    spaceId,
    appId,
    addedBy,
    install.addedAt,
    install.removedAt ?? null,
  );
  db.prepare("INSERT INTO held_apps (space_id, app_id, what, created_by) VALUES (?, ?, 'trending', ?)").run(spaceId, appId, addedBy);
  const setting = db.prepare("INSERT INTO app_settings (space_id, app_id, user_id, data, created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  if (install.space !== undefined) setting.run(spaceId, appId, null, JSON.stringify(install.space), addedBy, addedBy, install.addedAt);
  for (const [userId, data] of Object.entries(install.own ?? {})) setting.run(spaceId, appId, userId, JSON.stringify(data), userId, userId, install.addedAt);
  let rows = 0;
  const add = (collection: string, data: unknown, when: string, by = addedBy) => {
    rows += 1;
    db.prepare("INSERT INTO app_rows (id, space_id, app_id, collection, data, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      `${spaceId}-${appId}-${String(rows).padStart(4, "0")}`,
      spaceId,
      appId,
      collection,
      JSON.stringify(data),
      by,
      by,
      when,
      when,
    );
  };
  return {
    // hideRepo: { githubId, fullName }.
    hide: (data: unknown, when: string, by?: string) => add("hidden", data, when, by),
    // A list of the last good refresh: { range, set, position, githubId, fullName, description, language, stars, forks, repoCreatedAt }.
    repo: (data: Record<string, unknown>, when: string) => add("repos", data, when),
    // A refresh: { at, ok, error }.
    refresh: (data: Record<string, unknown>, when: string) => add("refreshes", data, when),
  };
}

/** One of the lists, as the page wrote it after a refresh that went well. */
const listed = (githubId: number, fullName: string, set = "") => ({
  range: "week",
  set,
  position: 0,
  githubId,
  fullName,
  description: "A sample repository",
  language: "Rust",
  stars: 120,
  forks: 12,
  repoCreatedAt: at(20, 8),
});

/**
 * Lin's space holds three: the old install keyed "trending", added first; a
 * copy of the built-in app added later, the newest, with her own range and
 * descriptions; and one she removed. The family holds its own, which does
 * not come back.
 */
function linsAndTheFamilys(db: Db) {
  const old = heldTrending(db, "s-lin", "trending", "u-lin", {
    addedAt: at(2, 0),
    // An unknown language and a value that is no language are skipped; Rust stays.
    space: { languages: ["rust", "cobol", 5, "rust"] },
    own: { "u-lin": { range: "month" } },
  });
  old.hide({ githubId: 101, fullName: "sample-org/quill" }, at(3, 0), "u-lin");
  old.hide({ githubId: 102, fullName: "sample-org/lantern" }, at(4, 0), "u-lin");
  // Bad rows, skipped: no positive whole ID, no owner/name GitHub could have given, a NUL character.
  old.hide({ githubId: 0, fullName: "sample-org/zero" }, at(4, 1), "u-lin");
  old.hide({ githubId: -3, fullName: "sample-org/below" }, at(4, 2), "u-lin");
  old.hide({ githubId: "104", fullName: "sample-org/text-id" }, at(4, 3), "u-lin");
  old.hide({ githubId: 105.5, fullName: "sample-org/half" }, at(4, 4), "u-lin");
  old.hide({ githubId: 106, fullName: "evil.example/page" }, at(4, 5), "u-lin");
  old.hide({ githubId: 107, fullName: "sample-org/one/two" }, at(4, 6), "u-lin");
  old.hide({ githubId: 108 }, at(4, 7), "u-lin");
  old.hide({ githubId: 109, fullName: "sample-org/nul\u0000name" }, at(4, 8), "u-lin");
  old.hide("not a row", at(4, 9), "u-lin");
  old.repo(listed(201, "sample-org/listed"), at(5, 0));
  old.refresh({ at: at(5, 0), ok: true, error: "" }, at(5, 0));

  const copy = heldTrending(db, "s-lin", "m-lintrend01", "u-lin", {
    addedAt: at(6, 0),
    space: { languages: ["typescript", "rust"] },
    own: { "u-lin": { range: "day", hideDescriptions: true } },
  });
  // The lantern again, renamed since: once, by its newer name.
  copy.hide({ githubId: 102, fullName: "sample-org/lamp" }, at(7, 0), "u-lin");
  copy.hide({ githubId: 103, fullName: "sample-org/kettle" }, at(8, 0), "u-lin");
  copy.repo(listed(202, "sample-org/listed-two", "typescript"), at(9, 0));
  copy.refresh({ at: at(9, 0), ok: false, error: "running" }, at(9, 0));

  const removed = heldTrending(db, "s-lin", "m-linold001", "u-lin", {
    addedAt: at(7, 0),
    removedAt: at(8, 0),
    // Removed: Go is no language Lin follows now. Its Hide list is merged all the same.
    space: { languages: ["go"] },
    own: { "u-lin": { range: "week", hideDescriptions: false } },
  });
  removed.hide({ githubId: 110, fullName: "sample-org/teapot" }, at(7, 30), "u-lin");

  const family = heldTrending(db, "family", "trending", "u-sam", {
    addedAt: at(2, 0),
    space: { languages: ["python"] },
    own: { "u-lin": { range: "day" }, "u-kim": { hideDescriptions: true } },
  });
  family.hide({ githubId: 301, fullName: "sample-org/family-hidden" }, at(3, 0), "u-lin");
  family.repo(listed(302, "sample-org/family-listed"), at(3, 0));
}

describe("migration 17 on a server at migration 16", () => {
  it("moves the two installs Lin uses into one GitHub Trending of her own, with the Hide lists merged, and nothing of the family's", () => {
    const db = serverAt16();
    linsAndTheFamilys(db);
    expect(migrate(db, upTo(TRENDING_MOVED)).map((migration) => migration.id)).toEqual([TRENDING_MOVED]);

    // One row, from the newest install not removed; the languages of both in use, in Trending's order.
    expect(all(db, "SELECT space_id, created_by, languages, off_at, started_at, ok, good_at FROM github_spaces")).toEqual([
      { space_id: "s-lin", created_by: "u-lin", languages: '["typescript","rust"]', off_at: null, started_at: null, ok: null, good_at: null },
    ]);
    // Every Hide list merged, the newest hidden first: each repository once, by the name it was hidden by last; bad rows skipped.
    expect(all(db, "SELECT github_id, full_name, created_by, created_at FROM github_hidden ORDER BY created_at DESC")).toEqual([
      { github_id: 103, full_name: "sample-org/kettle", created_by: "u-lin", created_at: at(8, 0) },
      { github_id: 110, full_name: "sample-org/teapot", created_by: "u-lin", created_at: at(7, 30) },
      { github_id: 102, full_name: "sample-org/lamp", created_by: "u-lin", created_at: at(7, 0) },
      { github_id: 101, full_name: "sample-org/quill", created_by: "u-lin", created_at: at(3, 0) },
    ]);
    // Her range and descriptions from the kept install.
    expect(all(db, "SELECT space_id, created_by, range, hide_descriptions FROM github_prefs")).toEqual([
      { space_id: "s-lin", created_by: "u-lin", range: "day", hide_descriptions: 1 },
    ]);
    // Lists and refreshes are not moved: the next look fills them.
    expect(all(db, "SELECT * FROM github_repos")).toEqual([]);

    // What each move did, in counts.
    expect(all(db, "SELECT space_id, source_app_id, what, created_by, counts FROM moves ORDER BY source_app_id")).toEqual([
      {
        space_id: "s-lin",
        source_app_id: "m-linold001",
        what: "trending",
        created_by: "u-lin",
        // Removed: its Hide list is merged, its languages are not in use.
        counts: JSON.stringify({ kept: false, off: false, languages: 0, unknownLanguages: 0, hidden: 1, skipped: 0, over: 0, notMoved: 0 }),
      },
      {
        space_id: "s-lin",
        source_app_id: "m-lintrend01",
        what: "trending",
        created_by: "u-lin",
        counts: JSON.stringify({ kept: true, off: false, languages: 2, unknownLanguages: 0, hidden: 2, skipped: 0, over: 0, notMoved: 2 }),
      },
      {
        space_id: "s-lin",
        source_app_id: "trending",
        what: "trending",
        created_by: "u-lin",
        // Rust twice is one language moved twice over; COBOL and 5 are not Trending's.
        counts: JSON.stringify({ kept: false, off: false, languages: 2, unknownLanguages: 2, hidden: 1, skipped: 9, over: 1, notMoved: 2 }),
      },
    ]);
    // The family's is not moved, and no row of a group's is let in.
    expect(all(db, "SELECT * FROM github_spaces WHERE space_id = 'family'")).toEqual([]);
    expect(() =>
      db.prepare("INSERT INTO github_spaces (space_id, created_by, created_at) VALUES ('family', 'u-sam', ?)").run(at(10, 0)),
    ).toThrow(/personal spaces alone/);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("turns off at its removal a space whose installs were all removed, with the person's range from the next that has it", () => {
    const db = serverAt16();
    // Sam removed both; the newer is kept, and says nothing of his range.
    heldTrending(db, "s-sam", "m-samtrend01", "u-sam", {
      addedAt: at(3, 0),
      removedAt: at(10, 0),
      space: { languages: ["kotlin", "go"] },
      own: { "u-sam": { hideDescriptions: true } },
    }).hide({ githubId: 401, fullName: "sample-org/kite" }, at(4, 0), "u-sam");
    heldTrending(db, "s-sam", "trending", "u-sam", {
      addedAt: at(2, 0),
      removedAt: at(5, 0),
      space: { languages: ["swift"] },
      own: { "u-sam": { range: "month", hideDescriptions: false } },
    }).hide({ githubId: 402, fullName: "sample-org/sparrow" }, at(2, 30), "u-sam");
    migrate(db, upTo(TRENDING_MOVED));

    // The kept one's languages alone, since none was in use; turned off when it was removed.
    expect(all(db, "SELECT space_id, created_by, languages, off_at FROM github_spaces")).toEqual([
      { space_id: "s-sam", created_by: "u-sam", languages: '["go","kotlin"]', off_at: at(10, 0) },
    ]);
    expect(all(db, "SELECT github_id FROM github_hidden ORDER BY github_id")).toEqual([{ github_id: 401 }, { github_id: 402 }]);
    expect(all(db, "SELECT range, hide_descriptions FROM github_prefs")).toEqual([{ range: "month", hide_descriptions: 1 }]);
    expect(all(db, "SELECT source_app_id, json_extract(counts, '$.off') AS off FROM moves ORDER BY source_app_id")).toEqual([
      { source_app_id: "m-samtrend01", off: 1 },
      { source_app_id: "trending", off: 0 },
    ]);
  });

  it("keeps the newest 1000 hidden, gives no range where none was chosen, and moves nothing where nothing was held", () => {
    const db = serverAt16();
    const kims = heldTrending(db, "s-kim", "m-kimtrend01", "u-kim", { addedAt: at(2, 0) });
    // Hidden a second apart, the first hidden first.
    for (let n = 1; n <= 1003; n += 1) kims.hide({ githubId: n, fullName: `sample-org/repo-${n}` }, new Date(Date.parse(at(3, 0)) + n * 1000).toISOString(), "u-kim");
    migrate(db, upTo(TRENDING_MOVED));

    expect(all(db, "SELECT space_id, languages, off_at FROM github_spaces")).toEqual([{ space_id: "s-kim", languages: "[]", off_at: null }]);
    const ids = all(db, "SELECT github_id FROM github_hidden ORDER BY github_id").map((row) => row["github_id"]);
    expect(ids).toHaveLength(1000);
    expect(ids[0]).toBe(4);
    expect(all(db, "SELECT * FROM github_prefs")).toEqual([]);
    expect(all(db, "SELECT json_extract(counts, '$.hidden') AS hidden, json_extract(counts, '$.over') AS over FROM moves")).toEqual([{ hidden: 1000, over: 3 }]);
    // Noa held none, Sam none here.
    expect(all(db, "SELECT space_id FROM github_spaces WHERE space_id IN ('s-noa', 's-sam')")).toEqual([]);
  });

  it("skips a Hide row whose GitHub ID JavaScript cannot hold exactly, which the page could neither read nor show again", async () => {
    const db = serverAt16();
    const kims = heldTrending(db, "s-kim", "m-kimtrend01", "u-kim", { addedAt: at(2, 0) });
    // GitHub's own IDs are far smaller; a row the chat wrote could hold any number. The largest JavaScript holds exactly is kept.
    kims.hide({ githubId: Number.MAX_SAFE_INTEGER, fullName: "sample-org/largest" }, at(3, 0), "u-kim");
    kims.hide({ githubId: 2 ** 53, fullName: "sample-org/past-exact" }, at(3, 1), "u-kim");
    kims.hide({ githubId: 2 ** 62, fullName: "sample-org/far-past" }, at(3, 2), "u-kim");
    migrate(db);

    expect(all(db, "SELECT github_id, full_name FROM github_hidden")).toEqual([{ github_id: Number.MAX_SAFE_INTEGER, full_name: "sample-org/largest" }]);
    expect(all(db, "SELECT json_extract(counts, '$.hidden') AS hidden, json_extract(counts, '$.skipped') AS skipped FROM moves")).toEqual([
      { hidden: 1, skipped: 2 },
    ]);
    // Kim's page reads her GitHub Trending, and she can show the one kept again.
    const { app, errors } = testApp({ db, config: testConfig(), now: () => new Date("2026-12-01T04:00:00.000Z") });
    const read = await app.request("http://hearth.example.com/api/spaces/s-kim/github", { headers: as("kim@example.com") });
    expect(githubSchema.parse(await read.json()).hidden.map((hidden) => hidden.fullName)).toEqual(["sample-org/largest"]);
    const shown = await app.request(`http://hearth.example.com/api/spaces/s-kim/github/hidden/${Number.MAX_SAFE_INTEGER}`, {
      method: "DELETE",
      headers: as("kim@example.com"),
    });
    expect(shown.status).toBe(204);
    expect(all(db, "SELECT * FROM github_hidden")).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("never fails on a stored value", () => {
    const db = serverAt16();
    // Settings that are no object, languages that are no list, rows that are no object.
    heldTrending(db, "s-kim", "m-kimtrend01", "u-kim", { addedAt: at(2, 0), space: "rust", own: { "u-kim": [1, 2] } }).hide(42, at(3, 0), "u-kim");
    heldTrending(db, "s-noa", "m-noatrend01", "u-noa", {
      addedAt: at(2, 0),
      space: { languages: "rust" },
      own: { "u-noa": { range: "Today", hideDescriptions: "yes" } },
    }).hide({ githubId: 2 ** 62, fullName: "x".repeat(200) }, at(3, 0), "u-noa");
    heldTrending(db, "s-sam", "m-samtrend01", "u-sam", { addedAt: at(2, 0), space: { languages: [["rust"], { go: true }, null] } }).hide(
      { githubId: 1e300, fullName: null },
      at(3, 0),
      "u-sam",
    );
    expect(migrate(db, upTo(TRENDING_MOVED)).map((migration) => migration.id)).toEqual([TRENDING_MOVED]);
    expect(all(db, "SELECT space_id, languages FROM github_spaces ORDER BY space_id")).toEqual([
      { space_id: "s-kim", languages: "[]" },
      { space_id: "s-noa", languages: "[]" },
      { space_id: "s-sam", languages: "[]" },
    ]);
    expect(all(db, "SELECT * FROM github_hidden")).toEqual([]);
    expect(all(db, "SELECT * FROM github_prefs")).toEqual([]);
    expect(all(db, "SELECT space_id, json_extract(counts, '$.skipped') AS skipped FROM moves ORDER BY space_id")).toEqual([
      { space_id: "s-kim", skipped: 1 },
      { space_id: "s-noa", skipped: 1 },
      { space_id: "s-sam", skipped: 1 },
    ]);
  });

  it("changes no held row, and leaves its working tables nowhere", () => {
    const db = serverAt16();
    linsAndTheFamilys(db);
    const held = PLATFORM.map((table) => all(db, `SELECT * FROM ${table} ORDER BY rowid`));
    migrate(db, upTo(TRENDING_MOVED));
    expect(PLATFORM.map((table) => all(db, `SELECT * FROM ${table} ORDER BY rowid`))).toEqual(held);
    expect(all(db, "SELECT name FROM sqlite_temp_master")).toEqual([]);
  });
});

describe("migration 18 after migration 17", () => {
  it("drops the platform's last tables, a group's GitHub Trending with them, and leaves the schema a new database has", () => {
    const db = serverAt16();
    linsAndTheFamilys(db);
    expect(migrate(db, upTo(APPS_DROPPED)).map((migration) => migration.id)).toEqual([TRENDING_MOVED, APPS_DROPPED]);
    for (const table of PLATFORM) expect(tables(db), table).not.toContain(table);
    // Lin's, moved, stays; the family keeps its people.
    expect(all(db, "SELECT space_id FROM github_spaces")).toEqual([{ space_id: "s-lin" }]);
    expect(all(db, "SELECT count(*) AS n FROM space_members WHERE space_id = 'family'")).toEqual([{ n: 3 }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(APPS_DROPPED));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(TRENDING_MOVED))).toThrow(/newer build/);
  });

  it("leaves nothing of the dropped rows in the file or its log once the server has checkpointed", () => {
    const path = join(mkdtempSync(join(tmpdir(), "hearth-dropped-")), "hearth.db");
    const db = serverAt16(openDatabase(path));
    try {
      linsAndTheFamilys(db);
      const applied = migrate(db, upTo(APPS_DROPPED));
      expect(applied.map((migration) => migration.id)).toEqual([TRENDING_MOVED, APPS_DROPPED]);
      afterMigrating(db, applied);
      const found = (marker: string, file: string) => readFileSync(file).includes(Buffer.from(marker));
      // The family's Hide list and lists, and what Lin's lists held, are gone; what was moved stays.
      for (const marker of ["sample-org/family-hidden", "sample-org/family-listed", "sample-org/listed-two"]) {
        expect(found(marker, path), marker).toBe(false);
        expect(found(marker, `${path}-wal`), marker).toBe(false);
      }
      expect(found("sample-org/kettle", path)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("gives Lin her GitHub Trending as it was, turned on, and the family none", async () => {
    const db = serverAt16();
    linsAndTheFamilys(db);
    migrate(db);
    const { app, errors } = testApp({ db, config: testConfig(), now: () => new Date("2026-12-01T04:00:00.000Z") });
    const read = (who: string, spaceId: string) => app.request(`http://hearth.example.com/api/spaces/${spaceId}/github`, { headers: as(who) });
    const lins = githubSchema.parse(await (await read("lin@example.com", "s-lin")).json());
    expect(lins).toMatchObject({ on: true, off: false, languages: ["typescript", "rust"], range: "day", hideDescriptions: true, lists: [] });
    expect(lins.hidden.map((hidden) => hidden.fullName)).toEqual(["sample-org/kettle", "sample-org/teapot", "sample-org/lamp", "sample-org/quill"]);
    // Never run here: the first look asks for one.
    expect(lins.run).toMatchObject({ running: false, startedAt: null, updatedAt: null, failedAt: null, due: true });
    expect((await read("sam@example.com", "family")).status).toBe(404);
    expect((await read("lin@example.com", "family")).status).toBe(404);
    expect(errors).toEqual([]);
  });
});
