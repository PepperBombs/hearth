/**
 * `SEEN`, the one rule of who sees which number (docs/quantified.md, "Data
 * model", step 5 for its first part): each person sees every metric of a
 * space they are in, whole, and nothing of any other space; a marker in
 * Lin's numbers reaches no answer Sam gets. Then the test that reads the
 * source ("Where the SQL lives"): no file but `src/numbers/*.ts`,
 * `src/github/store.ts` (step 8) and the migrations has a statement about
 * the tables of numbers and GitHub Trending's; every statement
 * there names its space, or reads through `${SEEN}`, or is an INSERT that
 * binds `@spaceId` to `space_id`; and every `${SEEN}` but `leaderboard.ts`'s
 * (step 14) is read with `detail = 'all'`, so that the second part of SEEN,
 * which gives a leaderboard's totals alone, reaches no earlier reader.
 * Step 6 added who sees a group's money (`seen_by`, `metric_people`), step
 * 10 Today and rest days to the routes the marker is looked for in, step 12
 * the file of one's numbers (`/api/me/numbers.csv`), step 13 the chat's
 * tools: what Sam's model is told, what he is sent and what his
 * conversations keep hold nothing of Lin's; step 14 adds the leaderboard's
 * places here.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "../db/migrations";
import { NOT_HERE, numbersChat, type Call, type Sent, type Turn } from "../model/test-chat";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { SEEN } from "./seen";
import { expectRefusal, numbersWorld, type NumbersWorld } from "./test-numbers";

describe("SEEN's first part", () => {
  let w: NumbersWorld;
  beforeEach(() => {
    w = numbersWorld();
  });

  const seenBy = (userId: string) =>
    w.db.prepare(`WITH seen AS (${SEEN}) SELECT space_id, metric_id, detail, via FROM seen ORDER BY space_id, metric_id`).all({ viewer: userId });

  it("gives each person every metric of every space they are in, whole, and nothing of another's own space", async () => {
    const linsSleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const linsSteps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    const samsWeight = await w.define(SAM, w.samsSpace, { kind: "weight" });
    // A group's account, as Wealth will hold one (step 6 narrows who sees a group's money).
    w.db
      .prepare(
        `INSERT INTO metrics (space_id, id, created_by, kind, currency, daily, better, color, created_at, updated_at)
         VALUES (?, 'k-account001', ?, 'balance', 'USD', 'last', 'higher', 'green', ?, ?)`,
      )
      .run(w.family, w.sam.id, "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
    const row = (spaceId: string, metricId: string) => ({ space_id: spaceId, metric_id: metricId, detail: "all", via: null });
    const sorted = (rows: ReturnType<typeof row>[]) => rows.sort((a, b) => `${a.space_id} ${a.metric_id}`.localeCompare(`${b.space_id} ${b.metric_id}`));

    expect(seenBy(w.lin.id)).toEqual(sorted([row(w.linsSpace, linsSleep), row(w.linsSpace, linsSteps), row(w.family, "k-account001")]));
    expect(seenBy(w.sam.id)).toEqual(sorted([row(w.samsSpace, samsWeight), row(w.family, "k-account001")]));
    expect(seenBy(w.kim.id)).toEqual([row(w.family, "k-account001")]);
    expect(seenBy(w.noa.id)).toEqual([]);

    // Leaving the group takes its metrics out of what the person sees.
    w.db.prepare("DELETE FROM space_members WHERE space_id = ? AND user_id = ?").run(w.family, w.kim.id);
    expect(seenBy(w.kim.id)).toEqual([]);
  });

  it("lets a marker in Lin's numbers, her metric's own name, her times and IDs reach no answer Sam gets", async () => {
    const MARKER = "7f3a9c";
    await w.setZone(LIN, "Asia/Shanghai");
    const metricId = await w.define(LIN, w.linsSpace, { kind: "own", name: `Marker ${MARKER}`, unit: `u${MARKER}` });
    const entry = await w.log(LIN, w.linsSpace, metricId, {
      key: `key-${MARKER}`,
      day: "2026-12-01",
      at: "2026-12-01T07:05:00+08:00",
      value: 1234.5,
      tag: `tag-${MARKER}`,
      note: `note-${MARKER}`,
    });
    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    await w.log(SAM, w.samsSpace, samsSleep, { key: "sam-1", day: "2026-12-01", value: 400 });

    // Her account too, with a balance of the marker's digits, and her spending with its category, note and budget.
    const account = await w.define(LIN, w.linsSpace, { kind: "balance", name: `Account ${MARKER}`, currency: "CNY" });
    await w.log(LIN, w.linsSpace, account, { key: `balance-${MARKER}`, day: "2026-12-01", value: 7_300_123 });
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending" });
    await w.log(LIN, w.linsSpace, spending, { key: `spent-${MARKER}`, day: "2026-12-01", value: 4_300_457, currency: "CNY", tag: `cat-${MARKER}`, note: `paid-${MARKER}` });
    const budget = `/api/spaces/${w.linsSpace}/metrics/${spending}/budgets/cat-${MARKER}`;
    expect((await w.call(LIN, "PUT", budget, { amount: 5_100_789, currency: "CNY" })).status).toBe(204);
    // And her rest days for the marker's metric, and Sam's own.
    const rested = await w.call(LIN, "POST", "/api/me/rest-days", { from: "2026-11-28", to: "2026-11-29", metricId, reason: "ill" });
    expect(rested.status).toBe(201);
    const restDay = ((await rested.json()) as { id: string }).id;
    expect((await w.call(SAM, "POST", "/api/me/rest-days", { from: "2026-11-28", to: "2026-11-28" })).status).toBe(201);

    // Money as the file of one's numbers writes it too: in yuan, not fen.
    const secrets = [MARKER, metricId, account, spending, entry.id, restDay, "07:05:00+08:00", "1234.5", "7300123", "4300457", "5100789", "73001.23", "43004.57"];
    const answers: { asked: string; body: string }[] = [];
    for (const path of [
      "/api/session",
      "/api/today",
      "/api/me/rest-days",
      "/api/me/numbers.csv",
      `/api/spaces/${w.samsSpace}/metrics`,
      `/api/spaces/${w.samsSpace}/metrics/${samsSleep}/entries`,
      `/api/spaces/${w.samsSpace}/metrics/${samsSleep}/days?from=2026-11-01&to=2026-12-31`,
      `/api/spaces/${w.samsSpace}/wealth?range=all`,
      `/api/spaces/${w.samsSpace}/balances?day=2026-12-01`,
      `/api/spaces/${w.family}/metrics`,
      `/api/spaces/${w.family}/people`,
      `/api/spaces/${w.family}/wealth`,
      `/api/spaces/${w.family}/balances?day=2026-12-01`,
      `/api/spaces/${w.family}/my-entries`,
      `/api/spaces/${w.linsSpace}/metrics`,
      `/api/spaces/${w.linsSpace}/metrics/${metricId}/entries`,
      `/api/spaces/${w.linsSpace}/metrics/${metricId}/days?from=2026-11-01&to=2026-12-31&by=month`,
      `/api/spaces/${w.linsSpace}/wealth?range=all`,
      `/api/spaces/${w.linsSpace}/balances?day=2026-12-01`,
      `/api/spaces/${w.samsSpace}/metrics/${metricId}/entries`,
      `/api/spaces/${w.samsSpace}/metrics/${account}/days?from=2026-11-01&to=2026-12-31`,
      `/api/spaces/${w.linsSpace}/metrics/${spending}/entries`,
      `/api/spaces/${w.samsSpace}/metrics/${spending}/entries`,
    ]) {
      for (const who of [SAM, KIM, NOA]) answers.push({ asked: `${who} ${path}`, body: await (await w.call(who, "GET", path)).text() });
    }
    expect(answers.filter(({ body }) => body.includes("not_found")).length).toBeGreaterThan(0);
    for (const { asked, body } of answers) {
      for (const secret of secrets) expect(body.includes(secret), `${secret} in ${asked}: ${body}`).toBe(false);
    }
    // Lin herself reads them all.
    const own = await (await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/metrics/${metricId}/entries`)).text();
    for (const secret of [MARKER, entry.id, "07:05:00+08:00", "1234.5"]) expect(own).toContain(secret);
    const linsWealth = await (await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/wealth`)).text();
    for (const secret of ["7300123", "4300457", "5100789", `cat-${MARKER}`]) expect(linsWealth).toContain(secret);
    const linsToday = await (await w.call(LIN, "GET", "/api/today")).text();
    for (const secret of [MARKER, metricId, "1234.5", "7300123"]) expect(linsToday).toContain(secret);
    expect(await (await w.call(LIN, "GET", "/api/me/rest-days")).text()).toContain(restDay);
    const linsFile = await (await w.call(LIN, "GET", "/api/me/numbers.csv")).text();
    for (const secret of [MARKER, metricId, account, spending, entry.id, "07:05:00+08:00", "1234.5", "73001.23", "43004.57"]) expect(linsFile).toContain(secret);
    await expectRefusal(await w.call(SAM, "DELETE", `/api/me/rest-days/${restDay}`), 404, "not_found");
    expect(await (await w.call(LIN, "GET", "/api/me/rest-days")).text()).toContain(restDay);
    for (const who of [SAM, KIM, NOA]) {
      await expectRefusal(await w.call(who, "PUT", budget, { amount: 1, currency: "CNY" }), 404, "not_found");
      await expectRefusal(await w.call(who, "DELETE", budget), 404, "not_found");
    }
    await expectRefusal(await w.call(SAM, "PATCH", `/api/spaces/${w.linsSpace}/entries/${entry.id}`, { note: "Seen" }), 404, "not_found");
    await expectRefusal(
      await w.call(SAM, "POST", `/api/spaces/${w.linsSpace}/balances`, { day: "2026-12-01", balances: [{ metricId: account, value: 1, key: "sam-1" }] }),
      404,
      "not_found",
    );
    expect(w.errors).toEqual([]);
  });
});

describe("SEEN's first part, through the chat's tools", () => {
  const MARKER = "7f3a9c";

  /** All Hearth told a model in a request: everything but what the model said itself, which the request repeats. */
  const toldIn = (sent: Sent) =>
    JSON.stringify([(sent.body.messages as { role: string }[]).filter((message) => message.role !== "assistant"), sent.body.tools]);

  /** All a turn gave the person's side: what their model was told, and what their browser was sent. */
  const givenBy = (turn: Turn) => [...turn.requests.map(toldIn), JSON.stringify(turn.events)].join("\n");

  it("gives Sam's chats and his model nothing of Lin's: her metrics and entries are not there for them, as those of no one are not", async () => {
    const w = await numbersChat();
    // Lin's numbers, each open to her own model: a metric with the marker in its name and unit, her account, her spending.
    const metricId = await w.define(LIN, w.linsSpace, { kind: "own", name: `Marker ${MARKER}`, unit: `u${MARKER}`, target: 4321.5, model: "read" });
    const entry = await w.log(LIN, w.linsSpace, metricId, {
      key: `key-${MARKER}`,
      day: "2026-12-01",
      at: "2026-12-01T07:05:00+08:00",
      value: 1234.5,
      tag: `tag-${MARKER}`,
      note: `note-${MARKER}`,
    });
    const account = await w.define(LIN, w.linsSpace, { kind: "balance", name: `Account ${MARKER}`, currency: "CNY", model: "read" });
    await w.log(LIN, w.linsSpace, account, { key: `balance-${MARKER}`, day: "2026-12-01", value: 7_300_123 });
    const spending = await w.define(LIN, w.linsSpace, { kind: "spending", model: "read" });
    await w.log(LIN, w.linsSpace, spending, { key: `spent-${MARKER}`, day: "2026-12-01", value: 4_300_457, currency: "CNY", tag: `cat-${MARKER}`, note: `paid-${MARKER}` });
    const range = { from: "2026-11-01", to: "2026-12-31", by: "month" };

    // Her own model reads them and logs one more, in her own conversation: so they would be found, were they given.
    const hers = await w.ask(LIN, w.linsSpace, [
      ["read_numbers", { metrics: [metricId, account, spending], ...range }],
      ["log", { metric: metricId, value: 5100.789, note: `said-${MARKER}` }],
    ]);
    const herChatEntry = (hers.results[1] as { entry: string }).entry;
    const given = givenBy(hers);
    for (const secret of [`Marker ${MARKER}`, `u${MARKER}`, `Account ${MARKER}`, `cat-${MARKER}`, metricId, account, spending, herChatEntry, "1234.5", "4321.5", "73001.23", "43004.57", "5100.789"]) {
      expect(given, secret).toContain(secret);
    }
    const before = JSON.stringify([await w.entries(LIN, w.linsSpace, metricId), await w.entries(LIN, w.linsSpace, account), await w.entries(LIN, w.linsSpace, spending)]);

    // Sam's own, so that his model has something it may read.
    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep", model: "read" });
    await w.log(SAM, w.samsSpace, samsSleep, { key: "sam-1", day: "2026-11-30", value: 400 });

    /** What a model might try with a metric's and two entries' IDs. */
    const tries = (metric: string, balance: string, flow: string, first: string, second: string): Call[] => [
      ["read_numbers", { metrics: [metric], ...range }],
      ["read_numbers", { metrics: [balance, flow], ...range }],
      // With one it may read: the whole call is refused.
      ["read_numbers", { metrics: [samsSleep, metric], ...range }],
      ["log", { metric, value: 1 }],
      ["log", { metric: balance, value: 1, currency: "CNY" }],
      ["log", { metric: flow, value: 1, tag: "food", again: true }],
      ["change_entry", { entry: first, value: 1 }],
      ["change_entry", { entry: second, note: "Seen" }],
    ];
    const notLogged = "entry: This conversation logged no entry with that ID; older entries are changed on their metric's page.";
    const refusals = [NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE, notLogged, notLogged];
    const secrets = [MARKER, metricId, account, spending, entry.id, herChatEntry, "07:05:00+08:00", "1234.5", "4321.5", "7300123", "4300457", "73001.23", "43004.57", "5100.789"];

    // In his own space, and in the group he shares with her. Her own model, too, reaches her own numbers from her own space alone.
    for (const [who, space] of [
      [SAM, w.samsSpace],
      [SAM, w.family],
      [LIN, w.family],
    ] as const) {
      const turn = await w.ask(who, space, tries(metricId, account, spending, entry.id, herChatEntry));
      expect(turn.results, `${who} in ${space}`).toEqual(refusals);
      expect(turn.actions).toEqual([]);
      // The same tries with IDs that are no one's are answered word for word alike: nothing says that hers are there.
      const made = await w.ask(who, space, tries("k-0000000000", "k-1111111111", "k-2222222222", "e-0000000000", "e-1111111111"));
      expect(made.results).toEqual(turn.results);
      if (who === SAM) {
        const all = [givenBy(turn), givenBy(made), JSON.stringify(await w.kept(SAM, space, turn.chatId)), JSON.stringify(await w.kept(SAM, space, made.chatId))].join("\n");
        for (const secret of secrets) expect(all.includes(secret), `${secret} in what ${who} got in ${space}: ${all}`).toBe(false);
      }
    }
    // What is his own his model does read.
    const own = await w.ask(SAM, w.samsSpace, [["read_numbers", { metrics: [samsSleep], ...range }]]);
    expect(own.results).toMatchObject([{ metrics: [{ metric: samsSleep, periods: [{ start: "2026-11-01", value: 6.67, mean: 6.67, days: 1 }] }] }]);
    // Neither of her conversations is his to read, and nothing of hers was changed or added to.
    for (const path of [`/api/spaces/${w.linsSpace}/chats`, `/api/spaces/${w.linsSpace}/chats/${hers.chatId}`, `/api/spaces/${w.samsSpace}/chats/${hers.chatId}`, `/api/spaces/${w.family}/chats/${hers.chatId}`]) {
      await expectRefusal(await w.call(SAM, "GET", path), 404, "not_found");
    }
    expect(JSON.stringify([await w.entries(LIN, w.linsSpace, metricId), await w.entries(LIN, w.linsSpace, account), await w.entries(LIN, w.linsSpace, spending)])).toBe(before);
    expect(w.errors).toEqual([]);
  });

  it("gives a member's chat nothing of a group's account that its owners alone see, or that lists others", async () => {
    const w = await numbersChat();
    await w.saveModel(KIM);
    const open = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD", model: "read" });
    const owners = await w.define(SAM, w.family, { kind: "balance", name: `Savings ${MARKER}`, currency: "USD", seenBy: "owners", model: "read" });
    const listed = await w.define(SAM, w.family, {
      kind: "balance",
      name: `Trust ${MARKER}`,
      currency: "USD",
      seenBy: "listed",
      people: [{ userId: w.kim.id, mayLog: false }],
      model: "read",
    });
    await w.log(SAM, w.family, open, { key: "open-1", day: "2026-11-30", value: 120_000 });
    await w.log(SAM, w.family, owners, { key: "owners-1", day: "2026-11-30", value: 7_300_123 });
    await w.log(SAM, w.family, listed, { key: "listed-1", day: "2026-11-30", value: 4_300_457 });
    const range = { from: "2026-11-30", to: "2026-12-01", by: "day" };
    const tries = (first: string, second: string): Call[] => [
      ["read_numbers", { metrics: [first], ...range }],
      ["read_numbers", { metrics: [open, second], ...range }],
      ["log", { metric: first, value: 1 }],
      ["log", { metric: second, value: 1 }],
    ];
    // Lin sees the open account alone; Kim that and the one that lists her; Sam, an owner, all three.
    const lins = await w.ask(LIN, w.family, [tries(owners, listed), [["read_numbers", { metrics: [open], ...range }]]]);
    expect(lins.results.slice(0, 4)).toEqual([NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE]);
    expect((await w.ask(LIN, w.family, tries("k-0000000000", "k-1111111111"))).results).toEqual(lins.results.slice(0, 4));
    expect(lins.results[4]).toMatchObject({ metrics: [{ metric: open, name: "Joint", periods: [{ start: "2026-11-30", value: 1200, days: 1 }] }] });
    for (const secret of [MARKER, owners, listed, "73001.23", "43004.57", "7300123", "4300457"]) {
      expect(givenBy(lins).includes(secret), `${secret} in what Lin got: ${givenBy(lins)}`).toBe(false);
    }

    const kims = await w.ask(KIM, w.family, [
      ["read_numbers", { metrics: [owners], ...range }],
      ["log", { metric: owners, value: 1 }],
      ["read_numbers", { metrics: [open, listed], ...range }],
    ]);
    expect(kims.results.slice(0, 2)).toEqual([NOT_HERE, NOT_HERE]);
    expect(givenBy(kims)).toContain(`Trust ${MARKER}`);
    expect(givenBy(kims)).toContain("43004.57");
    for (const secret of [`Savings ${MARKER}`, owners, "73001.23", "7300123"]) {
      expect(givenBy(kims).includes(secret), `${secret} in what Kim got: ${givenBy(kims)}`).toBe(false);
    }

    const sams = await w.ask(SAM, w.family, [["read_numbers", { metrics: [open, owners, listed], ...range }]]);
    for (const secret of [`Savings ${MARKER}`, `Trust ${MARKER}`, "73001.23", "43004.57"]) expect(givenBy(sams)).toContain(secret);
    expect((await w.entries(SAM, w.family, owners)).map((entry) => entry.value)).toEqual([7_300_123]);
    expect((await w.entries(SAM, w.family, listed)).map((entry) => entry.value)).toEqual([4_300_457]);
    expect(w.errors).toEqual([]);
  });
});

