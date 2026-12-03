/**
 * Migration 15, `money-moved` (docs/quantified.md, "Wealth", "The move,
 * settled"): each held Money's accounts, balances, expenses, income and
 * budgets into Wealth, seen by exactly who could open that Money and logged
 * by who could change it, on a server at migration 14 holding rows as
 * Money's page wrote them (catalog/money/page.html and manifest.json before
 * the platform was deleted, #25): its `hearth.add` and `hearth.update` of
 * accounts, transactions, balances and budgets, through the store, which
 * kept each row's fields as JSON beside its writer and times.
 *
 * Every balance is worked out by hand here, and on random ledgers checked
 * against a port of Money's own `balanceOn` and `lineOn` (`moneyLedger`
 * below); from step 7, the moved expenses, income and budgets are read
 * back as Wealth's month. Sample people and numbers only.
 */
import { sessionSchema, wealthSchema, type Wealth } from "@hearth/shared";
import { describe, expect, it } from "vitest";
import { as, testApp, testConfig } from "../testing";
import { lineOn as wealthLineOn } from "../wealth/worth";
import { migrate, openDatabase, type Db } from "./database";
import { MIGRATIONS } from "./migrations";

const MONEY_MOVED = 15;
const upTo = (id: number) => MIGRATIONS.filter((migration) => migration.id <= id);
const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as Record<string, unknown>[];
const schema = (db: Db) => all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name");

/** A time on a day of November 2026, UTC. */
const at = (day: number, hour: number, minute = 0) => `2026-11-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;

/**
 * A server of the release before, at migration 14: Sam, Lin, Kim and Ana,
 * their own spaces, Family (Sam its owner, Lin and Kim members) and Flat
 * (Sam its owner, Ana a member). Ana has chosen her currency already.
 */
function serverAt14(): Db {
  const db = openDatabase(":memory:");
  expect(migrate(db, upTo(14)).map((migration) => migration.id).slice(-1)).toEqual([14]);
  const user = db.prepare("INSERT INTO users (id, email, name, locale, theme, created_at) VALUES (?, ?, ?, ?, 'system', ?)");
  user.run("u-sam", "sam@example.com", "Sam", "en", at(1, 0));
  user.run("u-lin", "lin@example.com", "Lin", "zh", at(1, 0));
  user.run("u-kim", "kim@example.com", "Kim", "en", at(1, 0));
  user.run("u-ana", "ana@example.com", "Ana", "en", at(1, 0));
  db.prepare("UPDATE users SET currency = 'CNY' WHERE id = 'u-ana'").run();
  const space = db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)");
  const member = db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)");
  for (const [id, who] of [["s-sam", "u-sam"], ["s-lin", "u-lin"], ["s-kim", "u-kim"], ["s-ana", "u-ana"]] as const) {
    space.run(id, "personal", "", who, at(1, 0));
    member.run(id, who, "owner", at(1, 0));
  }
  space.run("family", "group", "Family", "u-sam", at(1, 0));
  member.run("family", "u-sam", "owner", at(1, 0));
  member.run("family", "u-lin", "member", at(1, 1));
  member.run("family", "u-kim", "member", at(1, 2));
  space.run("flat", "group", "Flat", "u-sam", at(1, 0));
  member.run("flat", "u-sam", "owner", at(1, 0));
  member.run("flat", "u-ana", "member", at(1, 1));
  return db;
}

type Install = {
  /** What members got unless an exception says otherwise ("Only me for now" was "none"). */
  access?: "none" | "view" | "edit";
  exceptions?: Record<string, "none" | "view" | "edit">;
  removedAt?: string;
  /** 0: its owners left it out for the assistant. */
  assistant?: 0 | 1;
  /** The space's settings as Money's settings dialog saved them, and when. */
  settings?: { data: Record<string, unknown>; at: string };
};

/**
 * A held Money as migration 11 left it: its install and its line in
 * held_apps, and rows added and updated as Money's page did, through the
 * store: `add` writes the row's fields as JSON with its writer and time,
 * `update` merges fields into it and changes its updater and time.
 */
function heldMoney(db: Db, spaceId: string, appId: string, addedBy: string, install: Install = {}) {
  db.prepare("INSERT INTO space_apps (space_id, app_id, member_access, created_by, created_at, removed_at, assistant) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    spaceId,
    appId,
    install.access ?? "none",
    addedBy,
    at(1, 0),
    install.removedAt ?? null,
    install.assistant ?? 1,
  );
  db.prepare("INSERT INTO held_apps (space_id, app_id, what, created_by) VALUES (?, ?, 'money', ?)").run(spaceId, appId, addedBy);
  for (const [userId, level] of Object.entries(install.exceptions ?? {})) {
    db.prepare("INSERT INTO app_access (space_id, app_id, user_id, level, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(spaceId, appId, userId, level, addedBy, at(1, 0));
  }
  if (install.settings) {
    db.prepare("INSERT INTO app_settings (space_id, app_id, user_id, data, created_by, updated_by, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?)").run(
      spaceId,
      appId,
      JSON.stringify(install.settings.data),
      addedBy,
      addedBy,
      install.settings.at,
    );
  }
  const counted = new Map<string, number>();
  const add = (collection: string, data: Record<string, unknown>, when: string, by = addedBy) => {
    const n = (counted.get(collection) ?? 0) + 1;
    counted.set(collection, n);
    // Readable IDs, numbered in each collection; Money's store made random ones, which the move only keeps as keys.
    const id = `${appId}-${collection.slice(0, 3)}-${String(n).padStart(3, "0")}`;
    db.prepare(
      "INSERT INTO app_rows (id, space_id, app_id, collection, data, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, spaceId, appId, collection, JSON.stringify(data), by, by, when, when);
    return id;
  };
  return {
    // saveAccount: { name, type, currency, opening, openedOn, archived }.
    account: (data: Record<string, unknown>, when: string, by?: string) => add("accounts", data, when, by),
    // saveTx: { date, kind, amount, account } with toAccount and toAmount for a transfer, else category; note if any.
    tx: (data: Record<string, unknown>, when: string, by?: string) => add("transactions", data, when, by),
    // setBalance: { account, date, balance }.
    balance: (data: Record<string, unknown>, when: string, by?: string) => add("balances", data, when, by),
    // saveBudget: { category, amount }.
    budget: (data: Record<string, unknown>, when: string, by?: string) => add("budgets", data, when, by),
    update: (id: string, patch: Record<string, unknown>, when: string, by = addedBy) => {
      const { data } = db.prepare("SELECT data FROM app_rows WHERE id = ?").get(id) as { data: string };
      db.prepare("UPDATE app_rows SET data = ?, updated_by = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify({ ...(JSON.parse(data) as object), ...patch }),
        by,
        when,
        id,
      );
    },
  };
}

/** What migration 15 moved, read back. */
const metricsIn = (db: Db, spaceId: string) =>
  all(
    db,
    `SELECT id, kind, name, currency, account, daily, better, color, model, seen_by AS seenBy, loggers, position,
            archived_at AS archivedAt, created_by AS createdBy
       FROM metrics WHERE space_id = ? ORDER BY position`,
    spaceId,
  );
const pointsOf = (db: Db, spaceId: string, metricId: string) =>
  all(db, "SELECT day, value, source, created_by AS createdBy FROM entries WHERE space_id = ? AND metric_id = ? ORDER BY day", spaceId, metricId);
const entriesOf = (db: Db, spaceId: string, metricId: string) =>
  all(
    db,
    `SELECT day, value, currency, tag, note, source, source_key AS key, created_by AS createdBy, created_at AS createdAt
       FROM entries WHERE space_id = ? AND metric_id = ? ORDER BY day, source_key`,
    spaceId,
    metricId,
  );
const countsOf = (db: Db, spaceId: string, appId: string) => {
  const row = db.prepare("SELECT counts, created_by AS createdBy FROM moves WHERE space_id = ? AND source_app_id = ?").get(spaceId, appId) as
    | { counts: string; createdBy: string }
    | undefined;
  return row ? { ...(JSON.parse(row.counts) as Record<string, unknown>), createdBy: row.createdBy } : null;
};
/** The day migration 15 carried balances up to: the day after the move, in UTC. */
const horizonOf = (db: Db) => {
  const { movedAt } = db.prepare("SELECT moved_at AS movedAt FROM moves LIMIT 1").get() as { movedAt: string };
  return new Date(Date.parse(`${movedAt.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
};

