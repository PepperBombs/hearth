/**
 * "Your data" on Me (docs/quantified.md, "Pages", "Routes" and "Privacy
 * and safety", step 12): `GET /api/me/numbers.csv`, every entry of the
 * person's own space as one CSV file, read a page at a time as it is sent;
 * and `DELETE /api/me/numbers`, every metric of their own space with its
 * history, and their rest days, once they confirm. Done when deleting all
 * of Lin's numbers leaves none of her metrics, entries or rest days in any
 * table, and everyone else's as they were; and nothing of what was deleted
 * is left in the database's file or its log. Her places on a group's
 * leaderboard (step 14) go with the metrics they show. That nobody else's
 * file holds anything of hers is in seen.test.ts. Sample people and numbers
 * only.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { leaderboardSchema, MAX_REST_RUNS, NUMBERS_CSV_COLUMNS } from "@hearth/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDatabase, type Db } from "../db/database";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { MAX_ENTRIES_READ } from "./store";
import { expectRefusal, numbersWorld, type NumbersWorld } from "./test-numbers";
import { csvField, csvLine, csvText, moneyText } from "./your-data";

/** Reads CSV as RFC 4180 writes it: between double quotes, a field may hold commas, doubled quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quoted) {
      if (char === '"' && text.charAt(i + 1) === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\r" && text.charAt(i + 1) === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else {
      field += char;
    }
  }
  // Every line ends with CRLF, the last too: nothing is left after it.
  expect([field, row]).toEqual(["", []]);
  return rows;
}

const BOM = [0xef, 0xbb, 0xbf];
const HEADER = "day,time,metric,kind,value,unit,category,note,source,created_at,updated_at,entry_id,metric_id\r\n";

let w: NumbersWorld;

describe("the file of one's numbers, field by field", () => {
  it("puts a field between double quotes only when it holds a comma, a double quote or a line break", () => {
    expect(csvField("Sleep")).toBe("Sleep");
    expect(csvField("")).toBe("");
    expect(csvField(" spaced ")).toBe(" spaced ");
    expect(csvField("喝水")).toBe("喝水");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("one\ntwo")).toBe('"one\ntwo"');
    expect(csvField("one\rtwo")).toBe('"one\rtwo"');
    // Quoting changes nothing but that: a field a spreadsheet would run is csvText's.
    expect(csvField("=1+2")).toBe("=1+2");
    expect(csvLine(["a", "b,c", ""])).toBe('a,"b,c",\r\n');
  });

  it("puts a ' before words that a spreadsheet would run as a formula, and before nothing else", () => {
    for (const text of ["=1+2", '=HYPERLINK("https://example.com","x")', "+1 lap", "-5 off", "-", "@SUM(A1:A2)", "\t=1+2", "\r=1+2"]) {
      expect(csvText(text)).toBe(`'${text}`);
    }
    for (const text of ["", "Sleep", "喝水", "1+2", "a=b", "'=1+2", "＝1+2", "(=1)"]) expect(csvText(text)).toBe(text);
  });

  it("writes cents and fen in their currency's units, with two decimals, exactly", () => {
    expect(moneyText(0)).toBe("0.00");
    expect(moneyText(5)).toBe("0.05");
    expect(moneyText(-5)).toBe("-0.05");
    expect(moneyText(1250)).toBe("12.50");
    expect(moneyText(-1250)).toBe("-12.50");
    expect(moneyText(7_300_123)).toBe("73001.23");
    expect(moneyText(999_999_999_999)).toBe("9999999999.99");
    expect(moneyText(-999_999_999_999)).toBe("-9999999999.99");
    expect(moneyText(-0)).toBe("0.00");
  });
});

describe("Download my numbers", () => {
  beforeEach(() => {
    // 20:00 in UTC is 04:00 on 2 December in Shanghai, Lin's zone.
    w = numbersWorld("2026-12-01T20:00:00.000Z");
  });

  /** Moves the clock on by a minute, so that what is written next is written later. */
  let minutes = 0;
  const later = () => {
    minutes += 1;
    w.setNow(new Date(Date.parse("2026-12-01T20:00:00.000Z") + minutes * 60_000).toISOString());
  };

  /** Logs as `w.log` does, a minute after the last, and gives the entry as the route answers it. */
  const logged = async (who: string, spaceId: string, metricId: string, body: Record<string, unknown>) => {
    later();
    return (await w.log(who, spaceId, metricId, body)) as unknown as { id: string; createdAt: string; updatedAt: string };
  };

  it("gives every entry of the person's own space, one line each, the oldest day first, as the contract says", async () => {
    minutes = 0;
    await w.setZone(LIN, "Asia/Shanghai");
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const water = await w.define(LIN, w.linsSpace, { kind: "own", name: "喝水, daily", unit: "杯" });
    const cash = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Cash", currency: "CNY" });
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    const weight = await w.define(LIN, w.linsSpace, { kind: "weight" });

    const lunch = await logged(LIN, w.linsSpace, spending, { key: "s1", day: "2026-11-29", value: 3550, currency: "USD", tag: "午饭", note: "with Kim" });
    const night = await logged(LIN, w.linsSpace, sleep, {
      key: "n1",
      day: "2026-11-30",
      at: "2026-11-30T23:30:00+08:00",
      value: 450,
      note: 'Woke at 3, then "slept" again\r\nfine',
    });
    const nap = await logged(LIN, w.linsSpace, sleep, { key: "n2", day: "2026-11-30", value: 30 });
    const glass = await logged(LIN, w.linsSpace, water, { key: "w1", day: "2026-12-01", value: 8 });
    const balance = await logged(LIN, w.linsSpace, cash, { key: "c1", day: "2026-12-01", value: -1250 });
    // Written last, of the earliest day: the day comes first.
    const weighed = await logged(LIN, w.linsSpace, weight, { key: "k1", day: "2026-11-28", value: 70.2 });
    // An archived metric's entries are hers all the same.
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${weight}`, { archived: true })).status).toBe(200);
    // Two of one day, the one written first with the later ID: a day's entries come as they were written.
    const early = { id: "e-zzzzzzzzz1", createdAt: "2026-11-27T10:00:00.000Z", updatedAt: "2026-11-27T10:00:00.000Z" };
    const after = { id: "e-0000000001", createdAt: "2026-11-27T11:00:00.000Z", updatedAt: "2026-11-27T11:00:00.000Z" };
    for (const entry of [early, after]) {
      w.db
        .prepare(
          `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, '2026-11-27', 420, 'hand', ?, ?, ?)`,
        )
        .run(w.linsSpace, entry.id, sleep, w.lin.id, entry.id, entry.createdAt, entry.updatedAt);
    }

    // What she logged in Family's Wealth stays with the group, and is not in her file; nor is anyone else's.
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD" });
    await logged(LIN, w.family, joint, { key: "f1", day: "2026-12-01", value: 99_999 });
    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    await logged(SAM, w.samsSpace, samsSleep, { key: "x1", day: "2026-12-01", value: 401 });

    const response = await w.call(LIN, "GET", "/api/me/numbers.csv");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    // Named by her today, in her zone: 2 December in Shanghai while it is still 1 December in UTC.
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="hearth-numbers-2026-12-02.csv"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual(BOM);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).slice(1);
    expect(text.startsWith(HEADER)).toBe(true);

    const [columns, ...lines] = parseCsv(text);
    expect(columns).toEqual([...NUMBERS_CSV_COLUMNS]);
    const line = (entry: { id: string; createdAt: string; updatedAt: string }, metricId: string, fields: string[]) => [
      ...fields,
      "hand",
      entry.createdAt,
      entry.updatedAt,
      entry.id,
      metricId,
    ];
    expect(lines).toEqual([
      line(early, sleep, ["2026-11-27", "", "", "sleep", "420", "minutes", "", ""]),
      line(after, sleep, ["2026-11-27", "", "", "sleep", "420", "minutes", "", ""]),
      line(weighed, weight, ["2026-11-28", "", "", "weight", "70.2", "kg", "", ""]),
      line(lunch, spending, ["2026-11-29", "", "", "spending", "35.50", "USD", "午饭", "with Kim"]),
      line(night, sleep, ["2026-11-30", "2026-11-30T23:30:00+08:00", "", "sleep", "450", "minutes", "", 'Woke at 3, then "slept" again\r\nfine']),
      line(nap, sleep, ["2026-11-30", "", "", "sleep", "30", "minutes", "", ""]),
      line(glass, water, ["2026-12-01", "", "喝水, daily", "own", "8", "杯", "", ""]),
      line(balance, cash, ["2026-12-01", "", "Cash", "balance", "-12.50", "CNY", "", ""]),
    ]);
    // The note and the name are quoted as RFC 4180 says, and nothing else is.
    expect(text).toContain(',"Woke at 3, then ""slept"" again\r\nfine",');
    expect(text).toContain(',"喝水, daily",own,8,杯,');
    expect(text).not.toContain("99999");
    expect(text).not.toContain("999.99");
    expect(text).not.toContain(samsSleep);
    expect(w.errors).toEqual([]);
  });

  it("gives a person with no numbers the line of columns alone, and Sam his own", async () => {
    const response = await w.call(NOA, "GET", "/api/me/numbers.csv");
    expect(response.status).toBe(200);
    // Noa's zone is UTC: still 1 December.
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="hearth-numbers-2026-12-01.csv"');
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer())).toBe(`\uFEFF${HEADER}`);

    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    const entry = await logged(SAM, w.samsSpace, samsSleep, { key: "x1", day: "2026-12-01", value: 401 });
    // Response.text() reads UTF-8 as a browser does, without its byte order mark.
    const [columns, ...lines] = parseCsv(await (await w.call(SAM, "GET", "/api/me/numbers.csv")).text());
    expect(columns).toEqual([...NUMBERS_CSV_COLUMNS]);
    expect(lines.map((fields) => fields[11])).toEqual([entry.id]);
  });

  it("puts a ' before a name, a label, a category or a note that a spreadsheet would run as a formula, and leaves numbers as numbers", async () => {
    minutes = 0;
    const own = await w.define(LIN, w.linsSpace, { kind: "own", name: "=SUM(A1:A9)", unit: "@cups" });
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    const cash = await w.define(LIN, w.linsSpace, { kind: "balance", name: "-Cash", currency: "CNY" });
    const glass = await logged(LIN, w.linsSpace, own, { key: "o1", day: "2026-11-29", value: -3, note: '=HYPERLINK("https://example.com","x")' });
    const tip = await logged(LIN, w.linsSpace, spending, { key: "s1", day: "2026-11-30", value: 1250, currency: "USD", tag: "+tip", note: "-5 off" });
    const balance = await logged(LIN, w.linsSpace, cash, { key: "c1", day: "2026-12-01", value: -1250, note: "@bank" });

    const text = await (await w.call(LIN, "GET", "/api/me/numbers.csv")).text();
    const [, ...lines] = parseCsv(text);
    const line = (entry: { id: string; createdAt: string; updatedAt: string }, metricId: string, fields: string[]) => [
      ...fields,
      "hand",
      entry.createdAt,
      entry.updatedAt,
      entry.id,
      metricId,
    ];
    expect(lines).toEqual([
      line(glass, own, ["2026-11-29", "", "'=SUM(A1:A9)", "own", "-3", "'@cups", "", '\'=HYPERLINK("https://example.com","x")']),
      line(tip, spending, ["2026-11-30", "", "", "spending", "12.50", "USD", "'+tip", "'-5 off"]),
      line(balance, cash, ["2026-12-01", "", "'-Cash", "balance", "-12.50", "CNY", "", "'@bank"]),
    ]);
    // A cell's first character is its field's first: the ' goes inside the quotes of a quoted field.
    expect(text).toContain(',"\'=HYPERLINK(""https://example.com"",""x"")",');
  });

  /** Writes `count` entries of a metric of the person's own space at once, one each third of a day, in the order of their IDs. */
  const fill = (spaceId: string, userId: string, metricId: string, count: number) => {
    const insert = w.db.prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'hand', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    const ids: string[] = [];
    w.db.transaction(() => {
      for (let i = 0; i < count; i += 1) {
        const id = `e-${String(i).padStart(10, "0")}`;
        const day = new Date(Date.UTC(2020, 0, 1) + Math.floor(i / 3) * 86_400_000).toISOString().slice(0, 10);
        insert.run(spaceId, id, metricId, userId, day, 400 + (i % 60), `fill-${i}`);
        ids.push(id);
      }
    })();
    return ids;
  };

  it("is read a page at a time as it is sent, and the server answers others between two pages", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    const ids = fill(w.linsSpace, w.lin.id, steps, 2 * MAX_ENTRIES_READ + 345);

    const response = await w.call(LIN, "GET", "/api/me/numbers.csv");
    if (!response.body) throw new Error("The file came with no body.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    const chunks: string[] = [];
    const next = async () => {
      const { done, value } = await reader.read();
      if (!done) chunks.push(decoder.decode(value));
      return done;
    };
    // The line of columns comes first, by itself; then the first page.
    expect(await next()).toBe(false);
    expect(chunks).toEqual([`\uFEFF${HEADER}`]);
    expect(await next()).toBe(false);
    // While the file is being sent, Lin logs, as the server's one connection is held by no read between two pages.
    w.setNow("2026-12-01T21:00:00.000Z");
    const today = await w.log(LIN, w.linsSpace, steps, { key: "today", day: "2026-12-01", value: 9000 });
    while (!(await next()));

    // A page a chunk, of at most MAX_ENTRIES_READ lines, until a page that is not full.
    const pages = chunks.slice(1).map((chunk) => parseCsv(chunk));
    expect(pages.map((page) => page.length)).toEqual([MAX_ENTRIES_READ, MAX_ENTRIES_READ, 346]);
    // Every entry once, in order: the one logged meanwhile, on the latest day, last.
    expect(pages.flat().map((fields) => fields[11])).toEqual([...ids, today.id]);
    expect(w.errors).toEqual([]);
  });

  it("ends with an error, never as if whole, when a page cannot be read, and tells the server's log", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    fill(w.linsSpace, w.lin.id, steps, MAX_ENTRIES_READ + 1);
    const response = await w.call(LIN, "GET", "/api/me/numbers.csv");
    if (!response.body) throw new Error("The file came with no body.");
    const reader = response.body.getReader();
    // The line of columns, then the first page: a page is read when it is asked for.
    expect((await reader.read()).done).toBe(false);
    expect((await reader.read()).done).toBe(false);
    // The database goes away before the second page is read.
    w.db.close();
    await expect(reader.read()).rejects.toThrow();
    expect(w.errors).toHaveLength(1);
  });

  it("over a real connection, comes whole, and is cut off when any page cannot be read, never ended as if whole", async () => {
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    const ids = fill(w.linsSpace, w.lin.id, steps, 2 * MAX_ENTRIES_READ + 1);
    // The file's query fails the time it is asked for the page `failing`; 0 is none.
    const prepare = w.db.prepare.bind(w.db);
    let asked = 0;
    let failing = 0;
    vi.spyOn(w.db, "prepare").mockImplementation((sql) => {
      if (sql.includes("ORDER BY e.day, e.created_at, e.id")) {
        asked += 1;
        if (asked === failing) throw new Error("disk I/O error (sample)");
      }
      return prepare(sql);
    });
    // @hono/node-server prints an answer it could not finish, besides what Hearth tells its own log.
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let server: ServerType | undefined;
    try {
      const { port } = await new Promise<AddressInfo>((resolve) => {
        server = serve({ fetch: w.app.fetch, hostname: "127.0.0.1", port: 0 }, resolve);
      });
      const download = async (page: number) => {
        asked = 0;
        failing = page;
        const response = await fetch(`http://127.0.0.1:${port}/api/me/numbers.csv`, { headers: { "x-test-identity": LIN } });
        return response.text();
      };
      const [columns, ...lines] = parseCsv(await download(0));
      expect(columns).toEqual([...NUMBERS_CSV_COLUMNS]);
      expect(lines.map((fields) => fields[11])).toEqual(ids);
      expect(w.errors).toEqual([]);
      // The first page, the second, and one after: @hono/node-server reads ahead of what it sends, and once
      // took a file that failed there for a whole one, and once ended it with a line "Error: …".
      for (const page of [1, 2, 3]) await expect(download(page)).rejects.toThrow();
    } finally {
      await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
      printed.mockRestore();
    }
    expect(w.errors).toHaveLength(3);
  });
});