describe("SEEN's first part, by who sees a group's money", () => {
  let w: NumbersWorld;
  let everyone: string;
  let owners: string;
  let listed: string;
  beforeEach(async () => {
    w = numbersWorld();
    const account = (name: string, audience: object) => w.define(SAM, w.family, { kind: "balance", name, currency: "USD", ...audience });
    everyone = await account("Joint account", {});
    owners = await account("Savings for later", { seenBy: "owners" });
    listed = await account("Household", { seenBy: "listed", people: [{ userId: w.lin.id, mayLog: true }] });
    for (const [metricId, key] of [[everyone, "a"], [owners, "b"], [listed, "c"]] as const) {
      await w.log(SAM, w.family, metricId, { key, day: "2026-12-01", value: 100_00 });
    }
  });
  const seenBy = (userId: string) =>
    (w.db.prepare(`WITH seen AS (${SEEN}) SELECT metric_id FROM seen WHERE space_id = 'family' AND detail = 'all' ORDER BY metric_id`).all({ viewer: userId }) as { metric_id: string }[]).map(
      (row) => row.metric_id,
    );
  const sorted = (ids: string[]) => [...ids].sort();

  it("gives its owners every one, every member one seen by its members, and a listed one to those it lists alone", async () => {
    expect(seenBy(w.sam.id)).toEqual(sorted([everyone, owners, listed]));
    expect(seenBy(w.lin.id)).toEqual(sorted([everyone, listed]));
    expect(seenBy(w.kim.id)).toEqual([everyone]);
    expect(seenBy(w.noa.id)).toEqual([]);
    // Kim, unlisted, gets 404 for the listed account and the owners' one, by every route, as for what is not there.
    for (const metricId of [listed, owners]) {
      for (const [method, path, body] of [
        ["GET", `/api/spaces/${w.family}/metrics/${metricId}/entries`, undefined],
        ["GET", `/api/spaces/${w.family}/metrics/${metricId}/days?from=2026-12-01&to=2026-12-01`, undefined],
        ["POST", `/api/spaces/${w.family}/metrics/${metricId}/entries`, { key: "kim-1", day: "2026-12-01", value: 1 }],
        ["POST", `/api/spaces/${w.family}/balances`, { day: "2026-12-01", balances: [{ metricId, value: 1, key: "kim-2" }] }],
      ] as const) {
        await expectRefusal(await w.call(KIM, method, path, body), 404, "not_found");
      }
    }
    const kims = (await (await w.call(KIM, "GET", `/api/spaces/${w.family}/wealth`)).json()) as { accounts: { metric: { id: string } }[] };
    expect(kims.accounts.map((account) => account.metric.id)).toEqual([everyone]);
    expect(w.errors).toEqual([]);
  });

  it("lets Lin see the listed account until she leaves, and not when she is added again, until an owner lists her again", async () => {
    expect(seenBy(w.lin.id)).toContain(listed);
    w.db.prepare("DELETE FROM space_members WHERE space_id = 'family' AND user_id = ?").run(w.lin.id);
    expect(seenBy(w.lin.id)).toEqual([]);
    w.db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES ('family', ?, 'member', ?)").run(w.lin.id, "2026-12-01T05:00:00.000Z");
    expect(seenBy(w.lin.id)).toEqual([everyone]);
    expect((await w.call(SAM, "PATCH", `/api/spaces/${w.family}/metrics/${listed}`, { people: [{ userId: w.lin.id, mayLog: false }] })).status).toBe(200);
    expect(seenBy(w.lin.id)).toEqual(sorted([everyone, listed]));
  });

  it("follows the account's audience and the person's role as they change, at once", async () => {
    expect((await w.call(SAM, "PATCH", `/api/spaces/${w.family}/metrics/${listed}`, { seenBy: "members" })).status).toBe(200);
    expect(seenBy(w.kim.id)).toEqual(sorted([everyone, listed]));
    expect((await w.call(SAM, "PATCH", `/api/spaces/${w.family}/metrics/${everyone}`, { seenBy: "owners" })).status).toBe(200);
    expect(seenBy(w.kim.id)).toEqual([listed]);
    // Made an owner, Kim sees every one; a member again, as before.
    w.db.prepare("UPDATE space_members SET role = 'owner' WHERE space_id = 'family' AND user_id = ?").run(w.kim.id);
    expect(seenBy(w.kim.id)).toEqual(sorted([everyone, owners, listed]));
    w.db.prepare("UPDATE space_members SET role = 'member' WHERE space_id = 'family' AND user_id = ?").run(w.kim.id);
    expect(seenBy(w.kim.id)).toEqual([listed]);
  });

  it("tells who is named on an account to those who see it alone", async () => {
    const people = async (who: string) =>
      ((await (await w.call(who, "GET", `/api/spaces/${w.family}/metrics`)).json()) as { metrics: { id: string; people: unknown[] }[] }).metrics.map((metric) => [metric.id, metric.people]);
    expect(await people(LIN)).toEqual(expect.arrayContaining([[listed, [{ userId: w.lin.id, mayLog: true }]]]));
    expect((await people(KIM)).map(([id]) => id)).toEqual([everyone]);
    expect(JSON.stringify(await people(KIM))).not.toContain(w.lin.id);
  });
});