/* -------------------------------------------------------------------------
 * Sam's own Money, written as its page wrote it, with every odd value
 * "It never fails" names
 * ---------------------------------------------------------------------- */

function samsMoney(db: Db) {
  const money = heldMoney(db, "s-sam", "m-sam", "u-sam", { settings: { data: { base: "CNY", rate: 7.1 }, at: at(1, 0) } });
  const checking = money.account({ name: "Checking", type: "checking", currency: "USD", opening: 1000, openedOn: "2026-11-01", archived: false }, at(1, 8));
  const card = money.account({ name: `Old card ${"x".repeat(70)}`, type: "credit", currency: "USD", opening: -250.5, openedOn: "2026-11-02", archived: false }, at(2, 9));
  const savings = money.account({ name: "  Savings　", type: "savings", currency: "CNY", opening: 5000, openedOn: "2026-11-03", archived: false }, at(3, 10));
  // A rename moves the row's updated_at, which Money took for the opening's time; Wealth takes created_at.
  money.update(savings, { name: "Savings (joint)" }, at(10, 9));
  // Closed later, kept for its history.
  money.update(card, { archived: true }, at(15, 9));

  // 1 November: an expense written before the account was added, and one after: only the later moves its opening.
  money.tx({ date: "2026-11-01", kind: "expense", amount: 12.5, account: checking, category: "food", note: "Breakfast" }, at(1, 7));
  money.tx({ date: "2026-11-01", kind: "expense", amount: 20, account: checking, category: "groceries" }, at(1, 9));
  // 5 November: a balance written at noon, an expense before it and income after it.
  money.tx({ date: "2026-11-05", kind: "expense", amount: 5, account: checking, category: "transport" }, at(5, 11));
  money.balance({ account: checking, date: "2026-11-05", balance: 950 }, at(5, 12));
  money.tx({ date: "2026-11-05", kind: "income", amount: 100, account: checking, category: "salary" }, at(5, 13));
  // 3 November: income an hour after savings was added, before its rename.
  money.tx({ date: "2026-11-03", kind: "income", amount: 300, account: savings, category: "interest" }, at(3, 11));
  // 7 November: a transfer across currencies, with a note no longer carried.
  money.tx({ date: "2026-11-07", kind: "transfer", amount: 200, account: checking, toAccount: savings, toAmount: 1420, note: "To savings" }, at(7, 10));
  // 9 November: a correction of a negative half cent (Math.round(-0.5) is 0) and an expense of 1.5 cents (-1.5 rounds to -1).
  money.tx({ date: "2026-11-09", kind: "adjust", amount: -0.005, account: checking }, at(9, 10));
  money.tx({ date: "2026-11-09", kind: "expense", amount: 0.015, account: checking, category: "other" }, at(9, 11));
  // Balances written on days nothing moved: the line goes straight between them.
  money.balance({ account: checking, date: "2026-11-12", balance: 900 }, at(12, 12));
  money.balance({ account: checking, date: "2026-11-20", balance: 880 }, at(20, 12));
  // Upcoming: an expense kept on its own day, a transfer not carried; a later balance not carried either.
  money.tx({ date: "2099-03-01", kind: "expense", amount: 50, account: checking, category: "food", note: "Trip" }, at(20, 13));
  money.tx({ date: "2099-03-02", kind: "transfer", amount: 10, account: checking, toAccount: savings }, at(20, 14));
  money.balance({ account: card, date: "2099-01-01", balance: 0 }, at(20, 15));
  // A lost account: an expense of it is not read; a transfer to it moves its other account.
  money.tx({ date: "2026-11-21", kind: "expense", amount: 7, account: "m-sam-acc-gone" }, at(21, 10));
  money.tx({ date: "2026-11-21", kind: "transfer", amount: 30, account: checking, toAccount: "m-sam-acc-gone" }, at(21, 11));
  // Dates checked by pattern alone: 30 February is its month's last day, a 13th month the day it was written.
  money.tx({ date: "2026-02-30", kind: "income", amount: 0.015, account: savings }, at(22, 10));
  money.tx({ date: "2026-13-05", kind: "expense", amount: 3, account: checking, category: "other" }, at(22, 11));
  // Not read: a number as text, an amount of 10^12 cents, a kind Money did not know, a balance with no date.
  money.tx({ date: "2026-11-23", kind: "expense", amount: "12", account: checking }, at(23, 10));
  money.tx({ date: "2026-11-23", kind: "expense", amount: 1e10, account: checking }, at(23, 11));
  money.tx({ date: "2026-11-23", kind: "refund", amount: 4, account: checking }, at(23, 12));
  money.balance({ account: checking, balance: 1 }, at(23, 13));
  // Texts of any length: a category of 50 and a note of 600, cut to 40 and 500.
  money.tx({ date: "2026-11-24", kind: "expense", amount: 1, account: checking, category: "c".repeat(50), note: "n".repeat(600) }, at(24, 10));
  // Budgets in Money's main currency, the last written winning; one with no category and one below 0 not read.
  money.budget({ category: "food", amount: 300 }, at(1, 10));
  money.budget({ category: "transport", amount: 100 }, at(1, 11));
  const later = money.budget({ category: "food", amount: 350 }, at(2, 10));
  money.update(later, { amount: 350 }, at(10, 10));
  money.budget({ category: "", amount: 50 }, at(2, 11));
  money.budget({ category: "groceries", amount: -5 }, at(2, 12));
  return { checking, card, savings };
}