/* -------------------------------------------------------------------------
 * Delete all my numbers
 * ---------------------------------------------------------------------- */

/** Every table of the database, and its rows. */
const dump = (db: Db) =>
  Object.fromEntries(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(
      ({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all() as Record<string, unknown>[]],
    ),
  );

/** The rows of `from` that are not in `to`, by their whole content, each as many times as it is missing. */
function missing(from: readonly Record<string, unknown>[], to: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const left = to.map((row) => JSON.stringify(row));
  return from.filter((row) => {
    const at = left.indexOf(JSON.stringify(row));
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

const deleteAll = (who: string, body?: unknown) => w.call(who, "DELETE", "/api/me/numbers", body);

describe("Delete all my numbers", () => {
  beforeEach(() => {
    w = numbersWorld();
  });

  /**
   * Lin's numbers of every sort, in her own space and in Family's Wealth,
   * beside Sam's and Kim's, and what of her space is not a number; and the
   * steps of all three on Family's leaderboard.
   */
  async function fillTheFamily() {
    // Lin's own: a metric of every sort, an archived one, an entry each, a budget, rest days for one metric and for all.
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const steps = await w.define(LIN, w.linsSpace, { kind: "steps", name: "Walks 5b2e" });
    const own = await w.define(LIN, w.linsSpace, { kind: "own", name: "Marker 5b2e", unit: "u5b2e" });
    const cash = await w.define(LIN, w.linsSpace, { kind: "balance", name: "Cash", currency: "CNY" });
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    const weight = await w.define(LIN, w.linsSpace, { kind: "weight" });
    const entries = [
      await w.log(LIN, w.linsSpace, sleep, { key: "l1", day: "2026-11-30", value: 450, note: "note 5b2e" }),
      await w.log(LIN, w.linsSpace, own, { key: "l2", day: "2026-11-30", value: 3 }),
      await w.log(LIN, w.linsSpace, cash, { key: "l3", day: "2026-11-30", value: 120_000 }),
      await w.log(LIN, w.linsSpace, spending, { key: "l4", day: "2026-11-30", value: 3550, tag: "food" }),
      await w.log(LIN, w.linsSpace, weight, { key: "l5", day: "2026-11-30", value: 61.5 }),
      await w.log(LIN, w.linsSpace, steps, { key: "l6", day: "2026-11-30", value: 9000 }),
    ].map((entry) => entry.id);
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${weight}`, { archived: true })).status).toBe(200);
    expect((await w.call(LIN, "PUT", `/api/spaces/${w.linsSpace}/metrics/${spending}/budgets/food`, { amount: 200_000, currency: "CNY" })).status).toBe(204);
    const restDays: string[] = [];
    for (const body of [{ from: "2026-11-20", to: "2026-11-21", metricId: sleep, reason: "ill" }, { from: "2026-12-24", to: "2026-12-26", reason: "travel" }]) {
      const response = await w.call(LIN, "POST", "/api/me/rest-days", body);
      expect(response.status).toBe(201);
      restDays.push(((await response.json()) as { id: string }).id);
    }
    // What a move of Money's data into her space counted, and of GitHub Trending's; her space's rate; her GitHub Trending.
    const move = w.db.prepare("INSERT INTO moves (space_id, source_app_id, what, created_by, counts, moved_at) VALUES (?, ?, ?, ?, ?, ?)");
    move.run(w.linsSpace, "m-linmoney01", "money", w.lin.id, JSON.stringify({ accounts: 1, entries: 1 }), "2026-11-01T00:00:00.000Z");
    move.run(w.linsSpace, "m-lintrend01", "trending", w.lin.id, JSON.stringify({ hidden: 1 }), "2026-11-01T00:00:00.000Z");
    expect((await w.call(LIN, "PUT", `/api/spaces/${w.linsSpace}/rate`, { cnyPerUsd: 7.1 })).status).toBe(204);
    w.db.prepare("INSERT INTO github_spaces (space_id, created_by, created_at) VALUES (?, ?, ?)").run(w.linsSpace, w.lin.id, "2026-11-01T00:00:00.000Z");
    w.db
      .prepare("INSERT INTO github_hidden (space_id, github_id, full_name, created_by, created_at) VALUES (?, 9001, 'sample-org/quill', ?, ?)")
      .run(w.linsSpace, w.lin.id, "2026-11-01T00:00:00.000Z");
    w.db.prepare("INSERT INTO github_prefs (space_id, created_by, range) VALUES (?, ?, 'month')").run(w.linsSpace, w.lin.id);

    // Family's Wealth: an account seen by Lin, who is named on it and logs it, a spending with its budget, her entries and Sam's.
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD", seenBy: "listed", people: [{ userId: w.lin.id, mayLog: true }] });
    const household = await w.define(SAM, w.family, { kind: "spending" });
    const linsInFamily = [
      (await w.log(LIN, w.family, joint, { key: "fl1", day: "2026-11-30", value: 500_000, note: "family 5b2e" })).id,
      (await w.log(LIN, w.family, household, { key: "fl2", day: "2026-11-30", value: 4200, tag: "food" })).id,
    ];
    await w.log(SAM, w.family, household, { key: "fs1", day: "2026-11-30", value: 1800, tag: "food" });
    expect((await w.call(SAM, "PUT", `/api/spaces/${w.family}/metrics/${household}/budgets/food`, { amount: 90_000, currency: "USD" })).status).toBe(204);

    // Sam's and Kim's own, with their rest days.
    const theirSteps: string[] = [];
    for (const [who, spaceId] of [
      [SAM, w.samsSpace],
      [KIM, w.kimsSpace],
    ] as const) {
      const theirs = await w.define(who, spaceId, { kind: "steps" });
      theirSteps.push(theirs);
      await w.log(who, spaceId, theirs, { key: `${who}-1`, day: "2026-11-30", value: 8000, note: "own 5b2e" });
      expect((await w.call(who, "POST", "/api/me/rest-days", { from: "2026-11-20", to: "2026-11-21", metricId: theirs })).status).toBe(201);
      expect((await w.call(who, "POST", "/api/me/rest-days", { from: "2026-11-25", to: "2026-11-25" })).status).toBe(201);
    }

    // The steps of all three on Family's leaderboard, each shown to the other two, Lin's with her today as she logs it.
    const [samsSteps = "", kimsSteps = ""] = theirSteps;
    for (const [who, person, metricId] of [
      [LIN, w.lin, steps],
      [SAM, w.sam, samsSteps],
      [KIM, w.kim, kimsSteps],
    ] as const) {
      const members = [w.sam.id, w.lin.id, w.kim.id].filter((id) => id !== person.id);
      expect((await w.call(who, "PUT", `/api/spaces/${w.family}/leaderboard/${metricId}`, { today: who === LIN, members })).status).toBe(204);
    }
    return {
      sleep,
      own,
      cash,
      spending,
      weight,
      steps,
      metrics: [sleep, own, cash, spending, weight, steps],
      entries,
      restDays,
      joint,
      household,
      linsInFamily,
      samsSteps,
      kimsSteps,
    };
  }

  /** Whose steps Family's leaderboard gives a person this week, each with its total. */
  const stepsOn = async (who: string) => {
    const response = await w.call(who, "GET", `/api/spaces/${w.family}/leaderboard`);
    expect(response.status).toBe(200);
    const steps = leaderboardSchema.parse(await response.json()).cards.find((card) => card.kind === "steps");
    return (steps?.lines ?? []).map((line) => [line.userId, line.total]);
  };

  it("leaves none of Lin's metrics, entries or rest days in any table, and everyone else's as they were", async () => {
    const lin = await fillTheFamily();
    const before = dump(w.db);
    const othersBefore = await Promise.all(
      [
        [SAM, "/api/today"],
        [SAM, "/api/me/rest-days"],
        [SAM, "/api/me/numbers.csv"],
        [SAM, "/api/me/leaderboards"],
        [KIM, "/api/today"],
        [KIM, "/api/me/numbers.csv"],
        [KIM, "/api/me/leaderboards"],
        [SAM, `/api/spaces/${w.family}/wealth?range=all`],
        [LIN, `/api/spaces/${w.family}/wealth?range=all`],
        [LIN, `/api/spaces/${w.family}/metrics/${lin.joint}/entries`],
      ].map(async ([who = "", path = ""]) => (await w.call(who, "GET", path)).text()),
    );
    // Family's leaderboard has the steps of all three, as each of them sees it.
    const all = [
      [w.lin.id, 9000],
      [w.kim.id, 8000],
      [w.sam.id, 8000],
    ];
    for (const who of [SAM, KIM, LIN]) expect(await stepsOn(who)).toEqual(all);

    const response = await deleteAll(LIN, { confirm: true });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");

    const after = dump(w.db);
    // Nothing was written anywhere.
    for (const table of Object.keys(after)) expect(missing(after[table] ?? [], before[table] ?? []), table).toEqual([]);
    // What went was Lin's own space's numbers, and nothing else.
    const gone = Object.fromEntries(
      Object.keys(before)
        .map((table) => [table, missing(before[table] ?? [], after[table] ?? [])] as const)
        .filter(([, rows]) => rows.length > 0),
    );
    expect(Object.keys(gone).sort()).toEqual(["budgets", "entries", "leaderboard_metrics", "metrics", "moves", "rest_days"]);
    for (const [table, rows] of Object.entries(gone)) {
      // A place is kept under its group, and names the space its metric is in.
      for (const row of rows) expect(table === "leaderboard_metrics" ? row.source_space_id : row.space_id, table).toBe(w.linsSpace);
    }
    // Her place on Family's leaderboard went with the steps it showed; Sam's and Kim's are on it still.
    expect(gone.leaderboard_metrics).toEqual([expect.objectContaining({ space_id: w.family, created_by: w.lin.id, kind: "steps", metric_id: lin.steps })]);
    expect((after.leaderboard_metrics ?? []).map((row) => row.metric_id).sort()).toEqual([lin.samsSteps, lin.kimsSteps].sort());
    expect((gone.metrics ?? []).map((row) => row.id).sort()).toEqual([...lin.metrics].sort());
    expect((gone.entries ?? []).map((row) => row.id).sort()).toEqual([...lin.entries].sort());
    expect((gone.rest_days ?? []).map((row) => row.id).sort()).toEqual([...lin.restDays].sort());
    expect((gone.budgets ?? []).map((row) => row.metric_id)).toEqual([lin.spending]);
    expect((gone.moves ?? []).map((row) => row.what)).toEqual(["money"]);
    // No row anywhere names what was deleted, or holds her words.
    const left = JSON.stringify(after);
    for (const id of [...lin.metrics, ...lin.entries, ...lin.restDays, "Marker 5b2e", "u5b2e", "note 5b2e", "Walks 5b2e"]) expect(left.includes(id), id).toBe(false);
    // Hers in Family's Wealth stay with the group, and she stays named on its account.
    for (const id of lin.linsInFamily) expect(left).toContain(id);
    expect(after.metric_people).toEqual(before.metric_people);
    // Her space's rate, GitHub Trending and its move's notice are not numbers of hers, and stay.
    expect(w.db.prepare("SELECT cny_per_usd AS rate FROM spaces WHERE id = ?").get(w.linsSpace)).toEqual({ rate: 7.1 });
    expect(w.db.prepare("SELECT what FROM moves WHERE space_id = ?").all(w.linsSpace)).toEqual([{ what: "trending" }]);
    expect(w.db.prepare("SELECT count(*) AS n FROM github_hidden WHERE space_id = ?").get(w.linsSpace)).toEqual({ n: 1 });
    expect(w.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

    // The routes say the same: nothing of hers in her own space, and everyone else's answers as they were.
    const linsToday = (await (await w.call(LIN, "GET", "/api/today")).json()) as { tiles: unknown[]; notLogged: unknown[] };
    expect([linsToday.tiles, linsToday.notLogged]).toEqual([[], []]);
    expect(await (await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/metrics`)).json()).toEqual({ metrics: [] });
    expect(await (await w.call(LIN, "GET", "/api/me/rest-days")).json()).toEqual({ restDays: [] });
    // Response.text() reads UTF-8 as a browser does, without its byte order mark.
    expect(await (await w.call(LIN, "GET", "/api/me/numbers.csv")).text()).toBe(HEADER);
    expect((await (await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/wealth?range=all`)).json()) as object).toMatchObject({ notices: [] });
    const othersAfter = await Promise.all(
      [
        [SAM, "/api/today"],
        [SAM, "/api/me/rest-days"],
        [SAM, "/api/me/numbers.csv"],
        [SAM, "/api/me/leaderboards"],
        [KIM, "/api/today"],
        [KIM, "/api/me/numbers.csv"],
        [KIM, "/api/me/leaderboards"],
        [SAM, `/api/spaces/${w.family}/wealth?range=all`],
        [LIN, `/api/spaces/${w.family}/wealth?range=all`],
        [LIN, `/api/spaces/${w.family}/metrics/${lin.joint}/entries`],
      ].map(async ([who = "", path = ""]) => (await w.call(who, "GET", path)).text()),
    );
    expect(othersAfter).toEqual(othersBefore);
    // Family's leaderboard has Sam's steps and Kim's as before, and no line of hers, for her either.
    for (const who of [SAM, KIM, LIN]) expect(await stepsOn(who)).toEqual(all.slice(1));
    expect(await (await w.call(LIN, "GET", "/api/me/leaderboards")).json()).toEqual({ groups: [] });

    // An entry still waiting on one of her devices, for a metric that is gone, is refused, and brings nothing back.
    await expectRefusal(await w.call(LIN, "POST", `/api/spaces/${w.linsSpace}/metrics/${lin.sleep}/entries`, { key: "late", day: "2026-12-01", value: 420 }), 404, "not_found");
    // Doing it again finds nothing more to delete.
    expect((await deleteAll(LIN, { confirm: true })).status).toBe(204);
    expect(dump(w.db)).toEqual(after);
    // She starts again from nothing, with her limits back.
    expect(await w.define(LIN, w.linsSpace, { kind: "sleep" })).toMatch(/^k-/);
    for (let run = 0; run < MAX_REST_RUNS; run += 1) {
      expect((await w.call(LIN, "POST", "/api/me/rest-days", { from: "2026-10-01", to: "2026-10-01" })).status).toBe(201);
    }
    expect(w.errors).toEqual([]);
  });

  it("deletes the numbers of whoever asks, alone", async () => {
    const lin = await fillTheFamily();
    const linsRows = () => w.db.prepare("SELECT id FROM metrics WHERE space_id = ? ORDER BY id").all(w.linsSpace);
    const kept = linsRows();
    expect(kept).toHaveLength(lin.metrics.length);
    // Noa has none, Kim her own, Sam his own: Lin's stay.
    for (const who of [NOA, KIM, SAM]) expect((await deleteAll(who, { confirm: true })).status).toBe(204);
    expect(linsRows()).toEqual(kept);
    expect(w.db.prepare("SELECT space_id AS spaceId, count(*) AS n FROM rest_days GROUP BY space_id").all()).toEqual([{ spaceId: w.linsSpace, n: 2 }]);
    // Their places on Family's leaderboard went with their steps; hers is on it still.
    expect(w.db.prepare("SELECT created_by AS userId, metric_id AS metricId FROM leaderboard_metrics").all()).toEqual([{ userId: w.lin.id, metricId: lin.steps }]);
    // Family's Wealth is the group's: neither Sam, its owner, nor anyone deleting their own takes it.
    expect(w.db.prepare("SELECT count(*) AS n FROM entries WHERE space_id = ?").get(w.family)).toEqual({ n: 3 });
    expect(w.db.prepare("SELECT count(*) AS n FROM metrics WHERE space_id = ?").get(w.family)).toEqual({ n: 2 });
  });

  it("changes nothing until it is sent confirm: true", async () => {
    await fillTheFamily();
    const before = dump(w.db);
    for (const body of [undefined, {}, { confirm: false }]) {
      await expectRefusal(await deleteAll(LIN, body), 409, "confirm_required", "confirm");
    }
    await expectRefusal(await deleteAll(LIN, { confirm: "true" }), 400, "invalid_request", "confirm");
    await expectRefusal(await deleteAll(LIN, { confirm: 1 }), 400, "invalid_request", "confirm");
    await expectRefusal(await deleteAll(LIN, { confirm: true, everything: true }), 400, "invalid_request");
    await expectRefusal(await deleteAll(LIN, "confirm"), 400, "invalid_request");
    expect(dump(w.db)).toEqual(before);
    expect(w.errors).toEqual([]);
  });
});

/* -------------------------------------------------------------------------
 * What a deletion leaves in the file
 * ---------------------------------------------------------------------- */

describe("Delete all my numbers, in the database's file", () => {
  let folder: string;
  let db: Db;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "hearth-your-data-"));
    db = openDatabase(join(folder, "hearth.db"));
    migrate(db);
    w = numbersWorld("2026-12-01T04:00:00.000Z", db);
  });

  afterEach(() => {
    if (db.open) db.close();
    rmSync(folder, { recursive: true, force: true });
  });

  /** The database's file and its log, as bytes. */
  const files = () => [join(folder, "hearth.db"), join(folder, "hearth.db-wal")].map((file) => readFileSync(file));
  const holds = (marker: string) => files().some((bytes) => bytes.includes(marker));

  it("leaves nothing of what was deleted in the file or its log, and everyone else's there", async () => {
    // Enough of Lin's to fill many pages, each with a marker, in her words, keys, names and categories.
    const LINS = "q7lindata9x";
    const SAMS = "w4samdata2k";
    const FAMILY = "z8famdata5m";
    const notes = await w.define(LIN, w.linsSpace, { kind: "own", name: `Notes ${LINS}`, unit: `u${LINS}` });
    const filler = "x".repeat(200);
    for (let i = 0; i < 300; i += 1) {
      const day = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      await w.log(LIN, w.linsSpace, notes, { key: `key-${LINS}-${i}`, day, value: i, tag: `t${LINS}`, note: `${LINS} ${i} ${filler}` });
    }
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    await w.log(LIN, w.linsSpace, spending, { key: `s-${LINS}`, day: "2026-11-30", value: 100, tag: `c${LINS}` });
    expect((await w.call(LIN, "PUT", `/api/spaces/${w.linsSpace}/metrics/${spending}/budgets/c${LINS}`, { amount: 5000, currency: "CNY" })).status).toBe(204);
    // Sam's own, and Lin's in Family's Wealth, which stay.
    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    await w.log(SAM, w.samsSpace, samsSleep, { key: "sam-1", day: "2026-11-30", value: 400, note: `${SAMS} slept well` });
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD" });
    await w.log(LIN, w.family, joint, { key: "fam-1", day: "2026-11-30", value: 100_000, note: `${FAMILY} paid in` });
    expect(holds(LINS)).toBe(true);

    expect((await deleteAll(LIN, { confirm: true })).status).toBe(204);
    expect(w.errors).toEqual([]);
    expect(holds(LINS)).toBe(false);
    // The log was written back to the file and emptied: what stays is in the file itself.
    const [file, log] = files();
    expect(log?.length).toBe(0);
    expect(file?.includes(SAMS)).toBe(true);
    expect(file?.includes(FAMILY)).toBe(true);
  });

  it("tells the server's log when another reader of the database keeps the checkpoint from finishing, and the deletion stands", async () => {
    const notes = await w.define(LIN, w.linsSpace, { kind: "own", name: "Notes", unit: "pages" });
    await w.log(LIN, w.linsSpace, notes, { key: "n1", day: "2026-11-30", value: 12 });
    // Another connection in the middle of a read, as the deploy's copy of the database (VACUUM INTO) is, holds the
    // log: the checkpoint cannot write it all back and empty it. It waits busy_timeout for that, here not at all.
    const reader = openDatabase(join(folder, "hearth.db"));
    reader.prepare("BEGIN").run();
    expect(reader.prepare("SELECT count(*) AS n FROM entries").get()).toEqual({ n: 1 });
    db.pragma("busy_timeout = 0");
    try {
      expect((await deleteAll(LIN, { confirm: true })).status).toBe(204);
    } finally {
      reader.prepare("COMMIT").run();
      reader.close();
    }
    expect(w.errors).toHaveLength(1);
    expect(String(w.errors[0])).toContain("checkpoint");
    expect(db.prepare("SELECT count(*) AS n FROM entries WHERE space_id = ?").get(w.linsSpace)).toEqual({ n: 0 });
    expect(db.prepare("SELECT count(*) AS n FROM metrics WHERE space_id = ?").get(w.linsSpace)).toEqual({ n: 0 });
  });
});