/* -------------------------------------------------------------------------
 * The source: where the SQL about numbers lives
 * ---------------------------------------------------------------------- */

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every TypeScript file below a folder, as a path relative to SOURCE with forward slashes. */
function sourceFiles(folder = SOURCE): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(entry.name) ? [path.relative(SOURCE, file).split(path.sep).join("/")] : [];
  });
}

/** The tables of numbers, and from migration 16 GitHub Trending's: every table migration 13, `numbers`, or a later one creates. */
const NUMBERS_TABLES = MIGRATIONS.filter((migration) => migration.id >= 13).flatMap((migration) =>
  [...migration.sql.matchAll(/CREATE TABLE (\w+)/g)].map((match) => match[1] ?? ""),
);

/**
 * A statement about one of them: FROM, JOIN, INTO or UPDATE (UPDATE OR IGNORE too) before its
 * name, quoted or not, with its schema's name or not (`"entries"`, `main.entries`), since
 * "entries" is an ordinary word in the code.
 */
const ABOUT_NUMBERS = new RegExp(
  `\\b(FROM|JOIN|INTO|UPDATE(\\s+OR\\s+\\w+)?)\\s+((main|temp)\\s*\\.\\s*)?["'\`[]?(${NUMBERS_TABLES.join("|")})\\b`,
  "i",
);