describe("migration 15 on Sam's own Money", () => {
  it("makes an account each, as Money read them: names trimmed and cut, types, currencies, closed ones archived, after the space's metrics", () => {
    const db = serverAt14();
    samsMoney(db);
    migrate(db, upTo(MONEY_MOVED));
    expect(metricsIn(db, "s-sam")).toEqual([
      { id: "k-u000000001", kind: "balance", name: "Checking", currency: "USD", account: "checking", daily: "last", better: "higher", color: "green", model: "log", seenBy: "members", loggers: "members", position: 0, archivedAt: null, createdBy: "u-sam" },
      { id: "k-u000000002", kind: "balance", name: `Old card ${"x".repeat(51)}`, currency: "USD", account: "credit", daily: "last", better: "higher", color: "purple", model: "log", seenBy: "members", loggers: "members", position: 1, archivedAt: at(15, 9), createdBy: "u-sam" },
      { id: "k-u000000003", kind: "balance", name: "Savings (joint)", currency: "CNY", account: "savings", daily: "last", better: "higher", color: "teal", model: "log", seenBy: "members", loggers: "members", position: 2, archivedAt: null, createdBy: "u-sam" },
      { id: "k-u000000004", kind: "spending", name: null, currency: null, account: null, daily: "sum", better: "lower", color: "amber", model: "log", seenBy: "members", loggers: "members", position: 3, archivedAt: null, createdBy: "u-sam" },
      { id: "k-u000000005", kind: "income", name: null, currency: null, account: null, daily: "sum", better: "higher", color: "pink", model: "log", seenBy: "members", loggers: "members", position: 4, archivedAt: null, createdBy: "u-sam" },
    ]);
  });

  it("writes each account's balanceOn on every day its ledger changed, money_ledger where an entry moved it", () => {
    const db = serverAt14();
    samsMoney(db);
    migrate(db, upTo(MONEY_MOVED));
    // Checking: 1000.00 added at 08:00 on 1 November; only the 09:00 expense of 20.00 comes after it.
    expect(pointsOf(db, "s-sam", "k-u000000001")).toEqual([
      { day: "2026-11-01", value: 98_000, source: "money_ledger", createdBy: "u-sam" },
      // 950.00 written at noon, the 5.00 before it left out, the 100.00 after it added.
      { day: "2026-11-05", value: 105_000, source: "money_ledger", createdBy: "u-sam" },
      { day: "2026-11-07", value: 85_000, source: "money_ledger", createdBy: "u-sam" },
      // -0.005 moves nothing, but it moved the day; 0.015 out is one cent.
      { day: "2026-11-09", value: 84_999, source: "money_ledger", createdBy: "u-sam" },
      { day: "2026-11-12", value: 90_000, source: "money", createdBy: "u-sam" },
      { day: "2026-11-20", value: 88_000, source: "money", createdBy: "u-sam" },
      // The transfer to a lost account moves checking all the same.
      { day: "2026-11-21", value: 85_000, source: "money_ledger", createdBy: "u-sam" },
      // 2026-13-05 is the day it was written, 22 November.
      { day: "2026-11-22", value: 84_700, source: "money_ledger", createdBy: "u-sam" },
      { day: "2026-11-24", value: 84_600, source: "money_ledger", createdBy: "u-sam" },
    ]);
    // A day between two balances written on days nothing moved: Wealth's line goes straight, as Money's lineOn did.
    const checking = (pointsOf(db, "s-sam", "k-u000000001") as { day: string; value: number; source: string }[]).map((point) => ({
      day: point.day,
      value: point.value,
      moved: point.source === "money_ledger",
    }));
    expect(["2026-11-12", "2026-11-16", "2026-11-19", "2026-11-20"].map((day) => wealthLineOn(checking, day))).toEqual([90_000, 89_000, 88_250, 88_000]);
    // After a day an entry moved it, flat until the next balance.
    expect(["2026-11-10", "2026-11-11"].map((day) => wealthLineOn(checking, day))).toEqual([84_999, 84_999]);
    // The card: its opening, owed; its balance of 2099 not carried.
    expect(pointsOf(db, "s-sam", "k-u000000002")).toEqual([{ day: "2026-11-02", value: -25_050, source: "money", createdBy: "u-sam" }]);
    // Savings: 1.5 fen of income on 30 February, its month's last day, before the account was added; then its
    // opening, timed by when it was added (10:00), so the income of 11:00 comes after it, though a rename
    // later moved the row's updated_at; then 1,420 yuan from the transfer.
    expect(pointsOf(db, "s-sam", "k-u000000003")).toEqual([
      { day: "2026-02-28", value: 2, source: "money_ledger", createdBy: "u-sam" },
      { day: "2026-11-03", value: 530_000, source: "money_ledger", createdBy: "u-sam" },
      { day: "2026-11-07", value: 672_000, source: "money_ledger", createdBy: "u-sam" },
    ]);
  });

  it("keeps expenses and income as Spending and Income in their account's currency, upcoming ones on their own days", () => {
    const db = serverAt14();
    const { checking } = samsMoney(db);
    migrate(db, upTo(MONEY_MOVED));
    const row = (n: number) => `m-sam-tra-${String(n).padStart(3, "0")}`;
    expect(entriesOf(db, "s-sam", "k-u000000004")).toEqual([
      { day: "2026-11-01", value: 1250, currency: "USD", tag: "food", note: "Breakfast", source: "money", key: row(1), createdBy: "u-sam", createdAt: at(1, 7) },
      { day: "2026-11-01", value: 2000, currency: "USD", tag: "groceries", note: null, source: "money", key: row(2), createdBy: "u-sam", createdAt: at(1, 9) },
      { day: "2026-11-05", value: 500, currency: "USD", tag: "transport", note: null, source: "money", key: row(3), createdBy: "u-sam", createdAt: at(5, 11) },
      { day: "2026-11-09", value: 1, currency: "USD", tag: "other", note: null, source: "money", key: row(8), createdBy: "u-sam", createdAt: at(9, 11) },
      { day: "2026-11-22", value: 300, currency: "USD", tag: "other", note: null, source: "money", key: row(14), createdBy: "u-sam", createdAt: at(22, 11) },
      { day: "2026-11-24", value: 100, currency: "USD", tag: "c".repeat(40), note: "n".repeat(500), source: "money", key: row(18), createdBy: "u-sam", createdAt: at(24, 10) },
      { day: "2099-03-01", value: 5000, currency: "USD", tag: "food", note: "Trip", source: "money", key: row(9), createdBy: "u-sam", createdAt: at(20, 13) },
    ]);
    expect(entriesOf(db, "s-sam", "k-u000000005")).toEqual([
      { day: "2026-02-28", value: 2, currency: "CNY", tag: null, note: null, source: "money", key: row(13), createdBy: "u-sam", createdAt: at(22, 10) },
      { day: "2026-11-03", value: 30_000, currency: "CNY", tag: "interest", note: null, source: "money", key: row(5), createdBy: "u-sam", createdAt: at(3, 11) },
      { day: "2026-11-05", value: 10_000, currency: "USD", tag: "salary", note: null, source: "money", key: row(4), createdBy: "u-sam", createdAt: at(5, 13) },
    ]);
    expect(checking).toBe("m-sam-acc-001");
    // Budgets merge into Spending in Money's main currency, the last written of a category winning.
    expect(all(db, "SELECT category, amount, currency, created_by AS createdBy, updated_at AS updatedAt FROM budgets WHERE space_id = 's-sam' ORDER BY category")).toEqual([
      { category: "food", amount: 35_000, currency: "CNY", createdBy: "u-sam", updatedAt: at(10, 10) },
      { category: "transport", amount: 10_000, currency: "CNY", createdBy: "u-sam", updatedAt: at(1, 11) },
    ]);
  });

  it("shows Sam's moved spending, income and budgets in Wealth's month, each in its own currency, at his rate (step 7)", async () => {
    const db = serverAt14();
    samsMoney(db);
    migrate(db);
    const { app, errors } = testApp({ db, config: testConfig(), now: () => new Date("2026-11-25T04:00:00.000Z") });
    const response = await app.request("http://hearth.example.com/api/spaces/s-sam/wealth", { headers: as("sam@example.com") });
    expect(response.status).toBe(200);
    const { month, rate } = wealthSchema.parse(await response.json());
    expect([month.from, month.to, rate]).toEqual(["2026-11-01", "2026-11-30", 7.1]);
    const exact = (currency: "USD" | "CNY", amount: number) => ({ byCurrency: [{ currency, amount }], sum: { currency, amount, approximate: false } });
    const [spending, income] = month.flows;
    expect(spending?.metric.id).toBe("k-u000000004");
    // November's expenses, all in dollars: the one of 2099 is no month's yet.
    expect(spending?.total).toEqual(exact("USD", 4151));
    // Each budget in Money's main currency, yuan, what was spent in dollars ≈ at 7.1; Money's keys first.
    expect(spending?.categories).toEqual([
      { category: "food", spent: { byCurrency: [{ currency: "USD", amount: 1250 }], sum: { currency: "CNY", amount: 8875, approximate: true } }, budget: { category: "food", amount: 35_000, currency: "CNY" } },
      { category: "groceries", spent: exact("USD", 2000), budget: null },
      { category: "transport", spent: { byCurrency: [{ currency: "USD", amount: 500 }], sum: { currency: "CNY", amount: 3550, approximate: true } }, budget: { category: "transport", amount: 10_000, currency: "CNY" } },
      { category: "other", spent: exact("USD", 301), budget: null },
      { category: "c".repeat(40), spent: exact("USD", 100), budget: null },
    ]);
    expect(spending?.budgets).toEqual({
      limit: exact("CNY", 45_000),
      spent: { byCurrency: [{ currency: "USD", amount: 1750 }], sum: { currency: "CNY", amount: 12_425, approximate: true } },
    });
    expect(spending?.outside).toEqual(exact("USD", 2401));
    // Income in both currencies: ≈ in Sam's own, yuan.
    expect(income?.metric.id).toBe("k-u000000005");
    expect(income?.total).toEqual({
      byCurrency: [
        { currency: "USD", amount: 10_000 },
        { currency: "CNY", amount: 30_000 },
      ],
      sum: { currency: "CNY", amount: 101_000, approximate: true },
    });
    expect(errors).toEqual([]);
  });

  it("carries the rate and Sam's currency, and counts what it could not carry, never a value", () => {
    const db = serverAt14();
    samsMoney(db);
    migrate(db, upTo(MONEY_MOVED));
    expect(all(db, "SELECT cny_per_usd AS rate FROM spaces WHERE id = 's-sam'")).toEqual([{ rate: 7.1 }]);
    expect(all(db, "SELECT currency FROM users WHERE id = 'u-sam'")).toEqual([{ currency: "CNY" }]);
    expect(countsOf(db, "s-sam", "m-sam")).toEqual({
      accounts: 3,
      // Ten expenses and income kept, the upcoming one among them, and three transfers and corrections in balances.
      entries: 13,
      upcoming: 1,
      notes: 1,
      // A balance and a transfer dated 2099.
      later: 2,
      after: horizonOf(db),
      // An expense of a lost account, a number as text, 10^12 cents, a kind Money did not know, a balance with no
      // date, and two budgets.
      unread: 7,
      // The card's name, a category and a note.
      shortened: 3,
      dates: 2,
      rateDropped: false,
      seenBy: "members",
      listed: [],
      createdBy: "u-sam",
    });
  });
});