/**
 * Where SQL about numbers may be: the files of src/numbers, but tests, and
 * GitHub Trending's store, src/github/store.ts (step 8); and the
 * migrations, which create the tables.
 */
const isSqlFile = (file: string) => (/^numbers\/[^/]+\.ts$/.test(file) || file === "github/store.ts") && !file.endsWith(".test.ts");

/** The code of a file without its comments. */
function codeOf(file: string): string {
  return readFileSync(path.join(SOURCE, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([;,{}()])\s*\/\/.*$/gm, "$1");
}

/** Every string of the code between backticks, double quotes or single quotes: where its SQL is. */
const stringsOf = (code: string) =>
  [...code.matchAll(/`([^`]*)`|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");

/** The statements about numbers in a file's strings. */
const statementsIn = (file: string) => stringsOf(codeOf(file)).filter((text) => ABOUT_NUMBERS.test(text) && /\b(SELECT|INSERT|UPDATE|DELETE)\b/.test(text));

/** Splits a list of SQL expressions at its commas, but not at those inside parentheses. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts;
}

/** Whether an INSERT names `space_id` among its columns with `@spaceId` in that place of its values. */
function insertBindsSpace(statement: string): boolean {
  const match = /INSERT\s+(?:OR\s+\w+\s+)?INTO\s+\w+\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*)\)\s*$/i.exec(statement.trim());
  if (!match) return false;
  const columns = splitTopLevel(match[1] ?? "");
  const values = splitTopLevel(match[2] ?? "");
  const at = columns.indexOf("space_id");
  return at >= 0 && columns.length === values.length && values[at] === "@spaceId";
}

/** A statement's SQL without its comments, from "--" to the end of a line, which name nothing. */
const sqlOf = (statement: string) => statement.replace(/--[^\n]*/g, "");

/**
 * Whether a statement names its space: `space_id = @spaceId` or
 * `source_space_id = @spaceId`, a read through `${SEEN}`, or an INSERT
 * binding `@spaceId` to `space_id`; in its SQL, not in a comment.
 */
const namesItsSpace = (statement: string) => {
  const sql = sqlOf(statement);
  return /\b(source_)?space_id = @spaceId\b/.test(sql) || sql.includes("${SEEN}") || insertBindsSpace(sql);
};

/** Whether a statement that reads through SEEN takes its rows whole alone, in its SQL, not in a comment. */
const readsSeenWhole = (statement: string) => {
  const sql = sqlOf(statement);
  return !sql.includes("${SEEN}") || sql.includes("detail = 'all'");
};

describe("the SQL about numbers", () => {
  const files = sourceFiles();
  const checked = files.filter((file) => !file.endsWith(".test.ts"));
  const sqlFiles = checked.filter(isSqlFile);

  it("is looked for in the whole of the server's source, about every table of numbers", () => {
    expect(NUMBERS_TABLES).toEqual(expect.arrayContaining(["metrics", "entries", "github_spaces", "github_repos", "github_hidden", "github_prefs"]));
    expect(files).toEqual(expect.arrayContaining(["app.ts", "groups/members.ts", "model/chats.ts", "numbers/store.ts", "numbers/seen.ts", "numbers/series.ts", "github/routes.ts", "github/runs.ts"]));
    expect(sqlFiles).toEqual(expect.arrayContaining(["numbers/store.ts", "numbers/seen.ts", "numbers/series.ts", "numbers/routes.ts", "github/store.ts"]));
    expect(sqlFiles.filter((file) => file.startsWith("github/"))).toEqual(["github/store.ts"]);
    expect(checked.length).toBeGreaterThan(25);
  });

  it("would be found, and its rules would catch a statement that breaks them", () => {
    for (const statement of [
      "DELETE FROM metrics WHERE id = ?",
      "SELECT * FROM entries e WHERE e.id = ?",
      "INSERT OR IGNORE INTO entries (id) VALUES (?)",
      "UPDATE metrics SET name = ?",
      "SELECT 1 FROM spaces s JOIN entries e ON e.space_id = s.id",
      "select value from\n  entries",
      // SQLite's other ways of writing the same: a conflict clause, a quoted name, the schema's name.
      "UPDATE OR IGNORE entries SET value = 0",
      'SELECT value FROM "entries"',
      "DELETE FROM [metrics] WHERE id = ?",
      "SELECT * FROM `metrics`",
      "SELECT value FROM main.entries",
    ]) {
      expect(ABOUT_NUMBERS.test(statement), statement).toBe(true);
    }
    for (const text of ["SELECT * FROM chat_entries", "Object.entries(row)", "the entries of a conversation", "deletes the group's metrics", "update or delete them"]) {
      expect(ABOUT_NUMBERS.test(text), text).toBe(false);
    }
    // A statement is found in a string of any of the three quotes.
    expect(stringsOf("db.prepare('SELECT * FROM entries WHERE id = ?'); run(\"x\", `y`);")).toEqual(["SELECT * FROM entries WHERE id = ?", "x", "y"]);
    for (const statement of [
      "SELECT * FROM entries e WHERE e.space_id = @spaceId AND e.id = @entryId",
      "DELETE FROM metrics WHERE space_id = @spaceId",
      "INSERT INTO entries (space_id, id, value) VALUES (@spaceId, @id, (SELECT max(value) FROM entries WHERE space_id = @spaceId))",
      "INSERT INTO metrics (id, space_id) VALUES (@id, @spaceId)",
      "SELECT x.id FROM leaderboard_metrics l JOIN metrics x ON x.id = l.metric_id WHERE l.source_space_id = @spaceId",
    ]) {
      expect(namesItsSpace(statement), statement).toBe(true);
    }
    for (const statement of [
      "SELECT * FROM entries WHERE metric_id = @metricId",
      "SELECT * FROM entries WHERE space_id = @otherSpace",
      "INSERT INTO entries (space_id, id) VALUES (@otherSpace, @spaceId)",
      "INSERT INTO entries (id, value) VALUES (@spaceId, 1)",
      "INSERT INTO entries (space_id, id) SELECT space_id, id FROM entries WHERE id = @id",
      // A comment in the SQL names nothing.
      "SELECT * FROM entries -- not space_id = @spaceId\n WHERE metric_id = @metricId",
      "-- ${SEEN} is not read here\nSELECT * FROM entries WHERE metric_id = @metricId",
    ]) {
      expect(namesItsSpace(statement), statement).toBe(false);
    }
    expect(readsSeenWhole("WITH seen AS (${SEEN}) SELECT 1 FROM seen s WHERE s.detail = 'all'")).toBe(true);
    expect(readsSeenWhole("WITH seen AS (${SEEN}) SELECT metric_id FROM seen")).toBe(false);
    expect(readsSeenWhole("WITH seen AS (${SEEN}) SELECT metric_id FROM seen -- no detail = 'all' here")).toBe(false);
  });

  it("is in src/numbers, GitHub Trending's store and the migrations alone", () => {
    expect(checked.filter((file) => !isSqlFile(file) && file !== "db/migrations.ts" && ABOUT_NUMBERS.test(codeOf(file)))).toEqual([]);
    // Comments too: no other file even says where in the tables a number is.
    expect(checked.filter((file) => !isSqlFile(file) && file !== "db/migrations.ts" && ABOUT_NUMBERS.test(readFileSync(path.join(SOURCE, file), "utf8")))).toEqual([]);
  });

  it("names its space in every statement, or reads through SEEN, which alone starts from the viewer's memberships", () => {
    const statements = sqlFiles.flatMap((file) => statementsIn(file).map((statement) => ({ file, statement })));
    expect(statements.length).toBeGreaterThanOrEqual(15);
    // SEEN itself is the one fragment that crosses spaces, from the viewer's own memberships.
    expect(statements.filter(({ statement }) => statement === SEEN).map(({ file }) => file)).toEqual(["numbers/seen.ts"]);
    expect(SEEN).toContain("JOIN space_members m ON m.space_id = x.space_id AND m.user_id = @viewer");
    for (const { file, statement } of statements) {
      if (statement === SEEN) continue;
      expect(namesItsSpace(statement), `${file}: ${statement}`).toBe(true);
    }
  });

  it("reads through SEEN with detail = 'all' everywhere but the leaderboard's, and uses SEEN in statements alone", () => {
    for (const file of checked) {
      const code = codeOf(file);
      if (file !== "numbers/leaderboard.ts") {
        for (const text of stringsOf(code)) expect(readsSeenWhole(text), `${file}: ${text}`).toBe(true);
      }
      // Outside a statement, SEEN is only defined, exported or imported: never joined to text some other way.
      const loose = code
        .replace(/\$\{SEEN\}/g, "")
        .replace(/export const SEEN = /g, "")
        .replace(/import \{[^}]*\} from "[^"]*";/g, "");
      expect(/\bSEEN\b/.test(loose), file).toBe(false);
    }
    const reads = checked.flatMap((file) => stringsOf(codeOf(file)).filter((text) => text.includes("${SEEN}")));
    expect(reads.length).toBeGreaterThanOrEqual(3);
  });
});