/* -------------------------------------------------------------------------
 * Groups: who could open each Money sees what was moved, and no one else
 * ---------------------------------------------------------------------- */

function familyAndFlat(db: Db) {
  // Family's first Money, added "Only me for now" with Lin given view and Kim nothing, left out for the assistant.
  const first = heldMoney(db, "family", "m-fam-1", "u-sam", {
    access: "none",
    exceptions: { "u-lin": "view" },
    assistant: 0,
    settings: { data: { base: "USD", rate: 7 }, at: at(1, 0) },
  });
  const fund = first.account({ name: "Family fund", type: "savings", currency: "USD", opening: 200, openedOn: "2026-11-01", archived: false }, at(1, 8));
  first.tx({ date: "2026-11-02", kind: "expense", amount: 20, account: fund, category: "kids" }, at(2, 9));
  // Family's second Money, which every member could change, with a newer rate.
  const second = heldMoney(db, "family", "m-fam-2", "u-sam", { access: "edit", settings: { data: { rate: 6.9 }, at: at(5, 0) } });
  const card = second.account({ name: "Groceries card", type: "credit", currency: "CNY", opening: -100, openedOn: "2026-11-01", archived: false }, at(1, 9), "u-lin");
  second.tx({ date: "2026-11-03", kind: "expense", amount: 50, account: card, category: "groceries" }, at(3, 9), "u-lin");
  second.tx({ date: "2026-11-04", kind: "income", amount: 10, account: card, category: "refund" }, at(4, 9), "u-kim");
  // Flat's Money, which no member could open, with a rate out of range.
  const flat = heldMoney(db, "flat", "m-flat", "u-sam", { access: "none", settings: { data: { base: "CNY", rate: 5000 }, at: at(1, 0) } });
  flat.account({ name: "Bills", type: "checking", currency: "CNY", opening: 80, openedOn: "2026-11-01", archived: false }, at(1, 8));
  // Lin's own Money, removed from her space, never configured.
  const lins = heldMoney(db, "s-lin", "m-lin", "u-lin", { removedAt: at(20, 0) });
  const wallet = lins.account({ name: "Wallet", type: "cash", currency: "CNY", opening: 30, openedOn: "2026-11-01", archived: false }, at(1, 8));
  lins.tx({ date: "2026-11-02", kind: "expense", amount: 3, account: wallet, category: "food" }, at(2, 8));
  // Ana's own Money: she has chosen yuan already, and keeps it.
  heldMoney(db, "s-ana", "m-ana", "u-ana", { settings: { data: { base: "USD" }, at: at(1, 0) } }).account(
    { name: "Ana's checking", type: "checking", currency: "USD", opening: 1, openedOn: "2026-11-01", archived: false },
    at(1, 8),
  );
}

describe("migration 15 on groups' Moneys", () => {
  it("gives a group's Money that not everyone could open to exactly those who could, and lets its changers log it", () => {
    const db = serverAt14();
    familyAndFlat(db);
    migrate(db, upTo(MONEY_MOVED));
    expect(metricsIn(db, "family").map(({ id, kind, name, model, seenBy, loggers, archivedAt }) => ({ id, kind, name, model, seenBy, loggers, archivedAt }))).toEqual([
      // Seen by its owners and Lin, as only they could open the first Money; logged by its owners, as only they could change it.
      { id: "k-u000000001", kind: "balance", name: "Family fund", model: "hidden", seenBy: "listed", loggers: "owners", archivedAt: null },
      { id: "k-u000000002", kind: "balance", name: "Groceries card", model: "log", seenBy: "members", loggers: "members", archivedAt: null },
      // Each audience its own pair: the first Money's Spending, hidden from the model as it was; the second's.
      { id: "k-u000000003", kind: "spending", name: null, model: "hidden", seenBy: "listed", loggers: "owners", archivedAt: null },
      { id: "k-u000000004", kind: "spending", name: null, model: "log", seenBy: "members", loggers: "members", archivedAt: null },
      { id: "k-u000000005", kind: "income", name: null, model: "log", seenBy: "members", loggers: "members", archivedAt: null },
    ]);
    expect(all(db, "SELECT metric_id AS metricId, user_id AS userId, may_log AS mayLog, created_by AS createdBy FROM metric_people ORDER BY metric_id")).toEqual([
      { metricId: "k-u000000001", userId: "u-lin", mayLog: 0, createdBy: "u-sam" },
      { metricId: "k-u000000003", userId: "u-lin", mayLog: 0, createdBy: "u-sam" },
    ]);
    // Each entry by whoever wrote it in Money.
    expect(entriesOf(db, "family", "k-u000000004").map(({ value, currency, createdBy }) => ({ value, currency, createdBy }))).toEqual([{ value: 5000, currency: "CNY", createdBy: "u-lin" }]);
    expect(pointsOf(db, "family", "k-u000000002")).toEqual([
      { day: "2026-11-01", value: -10_000, source: "money", createdBy: "u-lin" },
      { day: "2026-11-03", value: -15_000, source: "money_ledger", createdBy: "u-lin" },
      { day: "2026-11-04", value: -14_000, source: "money_ledger", createdBy: "u-kim" },
    ]);
    // The newest rate in range among Family's Moneys; Flat's, out of range, not carried.
    expect(all(db, "SELECT id, cny_per_usd AS rate FROM spaces WHERE kind = 'group' ORDER BY id")).toEqual([
      { id: "family", rate: 6.9 },
      { id: "flat", rate: null },
    ]);
    expect(countsOf(db, "family", "m-fam-1")).toMatchObject({ accounts: 1, entries: 1, seenBy: "listed", listed: ["u-lin"], rateDropped: false });
    expect(countsOf(db, "family", "m-fam-2")).toMatchObject({ accounts: 1, entries: 2, seenBy: "members", listed: [] });
    // Flat's Money, which no member could open, is its owners' alone.
    expect(metricsIn(db, "flat").map(({ name, seenBy, loggers }) => ({ name, seenBy, loggers }))).toEqual([{ name: "Bills", seenBy: "owners", loggers: "owners" }]);
    expect(countsOf(db, "flat", "m-flat")).toMatchObject({ seenBy: "owners", listed: [], rateDropped: true });
  });

  it("archives a removed Money's accounts and its Spending, and sets each person's currency from their own Money where they chose none", () => {
    const db = serverAt14();
    familyAndFlat(db);
    migrate(db, upTo(MONEY_MOVED));
    expect(metricsIn(db, "s-lin").map(({ kind, name, archivedAt }) => ({ kind, name, archivedAt }))).toEqual([
      { kind: "balance", name: "Wallet", archivedAt: at(20, 0) },
      { kind: "spending", name: null, archivedAt: at(20, 0) },
    ]);
    // Lin's Money showed dollars, never changed; Kim had none; Ana chose yuan herself.
    expect(all(db, "SELECT id, currency FROM users ORDER BY id")).toEqual([
      { id: "u-ana", currency: "CNY" },
      { id: "u-kim", currency: null },
      { id: "u-lin", currency: "USD" },
      { id: "u-sam", currency: null },
    ]);
    // Never configured: 7.2, what Money showed.
    expect(all(db, "SELECT cny_per_usd AS rate FROM spaces WHERE id = 's-lin'")).toEqual([{ rate: 7.2 }]);
  });

  it("is read through SEEN by exactly those people, with the notice for owners alone", async () => {
    const db = serverAt14();
    familyAndFlat(db);
    migrate(db);
    const { app, errors } = testApp({ db, config: testConfig(), now: () => new Date("2026-12-02T04:00:00.000Z") });
    const call = (who: string, path: string, init: RequestInit = {}) =>
      app.request(`http://hearth.example.com${path}`, { ...init, headers: as(who, init.body ? { "content-type": "application/json" } : {}) });
    const names = async (who: string, spaceId: string) => {
      const response = await call(who, `/api/spaces/${spaceId}/metrics`);
      return response.status === 200 ? ((await response.json()) as { metrics: { id: string }[] }).metrics.map((metric) => metric.id) : response.status;
    };
    expect(await names("sam@example.com", "family")).toEqual(["k-u000000001", "k-u000000002", "k-u000000003", "k-u000000004", "k-u000000005"]);
    expect(await names("lin@example.com", "family")).toEqual(["k-u000000001", "k-u000000002", "k-u000000003", "k-u000000004", "k-u000000005"]);
    expect(await names("kim@example.com", "family")).toEqual(["k-u000000002", "k-u000000004", "k-u000000005"]);
    expect(await names("sam@example.com", "flat")).toEqual(["k-u000000001"]);
    expect(await names("ana@example.com", "flat")).toEqual([]);
    expect((await call("kim@example.com", "/api/spaces/family/metrics/k-u000000001/entries")).status).toBe(404);
    // Lin sees the fund but may not log it; the card she may.
    const balance = (metricId: string) => JSON.stringify({ day: "2026-12-01", balances: [{ metricId, value: 100, key: `lin-${metricId}` }] });
    expect((await call("lin@example.com", "/api/spaces/family/balances", { method: "POST", body: balance("k-u000000001") })).status).toBe(403);
    expect((await call("lin@example.com", "/api/spaces/family/balances", { method: "POST", body: balance("k-u000000002") })).status).toBe(201);
    // Ana sees nothing of Flat's Wealth; Sam reads it, with the notice of the move: the owners alone see it, as only
    // they could open Money, and the rate was not carried.
    expect((await call("ana@example.com", "/api/spaces/flat/wealth")).status).toBe(404);
    const flat: Wealth = wealthSchema.parse(await (await call("sam@example.com", "/api/spaces/flat/wealth")).json());
    expect(flat.notices).toEqual([expect.objectContaining({ accounts: 1, seenBy: "owners", listed: [], rateDropped: true })]);
    expect(flat.rate).toBeNull();
    const family: Wealth = wealthSchema.parse(await (await call("sam@example.com", "/api/spaces/family/wealth")).json());
    expect(family.notices.map((notice) => [notice.seenBy, notice.listed])).toEqual([
      ["listed", ["u-lin"]],
      ["members", []],
    ]);
    expect(wealthSchema.parse(await (await call("lin@example.com", "/api/spaces/family/wealth")).json()).notices).toEqual([]);
    // Money's held rows are counted nowhere now, and named in no session.
    const session = (await (await call("sam@example.com", "/api/session")).json()) as { spaces: Record<string, unknown>[] };
    expect(sessionSchema.parse(session).spaces).toHaveLength(3);
    expect(session.spaces.filter((space) => "held" in space)).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("follows each member's exception: whoever one kept out of Money sees nothing, and whoever could only open it does not log", async () => {
    const db = serverAt14();
    // Every member could open the kids' fund but Kim, kept out; Lin could change it.
    heldMoney(db, "family", "m-fam-a", "u-sam", { access: "view", exceptions: { "u-kim": "none", "u-lin": "edit" } }).account(
      { name: "Kids' fund", type: "savings", currency: "USD", opening: 50, openedOn: "2026-11-01", archived: false },
      at(1, 8),
    );
    // Every member could change the house account but Lin, who could only open it.
    heldMoney(db, "family", "m-fam-b", "u-sam", { access: "edit", exceptions: { "u-lin": "view" } }).account(
      { name: "House", type: "checking", currency: "CNY", opening: 100, openedOn: "2026-11-01", archived: false },
      at(1, 8),
    );
    // Every member could open the holiday account; Lin alone could change it.
    heldMoney(db, "family", "m-fam-c", "u-sam", { access: "view", exceptions: { "u-lin": "edit" } }).account(
      { name: "Holiday", type: "savings", currency: "USD", opening: 20, openedOn: "2026-11-01", archived: false },
      at(1, 8),
    );
    migrate(db);
    expect(metricsIn(db, "family").map(({ id, name, seenBy, loggers }) => ({ id, name, seenBy, loggers }))).toEqual([
      { id: "k-u000000001", name: "Kids' fund", seenBy: "listed", loggers: "members" },
      { id: "k-u000000002", name: "House", seenBy: "members", loggers: "owners" },
      { id: "k-u000000003", name: "Holiday", seenBy: "members", loggers: "owners" },
    ]);
    expect(all(db, "SELECT metric_id AS metricId, user_id AS userId, may_log AS mayLog FROM metric_people ORDER BY metric_id, user_id")).toEqual([
      { metricId: "k-u000000001", userId: "u-lin", mayLog: 1 },
      { metricId: "k-u000000002", userId: "u-kim", mayLog: 1 },
      { metricId: "k-u000000003", userId: "u-lin", mayLog: 1 },
    ]);

    const { app, errors } = testApp({ db, config: testConfig(), now: () => new Date("2026-12-02T04:00:00.000Z") });
    const call = (who: string, path: string, init: RequestInit = {}) =>
      app.request(`http://hearth.example.com${path}`, { ...init, headers: as(who, init.body ? { "content-type": "application/json" } : {}) });
    const seen = async (who: string) =>
      ((await (await call(who, "/api/spaces/family/metrics")).json()) as { metrics: { id: string }[] }).metrics.map((metric) => metric.id);
    const update = async (who: string, metricId: string) =>
      (
        await call(who, "/api/spaces/family/balances", {
          method: "POST",
          body: JSON.stringify({ day: "2026-12-01", balances: [{ metricId, value: 100, key: `${who}-${metricId}` }] }),
        })
      ).status;
    expect(await seen("lin@example.com")).toEqual(["k-u000000001", "k-u000000002", "k-u000000003"]);
    expect(await seen("kim@example.com")).toEqual(["k-u000000002", "k-u000000003"]);
    expect((await call("kim@example.com", "/api/spaces/family/metrics/k-u000000001/entries")).status).toBe(404);
    expect([await update("lin@example.com", "k-u000000001"), await update("lin@example.com", "k-u000000002"), await update("lin@example.com", "k-u000000003")]).toEqual([
      201, 403, 201,
    ]);
    expect([await update("kim@example.com", "k-u000000002"), await update("kim@example.com", "k-u000000003")]).toEqual([201, 403]);
    expect(errors).toEqual([]);
  });
});

/* -------------------------------------------------------------------------
 * What it never does: fail, lose or change a held row, or leave a mark
 * ---------------------------------------------------------------------- */

describe("migration 15, whatever Money's store took", () => {
  it("reads names with white space and NUL characters, and an empty one as none", () => {
    const db = serverAt14();
    const money = heldMoney(db, "s-kim", "m-kim", "u-kim");
    money.account({ name: "\u0000Kim's\u0000 pocket ", type: "cash", currency: "USD", opening: 1, openedOn: "2026-11-01" }, at(1, 8));
    money.account({ name: "   ", type: "wallet", currency: "EUR", opening: "lots", openedOn: "someday" }, at(1, 9));
    money.account({ type: 3, currency: null }, at(1, 10));
    const backslash = money.account({ name: "A\\u0000B", type: "cash", currency: "CNY", opening: 2, openedOn: "2026-11-01" }, at(1, 11));
    money.tx({ date: "2026-11-02", kind: "expense", amount: 1, account: backslash, note: "\u0000", category: "\u0000food" }, at(2, 8));
    migrate(db, upTo(MONEY_MOVED));
    expect(all(db, "SELECT name, account, currency FROM metrics WHERE space_id = 's-kim' AND kind = 'balance' ORDER BY position")).toEqual([
      { name: "Kim's pocket", account: "cash", currency: "USD" },
      // An unknown type is "other", an unknown currency US dollars; no opening is 0, on the day the row was written.
      { name: null, account: "other", currency: "USD" },
      { name: null, account: "other", currency: "USD" },
      // A backslash typed before "u0000" is text, kept.
      { name: "A\\u0000B", account: "cash", currency: "CNY" },
    ]);
    expect(all(db, "SELECT day, value FROM entries WHERE space_id = 's-kim' AND metric_id = 'k-u000000002'")).toEqual([{ day: "2026-11-01", value: 0 }]);
    expect(all(db, "SELECT tag, note FROM entries WHERE space_id = 's-kim' AND source_key LIKE 'm-kim-tra-%'")).toEqual([{ tag: "food", note: null }]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("leaves out amounts of 10^12 cents or more however large, below zero too, and counts them", () => {
    const db = serverAt14();
    const money = heldMoney(db, "s-kim", "m-kim", "u-kim");
    const wallet = money.account({ name: "Wallet", type: "cash", currency: "USD", opening: 10, openedOn: "2026-11-01" }, at(1, 8));
    // An opening owed beyond any balance is not carried: the account starts at 0.
    const loan = money.account({ name: "Loan", type: "loan", currency: "USD", opening: -1e17, openedOn: "2026-11-01" }, at(1, 9));
    // Amounts whose cents fall below the smallest whole number SQLite keeps, or beyond any number at all.
    money.tx({ date: "2026-11-02", kind: "expense", amount: 1e17, account: wallet }, at(2, 8));
    money.tx({ date: "2026-11-02", kind: "adjust", amount: -1e17, account: wallet }, at(2, 9));
    money.tx({ date: "2026-11-02", kind: "transfer", amount: 1e17, account: wallet, toAccount: loan, toAmount: 5 }, at(2, 10));
    money.tx({ date: "2026-11-02", kind: "expense", amount: 1e307, account: wallet }, at(2, 11));
    money.tx({ date: "2026-11-02", kind: "adjust", amount: -1e307, account: wallet }, at(2, 12));
    money.balance({ account: wallet, date: "2026-11-03", balance: -1e17 }, at(3, 8));
    money.tx({ date: "2026-11-04", kind: "income", amount: 2.5, account: wallet }, at(4, 8));
    migrate(db, upTo(MONEY_MOVED));
    expect(pointsOf(db, "s-kim", "k-u000000001")).toEqual([
      { day: "2026-11-01", value: 1000, source: "money", createdBy: "u-kim" },
      { day: "2026-11-04", value: 1250, source: "money_ledger", createdBy: "u-kim" },
    ]);
    expect(pointsOf(db, "s-kim", "k-u000000002")).toEqual([{ day: "2026-11-01", value: 0, source: "money", createdBy: "u-kim" }]);
    // The loan's opening, five entries and a balance.
    expect(countsOf(db, "s-kim", "m-kim")).toMatchObject({ accounts: 2, entries: 1, unread: 7 });
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("reads the first 5000 rows of each collection, as Money did, and counts the rest", () => {
    const db = serverAt14();
    const money = heldMoney(db, "s-kim", "m-kim", "u-kim");
    const account = money.account({ name: "Busy", type: "checking", currency: "USD", opening: 0, openedOn: "2026-01-01" }, "2026-01-01T00:00:00.000Z");
    const many = db.transaction(() => {
      for (let n = 0; n < 5002; n += 1) {
        const when = new Date(Date.parse("2026-01-01T01:00:00.000Z") + n * 60_000).toISOString();
        money.tx({ date: when.slice(0, 10), kind: "expense", amount: 1, account, category: "food" }, when);
      }
    });
    many();
    migrate(db, upTo(MONEY_MOVED));
    expect(all(db, "SELECT count(*) AS n, sum(value) AS total FROM entries WHERE space_id = 's-kim' AND source = 'money' AND metric_id <> 'k-u000000001'")).toEqual([{ n: 5000, total: 500_000 }]);
    const points = pointsOf(db, "s-kim", "k-u000000001");
    expect(points[points.length - 1]).toMatchObject({ value: -500_000 });
    expect(countsOf(db, "s-kim", "m-kim")).toMatchObject({ entries: 5000, unread: 2 });
  });

  it("changes no held row, leaves the schema a new database has, and keeps an older build out", () => {
    const db = serverAt14();
    samsMoney(db);
    familyAndFlat(db);
    const held = ["held_apps", "space_apps", "app_rows", "app_settings", "app_access"].map((table) => all(db, `SELECT * FROM ${table} ORDER BY rowid`));
    expect(migrate(db, upTo(MONEY_MOVED)).map((migration) => migration.id)).toEqual([MONEY_MOVED]);
    expect(["held_apps", "space_apps", "app_rows", "app_settings", "app_access"].map((table) => all(db, `SELECT * FROM ${table} ORDER BY rowid`))).toEqual(held);
    expect(all(db, "SELECT name FROM sqlite_temp_master")).toEqual([]);
    expect(all(db, "PRAGMA foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    const fresh = openDatabase(":memory:");
    migrate(fresh, upTo(MONEY_MOVED));
    expect(schema(db)).toEqual(schema(fresh));
    expect(() => migrate(db, upTo(14))).toThrow(/newer build/);
  });

  it("moves nothing on a server that held no Money", () => {
    const db = serverAt14();
    migrate(db, upTo(MONEY_MOVED));
    for (const table of ["metrics", "entries", "metric_people", "budgets", "moves"]) expect(all(db, `SELECT * FROM ${table}`), table).toEqual([]);
    expect(all(db, "SELECT count(*) AS n FROM spaces WHERE cny_per_usd IS NOT NULL")).toEqual([{ n: 0 }]);
  });

  it("moves three spaces' Moneys of 5000 entries in well under the deploy's 30 seconds", () => {
    const db = serverAt14();
    const fill = db.transaction(() => {
      for (const spaceId of ["s-sam", "s-lin", "s-kim"]) {
        const money = heldMoney(db, spaceId, `m-${spaceId}`, `u-${spaceId.slice(2)}`);
        const accounts = ["a", "b", "c"].map((name) => money.account({ name, type: "checking", currency: "USD", opening: 100, openedOn: "2021-01-05" }, "2021-01-05T10:00:00.000Z"));
        for (let n = 0; n < 5000; n += 1) {
          const when = new Date(Date.parse("2021-01-05T10:00:00.000Z") + Math.floor((n / 5000) * 1800) * 86_400_000 + (n % 1440) * 60_000).toISOString();
          money.tx({ date: when.slice(0, 10), kind: n % 7 === 0 ? "transfer" : "expense", amount: 12.34, account: accounts[n % 3], toAccount: accounts[(n + 1) % 3], category: "food" }, when);
        }
      }
    });
    fill();
    const started = performance.now();
    migrate(db, upTo(MONEY_MOVED));
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(all(db, "SELECT count(*) AS n FROM moves")).toEqual([{ n: 3 }]);
    // Writing the 15,000 rows takes longer than the move, and longer than vitest's five seconds while every test file runs at once.
  }, 60_000);
});

/* -------------------------------------------------------------------------
 * Random ledgers, against Money's own code
 * ---------------------------------------------------------------------- */

type MoneyRow = Record<string, unknown> & { id: string; createdAt: string; updatedAt: string };

/**
 * Money's ledger as its page worked it out (catalog/money/page.html:609-706
 * before #25), ported line for line: `buildLedgers`, `balanceOn` and
 * `lineOn`, over rows as its store listed them (by created_at, then as
 * written).
 */
function moneyLedger(accounts: readonly MoneyRow[], txs: readonly MoneyRow[], snaps: readonly MoneyRow[]) {
  const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  const cents = (value: unknown) => (isNum(value) ? Math.round(value * 100) : 0);
  const dayOf = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);
  const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  const upTo = (days: readonly string[], day: string) => {
    let lo = 0;
    let hi = days.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((days[mid] ?? "") <= day) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const effects = (tx: MoneyRow): [unknown, number][] => {
    const amount = isNum(tx.amount) ? tx.amount : 0;
    if (tx.kind === "expense") return [[tx.account, -Math.abs(amount)]];
    if (tx.kind === "income") return [[tx.account, Math.abs(amount)]];
    if (tx.kind === "transfer") return [[tx.account, -Math.abs(amount)], [tx.toAccount, Math.abs(isNum(tx.toAmount) ? tx.toAmount : amount)]];
    if (tx.kind === "adjust") return [[tx.account, amount]];
    return [];
  };
  type Ledger = { open: string; opening: number; moves: [string, number, string][]; byDay: Map<string, MoneyRow>; days: string[]; sums: number[]; snaps: [string, number, string][]; snapDays: string[] };
  const ledgers = new Map<string, Ledger>();
  for (const account of accounts) {
    ledgers.set(account.id, { open: dayOf(account.openedOn) ?? dayOf(account.createdAt) ?? "", opening: cents(account.opening), moves: [], byDay: new Map(), days: [], sums: [], snaps: [], snapDays: [] });
  }
  for (const tx of txs) {
    for (const [id, amount] of effects(tx)) {
      const ledger = typeof id === "string" ? ledgers.get(id) : undefined;
      if (ledger) ledger.moves.push([dayOf(tx.date) ?? dayOf(tx.createdAt) ?? "", cents(amount), tx.createdAt]);
    }
  }
  for (const snap of snaps) {
    const ledger = typeof snap.account === "string" ? ledgers.get(snap.account) : undefined;
    const day = dayOf(snap.date);
    if (ledger && day && isNum(snap.balance)) ledger.byDay.set(day, snap);
  }
  for (const [id, ledger] of ledgers) {
    ledger.moves.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    ledger.days = ledger.moves.map(([day]) => day);
    ledger.sums = [0];
    for (const [, amount] of ledger.moves) ledger.sums.push((ledger.sums[ledger.sums.length - 1] ?? 0) + amount);
    const written: [string, number, string][] = [...ledger.byDay].map(([day, snap]) => [day, cents(snap.balance), snap.updatedAt]);
    const account = accounts.find((candidate) => candidate.id === id);
    if (!ledger.byDay.has(ledger.open)) written.push([ledger.open, ledger.opening, account?.updatedAt ?? ""]);
    ledger.snaps = written.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    ledger.snapDays = ledger.snaps.map(([day]) => day);
  }
  const balanceOn = (id: string, day: string) => {
    const ledger = ledgers.get(id);
    if (!ledger) return 0;
    const known = upTo(ledger.snapDays, day);
    const moved = ledger.sums[upTo(ledger.days, day)] ?? 0;
    if (known > 0) {
      const [from, balance, written] = ledger.snaps[known - 1] ?? ["", 0, ""];
      const end = upTo(ledger.days, from);
      let sameDay = 0;
      for (let i = end - 1; i >= 0 && ledger.days[i] === from; i--) if ((ledger.moves[i]?.[2] ?? "") > written) sameDay += ledger.moves[i]?.[1] ?? 0;
      return balance + sameDay + moved - (ledger.sums[end] ?? 0);
    }
    return moved;
  };
  const firstDay = (id: string) => {
    const ledger = ledgers.get(id);
    const days = [ledger?.days[0], ledger?.snapDays[0]].filter((day): day is string => Boolean(day));
    return days.length ? (days.sort()[0] ?? null) : null;
  };
  const lineOn = (id: string, day: string) => {
    const ledger = ledgers.get(id);
    if (!ledger) return 0;
    const first = firstDay(id);
    const on = first && day < first ? first : day;
    const known = upTo(ledger.snapDays, on);
    if (known > 0 && known < ledger.snaps.length) {
      const [fromDay, from] = ledger.snaps[known - 1] ?? ["", 0];
      const [toDay, to] = ledger.snaps[known] ?? ["", 0];
      if (fromDay !== on && upTo(ledger.days, fromDay) === upTo(ledger.days, toDay)) {
        return Math.round(from + ((to - from) * daysBetween(fromDay, on)) / daysBetween(fromDay, toDay));
      }
    }
    return balanceOn(id, on);
  };
  /** The days an account's ledger changed: its entries' and its balances', its opening among them. */
  const changed = (id: string) => [...new Set([...(ledgers.get(id)?.days ?? []), ...(ledgers.get(id)?.snapDays ?? [])])].sort();
  /** Whether Money's line, from this day of its balances, drew on from a balance written on a day an entry also moved. */
  const writtenAndMoved = (id: string, day: string) => Boolean(ledgers.get(id)?.byDay.has(day) || ledgers.get(id)?.open === day) && Boolean(ledgers.get(id)?.days.includes(day));
  return { balanceOn, lineOn, changed, writtenAndMoved };
}

/** A small generator of the same numbers for the same seed, so that a failure is found again. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("migration 15 on random ledgers", () => {
  it("writes Money's own balanceOn on every day each ledger changed, and Wealth's line is lineOn but where the plan says", () => {
    let points = 0;
    let lineDays = 0;
    let differences = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const next = random(seed);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
      const db = serverAt14();
      const money = heldMoney(db, "s-sam", "m-sam", "u-sam");
      const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
      const time = (d: number) => new Date(Date.UTC(2026, 0, 1) + d * 86_400_000 + Math.floor(next() * 1440) * 60_000).toISOString();
      const rows: { collection: string; row: MoneyRow }[] = [];
      const write = (collection: "account" | "tx" | "balance", data: Record<string, unknown>, when: string, updated = when) => {
        const id = money[collection](data, when);
        if (updated !== when) money.update(id, {}, updated);
        rows.push({ collection, row: { ...data, id, createdAt: when, updatedAt: updated } });
        return id;
      };
      const accounts = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, n) => {
        const open = Math.floor(next() * 60);
        return write("account", { name: `Account ${n}`, type: "checking", currency: pick(["USD", "CNY"]), opening: Math.round(next() * 200_000) / 100 - 300, openedOn: day(open), archived: false }, time(open));
      });
      for (let n = 0; n < 40; n += 1) {
        const d = Math.floor(next() * 90);
        const amount = Math.round(next() * 100_000) / (next() < 0.3 ? 1000 : 100);
        if (next() < 0.25) {
          const when = time(d);
          write("balance", { account: pick(accounts), date: day(d), balance: Math.round((next() - 0.3) * 500_000) / 100 }, when, next() < 0.3 ? `${day(d)}T23:59:00.000Z` : when);
        } else {
          const kind = pick(["expense", "income", "transfer", "adjust"]);
          const data: Record<string, unknown> = { date: day(d), kind, amount: kind === "adjust" && next() < 0.5 ? -amount : amount, account: pick(accounts) };
          if (kind === "transfer") {
            data.toAccount = next() < 0.1 ? "lost" : pick(accounts);
            if (next() < 0.5) data.toAmount = Math.round(next() * 100_000) / 100;
          }
          write("tx", data, time(d));
        }
      }
      migrate(db, upTo(MONEY_MOVED));
      // As Money's store listed them: by created_at, then as written.
      const listed = (collection: string) =>
        rows
          .map((entry, index) => ({ ...entry, index }))
          .filter((entry) => entry.collection === collection)
          .sort((a, b) => (a.row.createdAt < b.row.createdAt ? -1 : a.row.createdAt > b.row.createdAt ? 1 : a.index - b.index))
          .map((entry) => entry.row);
      const ledger = moneyLedger(listed("account"), listed("tx"), listed("balance"));
      const metricOf = new Map(
        (all(db, "SELECT id, name FROM metrics WHERE space_id = 's-sam' AND kind = 'balance'") as { id: string; name: string }[]).map((row) => [row.name, row.id]),
      );
      accounts.forEach((account, index) => {
        const metricId = metricOf.get(`Account ${index}`) ?? "";
        const moved = pointsOf(db, "s-sam", metricId) as { day: string; value: number; source: string }[];
        expect(moved.map((point) => point.day), `seed ${seed}`).toEqual(ledger.changed(account));
        for (const point of moved) {
          points += 1;
          expect(point.value, `seed ${seed} ${account} ${point.day}`).toBe(ledger.balanceOn(account, point.day));
        }
        const days = moved.map((point) => ({ day: point.day, value: point.value, moved: point.source === "money_ledger" }));
        for (let d = -5; d < 100; d += 1) {
          lineDays += 1;
          const want = ledger.lineOn(account, day(d));
          const got = wealthLineOn(days, day(d));
          if (got === want) continue;
          differences += 1;
          // Where they differ, Money drew on from a balance written on a day an entry also moved, and Wealth stays flat.
          const from = [...days].reverse().find((point) => point.day <= day(d));
          expect(from && ledger.writtenAndMoved(account, from.day), `seed ${seed} ${account} ${day(d)}`).toBe(true);
          expect(got).toBe(from?.value);
        }
      });
      db.close();
    }
    expect(points).toBeGreaterThan(3000);
    expect(differences).toBeLessThan(lineDays / 50);
    // 120 databases migrated one after another: more than vitest's five seconds while every test file runs at once.
  }, 30_000);
});
