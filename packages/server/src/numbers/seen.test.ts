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
 * conversations keep hold nothing of Lin's. Step 14 added SEEN's second
 * part, a place on a group's leaderboard: who sees it (a member who was in
 * the group when its person last said so, nobody outside it), that it gives
 * its totals on that leaderboard and nothing through any other route or
 * the chat, each way of taking it back, and the triggers under it. The
 * totals themselves are numbers/leaderboard.test.ts's.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { leaderboardSchema, myLeaderboardsSchema, type Leaderboard, type LeaderboardPeriod } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "../db/migrations";
import { NOT_HERE, numbersChat, type Call, type Sent, type Turn } from "../model/test-chat";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { SEEN, seenEntry, seenMetric, seenMetrics } from "./seen";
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
 * SEEN's second part: a place on a group's leaderboard (step 14)
 * ---------------------------------------------------------------------- */

/** What the tests of places ask of a world: its leaderboards as people are sent them, and places put on and shown. */
function places(w: NumbersWorld) {
  /** A group's leaderboard as a person is sent it. */
  const board = async (who: string, group: string = w.family, period?: LeaderboardPeriod): Promise<Leaderboard> => {
    const response = await w.call(who, "GET", `/api/spaces/${group}/leaderboard${period ? `?period=${period}` : ""}`);
    expect(response.status, await response.clone().text()).toBe(200);
    return leaderboardSchema.parse(await response.json());
  };
  /** Whose totals a person is given on it, each with its kind: "steps lin 8000". */
  const given = async (who: string, group: string = w.family, period?: LeaderboardPeriod) =>
    (await board(who, group, period)).cards.flatMap((card) => card.lines.map((line) => `${card.kind} ${line.name} ${line.total}`));
  /** Puts a metric on, naming whom the body says: as the dialog would, the group's other members as the route gives them. */
  const putOn = async (who: string, metricId: string, body: { today?: boolean; members?: string[] } = {}, group: string = w.family) =>
    w.call(who, "PUT", `/api/spaces/${group}/leaderboard/${metricId}`, {
      today: body.today ?? false,
      members: body.members ?? (await board(who, group)).members.map((member) => member.id),
    });
  const on = async (who: string, metricId: string, body: { today?: boolean; members?: string[] } = {}, group: string = w.family) => {
    const response = await putOn(who, metricId, body, group);
    expect(response.status, await response.clone().text()).toBe(204);
  };
  /** "Show {names}". */
  const show = (who: string, members: string[], group: string = w.family) => w.call(who, "POST", `/api/spaces/${group}/leaderboard/confirm`, { members });
  /** The rows of SEEN's second part a person is given, sorted: "space metric via group". */
  const seenPlaces = (userId: string) =>
    (w.db.prepare(`WITH seen AS (${SEEN}) SELECT space_id, metric_id, via FROM seen WHERE detail = 'leaderboard'`).all({ viewer: userId }) as { space_id: string; metric_id: string; via: string }[])
      .map((row) => `${row.space_id} ${row.metric_id} via ${row.via}`)
      .sort();
  const stored = () => w.db.prepare("SELECT space_id, created_by, kind, metric_id FROM leaderboard_metrics ORDER BY space_id, created_by, kind").all();
  /** The group Flat, Lin's, with Kim in it: one that the server's owner is not in. */
  const flat = () => {
    w.db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES ('flat', 'group', 'Flat', ?, '2026-02-01T00:00:00.000Z')").run(w.lin.id);
    const join = w.db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES ('flat', ?, ?, ?)");
    join.run(w.lin.id, "owner", "2026-02-01T00:00:00.000Z");
    join.run(w.kim.id, "member", "2026-02-02T00:00:00.000Z");
    return "flat";
  };
  const add = async (owner: string, who: string, group: string = w.family) => {
    const response = await w.call(owner, "POST", `/api/spaces/${group}/members`, { email: who });
    expect(await response.json()).toEqual({ outcome: "added" });
  };
  const remove = async (by: string, memberId: string, group: string = w.family, body?: unknown) => {
    const response = await w.call(by, "DELETE", `/api/spaces/${group}/members/${memberId}`, body);
    expect(response.status, await response.clone().text()).toBe(204);
  };
  return { board, given, putOn, on, show, seenPlaces, stored, flat, add, remove };
}

describe("SEEN's second part: a place on a group's leaderboard", () => {
  let w: NumbersWorld;
  let p: ReturnType<typeof places>;
  let steps: string;
  // 04:00 UTC on Tuesday 1 December 2026, everyone's days UTC's: Monday the 30th is over for all.
  beforeEach(async () => {
    w = numbersWorld();
    p = places(w);
    steps = await w.define(LIN, w.linsSpace, { kind: "steps" });
    await w.log(LIN, w.linsSpace, steps, { key: "monday", day: "2026-11-30", value: 8000 });
  });

  it("gives a member another's place on their group's leaderboard, there and nowhere else, and its person no row of their own", async () => {
    for (const person of [w.sam, w.lin, w.kim, w.noa]) expect(p.seenPlaces(person.id)).toEqual([]);
    await p.on(LIN, steps);

    const place = `${w.linsSpace} ${steps} via ${w.family}`;
    expect(p.seenPlaces(w.sam.id)).toEqual([place]);
    expect(p.seenPlaces(w.kim.id)).toEqual([place]);
    // Her own place is hers by the first part, whole; and nobody outside the group has any row of it.
    expect(p.seenPlaces(w.lin.id)).toEqual([]);
    expect(p.seenPlaces(w.noa.id)).toEqual([]);
    for (const who of [SAM, KIM, LIN]) expect(await p.given(who)).toEqual(["steps lin 8000"]);

    // The row gives its total on that leaderboard. No reader of metrics, entries or days takes it: they read what is seen whole.
    for (const viewer of [w.sam.id, w.kim.id]) {
      expect(seenMetrics(w.db, { viewer, spaceId: w.linsSpace })).toEqual([]);
      expect(seenMetrics(w.db, { viewer, spaceId: w.family })).toEqual([]);
      for (const spaceId of [w.linsSpace, w.family, w.samsSpace]) {
        expect(seenMetric(w.db, { viewer, spaceId, metricId: steps })).toBeNull();
      }
    }
    const entryId = w.db.prepare("SELECT id FROM entries WHERE metric_id = ?").pluck().get(steps) as string;
    for (const spaceId of [w.linsSpace, w.family, w.samsSpace]) expect(seenEntry(w.db, { viewer: w.sam.id, spaceId, entryId })).toBeNull();
    expect(seenMetric(w.db, { viewer: w.lin.id, spaceId: w.linsSpace, metricId: steps })).toMatchObject({ id: steps, kind: "steps" });
    for (const path of [
      `/api/spaces/${w.linsSpace}/metrics`,
      `/api/spaces/${w.linsSpace}/metrics/${steps}/entries`,
      `/api/spaces/${w.linsSpace}/metrics/${steps}/days?from=2026-11-01&to=2026-12-31`,
      `/api/spaces/${w.family}/metrics/${steps}/entries`,
      `/api/spaces/${w.family}/metrics/${steps}/days?from=2026-11-01&to=2026-12-31`,
      `/api/spaces/${w.samsSpace}/metrics/${steps}/entries`,
    ]) {
      await expectRefusal(await w.call(SAM, "GET", path), 404, "not_found");
    }
    expect(w.errors).toEqual([]);
  });

  it("holds back someone who joined after a place was put on until its person says Show, and not when its tick changes", async () => {
    // Kim is not in Family when Lin puts her steps on: the dialog names Sam alone.
    await p.remove(SAM, w.kim.id);
    expect((await p.board(LIN)).members).toEqual([{ id: w.sam.id, name: "owner" }]);
    await p.on(LIN, steps);
    await p.add(SAM, KIM);

    const kim = { id: w.kim.id, name: "kim" };
    const linsPlace = `${w.linsSpace} ${steps} via ${w.family}`;
    // Sam sees it; Kim, who joined since, nothing of it: no card, no row.
    expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
    expect((await p.board(KIM)).cards).toEqual([]);
    expect(p.seenPlaces(w.kim.id)).toEqual([]);
    // Lin is told who is held back, from which place, and who is in the group now.
    expect(await p.board(LIN)).toMatchObject({
      places: [{ kind: "steps", metricId: steps, heldBack: [kim] }],
      heldBack: [kim],
      members: [{ id: w.sam.id, name: "owner" }, kim],
    });

    // "Count today as I log it", on and off, is a consent of its own: who sees the place stays.
    await p.on(LIN, steps, { today: true });
    expect((await p.board(KIM)).cards).toEqual([]);
    await p.on(LIN, steps, { today: false });
    expect((await p.board(KIM)).cards).toEqual([]);
    expect((await p.board(LIN)).heldBack).toEqual([kim]);

    // Nor does being shown the same steps on another group's leaderboard show them on this one.
    const flat = p.flat();
    await p.on(LIN, steps, {}, flat);
    expect(await p.given(KIM, flat)).toEqual(["steps lin 8000"]);
    expect(p.seenPlaces(w.kim.id)).toEqual([`${w.linsSpace} ${steps} via ${flat}`]);
    expect((await p.board(KIM)).cards).toEqual([]);
    expect((await p.board(LIN)).heldBack).toEqual([kim]);
    expect((await p.board(LIN, flat)).heldBack).toEqual([]);

    // What Kim puts on is seen by those there before her, and gives her nothing of theirs: her own line alone.
    const kims = await w.define(KIM, w.kimsSpace, { kind: "steps" });
    await p.on(KIM, kims);
    expect(await p.given(KIM)).toEqual(["steps kim 0"]);
    expect(await p.given(LIN)).toEqual(["steps lin 8000", "steps kim 0"]);
    // A second place of Lin's, put on now, names Kim, and is shown to her; the first still is not.
    const distance = await w.define(LIN, w.linsSpace, { kind: "distance" });
    await p.on(LIN, distance);
    expect(await p.given(KIM)).toEqual(["steps kim 0", "distance lin 0"]);
    expect(await p.board(LIN)).toMatchObject({
      places: [
        { kind: "steps", heldBack: [kim] },
        { kind: "distance", heldBack: [] },
      ],
      heldBack: [kim],
    });

    // "Show Kim": every place of Lin's there, to everyone now in it.
    expect((await p.show(LIN, [w.kim.id])).status).toBe(204);
    expect(p.seenPlaces(w.kim.id)).toEqual([`${w.linsSpace} ${distance} via ${w.family}`, linsPlace, `${w.linsSpace} ${steps} via ${flat}`].sort());
    expect(await p.given(KIM)).toEqual(["steps lin 8000", "steps kim 0", "distance lin 0"]);
    expect(await p.board(LIN)).toMatchObject({ places: [{ heldBack: [] }, { heldBack: [] }], heldBack: [] });
    // Said again, by a second tap, it is still so.
    expect((await p.show(LIN, [w.kim.id])).status).toBe(204);
    expect((await p.show(LIN, [])).status).toBe(204);
    expect(await p.given(KIM)).toEqual(["steps lin 8000", "steps kim 0", "distance lin 0"]);
    expect(w.errors).toEqual([]);
  });

  it("holds a newcomer back whatever the clocks say: added in the instant a place is put on, or by a clock behind the place's", async () => {
    await p.remove(SAM, w.kim.id);
    // The place is confirmed far ahead of the clock that stamps who joins: years after anyone here is added.
    w.setNow("2031-01-01T00:00:00.000Z");
    await p.on(LIN, steps);
    await p.add(SAM, KIM);
    const joined = (userId: string) => w.db.prepare("SELECT created_at FROM space_members WHERE space_id = 'family' AND user_id = ?").pluck().get(userId) as string;
    const confirmed = () => w.db.prepare("SELECT confirmed_at FROM leaderboard_metrics WHERE metric_id = ?").pluck().get(steps) as string;
    expect(confirmed()).toBe("2031-01-01T00:00:00.000Z");
    expect(joined(w.kim.id)).toBe("2031-01-01T00:00:00.001Z");
    expect((await p.board(KIM)).cards).toEqual([]);
    expect((await p.board(LIN)).heldBack).toEqual([{ id: w.kim.id, name: "kim" }]);

    // "Show Kim" by a clock that is behind again: confirmed when the last of them joined, so that she sees it.
    w.setNow("2026-12-01T04:00:00.000Z");
    expect((await p.show(LIN, [w.kim.id])).status).toBe(204);
    expect(confirmed()).toBe("2031-01-01T00:00:00.001Z");
    expect(await p.given(KIM)).toEqual(["steps lin 8000"]);
    // And whoever joins after that is held back in turn, a millisecond later.
    await p.add(SAM, NOA);
    expect(joined(w.noa.id)).toBe("2031-01-01T00:00:00.002Z");
    expect((await p.board(NOA)).cards).toEqual([]);
    expect((await p.board(LIN)).heldBack).toEqual([{ id: w.noa.id, name: "noa" }]);

    // A place put on by the clock behind is still shown to all three now there, as its dialog named them.
    const distance = await w.define(LIN, w.linsSpace, { kind: "distance" });
    await p.on(LIN, distance);
    for (const who of [SAM, KIM, NOA]) expect(await p.given(who)).toContain("distance lin 0");
  });

  it("is not there for another group's member, someone in no group, or the server's owner outside the group", async () => {
    const flat = p.flat();
    const distance = await w.define(LIN, w.linsSpace, { kind: "distance" });
    await p.on(LIN, steps);
    await p.on(LIN, steps, {}, flat);
    await p.on(LIN, distance, {}, flat);
    const refused = async (who: string, group: string) => {
      await expectRefusal(await w.call(who, "GET", `/api/spaces/${group}/leaderboard`), 404, "not_found");
      await expectRefusal(await w.call(who, "GET", `/api/spaces/${group}/leaderboard?period=this_month`), 404, "not_found");
      await expectRefusal(await p.putOn(who, steps, { members: [] }, group), 404, "not_found");
      await expectRefusal(await w.call(who, "DELETE", `/api/spaces/${group}/leaderboard/${steps}`), 404, "not_found");
      await expectRefusal(await p.show(who, [], group), 404, "not_found");
    };

    // Noa is in no group: neither leaderboard is there for her, and SEEN gives her no row.
    await refused(NOA, w.family);
    await refused(NOA, flat);
    expect(p.seenPlaces(w.noa.id)).toEqual([]);
    // Sam owns the server and Family, and is not in Flat: its leaderboard is not there for him, nor what Lin shows on it alone.
    await refused(SAM, flat);
    expect(p.seenPlaces(w.sam.id)).toEqual([`${w.linsSpace} ${steps} via ${w.family}`]);
    expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
    // Kim is in both, and sees on each what Lin put on that one.
    expect(await p.given(KIM)).toEqual(["steps lin 8000"]);
    expect(await p.given(KIM, flat)).toEqual(["steps lin 8000", "distance lin 0"]);

    // Noa joins Flat: Family's is still not there for her, and Flat's shows her nothing of Lin's until Lin says so.
    await p.add(LIN, NOA, flat);
    await refused(NOA, w.family);
    expect((await p.board(NOA, flat)).cards).toEqual([]);
    expect((await p.show(LIN, [w.noa.id], flat)).status).toBe(204);
    expect(await p.given(NOA, flat)).toEqual(["steps lin 8000", "distance lin 0"]);
    expect(p.seenPlaces(w.noa.id)).toEqual([`${w.linsSpace} ${distance} via flat`, `${w.linsSpace} ${steps} via flat`].sort());
    // Nothing anyone tried took a place off or changed one.
    expect(p.stored()).toHaveLength(3);
    expect(w.errors).toEqual([]);
  });

  it("refuses a place put on, and Show, naming members who are not the group's other members now", async () => {
    const [sam, kim, noa] = [w.sam.id, w.kim.id, w.noa.id];
    const refused = async (response: Response) => {
      const error = await expectRefusal(response, 409, "conflict", "members");
      expect(error.message).toMatch(/^members: /);
    };
    // Fewer than are there, more than are there, others than are there, nobody.
    for (const members of [[sam], [kim], [sam, kim, noa], [sam, noa], [noa], [w.lin.id, sam, kim], []]) await refused(await p.putOn(LIN, steps, { members }));
    expect(p.stored()).toEqual([]);
    // Kim leaves while Lin's dialog still names her: refused, and shown to nobody; read again, it names Sam alone.
    const named = (await p.board(LIN)).members.map((member) => member.id);
    expect(named).toEqual([sam, kim]);
    await p.remove(KIM, kim);
    await refused(await p.putOn(LIN, steps, { members: named }));
    expect(p.stored()).toEqual([]);
    await p.on(LIN, steps);
    expect(await p.given(SAM)).toEqual(["steps lin 8000"]);

    // Noa joins, and is held back. Lin's notice says "Show noa"; Kim is added again before she taps it.
    await p.add(SAM, NOA);
    expect((await p.board(LIN)).heldBack.map((person) => person.id)).toEqual([noa]);
    await p.add(SAM, KIM);
    await refused(await p.show(LIN, [noa]));
    await refused(await p.show(LIN, []));
    for (const who of [NOA, KIM]) expect((await p.board(who)).cards).toEqual([]);
    // Read again, it names both. Noa is removed before she taps: someone named is no longer there.
    expect((await p.board(LIN)).heldBack.map((person) => person.id)).toEqual([noa, kim]);
    await p.remove(SAM, noa);
    await refused(await p.show(LIN, [noa, kim]));
    expect((await p.board(KIM)).cards).toEqual([]);
    // Nor is anyone shown it by being named who is not in the group at all, or by Lin naming herself.
    await refused(await p.show(LIN, [kim, w.lin.id]));
    // Naming those held back, with or without those who see it already, shows it.
    expect((await p.show(LIN, [kim, sam])).status).toBe(204);
    expect(await p.given(KIM)).toEqual(["steps lin 8000"]);

    // Someone with nothing on it has nobody held back: Show changes nothing, and still names the group's own alone.
    expect((await p.show(SAM, [])).status).toBe(204);
    expect((await p.show(SAM, [kim])).status).toBe(204);
    await refused(await p.show(SAM, [noa]));
    expect(w.errors).toEqual([]);
  });

  it("gives a place's totals alone: a marker in Lin's notes, her metric's own name, her times and IDs reach no answer anyone else gets", async () => {
    const MARKER = "7f3a9c";
    await w.setZone(LIN, "Asia/Shanghai");
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { name: `Marker ${MARKER}`, target: 54_321 })).status).toBe(200);
    // More than one entry on each day, so that no total is an entry's value: last week's Sunday, this week's Monday, which has
    // the 8,000 from before, and today.
    const entries: { id: string }[] = [];
    for (const [key, day, value, more] of [
      [`key-${MARKER}`, "2026-11-29", 51_234, { at: "2026-11-29T07:05:00+08:00", note: `note-${MARKER}` }],
      ["sunday-2", "2026-11-29", 3000, {}],
      ["monday-2", "2026-11-30", 53_234, { at: "2026-11-30T07:05:00+08:00", note: `walked-${MARKER}` }],
      ["today-1", "2026-12-01", 71_234, { note: `today-${MARKER}` }],
      ["today-2", "2026-12-01", 2000, {}],
    ] as const) {
      entries.push(await w.log(LIN, w.linsSpace, steps, { key, day, value, ...more }));
    }
    // A workout too, whose entries have a name of their own.
    const workout = await w.define(LIN, w.linsSpace, { kind: "workout" });
    entries.push(await w.log(LIN, w.linsSpace, workout, { key: "run-1", day: "2026-11-30", value: 45.25, tag: `run-${MARKER}` }));
    entries.push(await w.log(LIN, w.linsSpace, workout, { key: "run-2", day: "2026-11-30", value: 30 }));
    const rested = await w.call(LIN, "POST", "/api/me/rest-days", { from: "2026-11-28", to: "2026-11-28", metricId: steps, reason: "ill" });
    const restDay = ((await rested.json()) as { id: string }).id;
    await p.on(LIN, steps);
    await p.on(LIN, workout);
    // Sam's own, so that his answers hold something.
    const samsSteps = await w.define(SAM, w.samsSpace, { kind: "steps" });
    await w.log(SAM, w.samsSpace, samsSteps, { key: "sam-1", day: "2026-11-30", value: 4000 });
    await p.on(SAM, samsSteps);

    const secrets = [MARKER, steps, workout, ...entries.map((entry) => entry.id), restDay, "07:05:00+08:00", "51234", "53234", "71234", "54321", "45.25"];
    const everything = async () => {
      const answers: { asked: string; body: string }[] = [];
      for (const path of [
        "/api/session",
        "/api/today",
        "/api/me/rest-days",
        "/api/me/numbers.csv",
        "/api/me/leaderboards",
        `/api/spaces/${w.family}/leaderboard`,
        `/api/spaces/${w.family}/leaderboard?period=this_week`,
        `/api/spaces/${w.family}/leaderboard?period=last_week`,
        `/api/spaces/${w.family}/leaderboard?period=this_month`,
        `/api/spaces/${w.family}/leaderboard/${steps}`,
        `/api/spaces/${w.family}/metrics`,
        `/api/spaces/${w.family}/metrics/${steps}/entries`,
        `/api/spaces/${w.family}/metrics/${steps}/days?from=2026-11-01&to=2026-12-31`,
        `/api/spaces/${w.family}/people`,
        `/api/spaces/${w.family}/wealth`,
        `/api/spaces/${w.family}/balances?day=2026-12-01`,
        `/api/spaces/${w.family}/chats`,
        `/api/spaces/${w.linsSpace}/leaderboard`,
        `/api/spaces/${w.linsSpace}/metrics`,
        `/api/spaces/${w.linsSpace}/metrics/${steps}/entries`,
        `/api/spaces/${w.linsSpace}/metrics/${steps}/days?from=2026-11-01&to=2026-12-31&by=week`,
        `/api/spaces/${w.linsSpace}/metrics/${workout}/entries`,
        `/api/spaces/${w.linsSpace}/wealth?range=all`,
        `/api/spaces/${w.samsSpace}/metrics`,
        `/api/spaces/${w.samsSpace}/metrics/${steps}/entries`,
        `/api/spaces/${w.samsSpace}/metrics/${steps}/days?from=2026-11-01&to=2026-12-31`,
        `/api/spaces/${w.samsSpace}/metrics/${samsSteps}/entries`,
        `/api/spaces/${w.samsSpace}/metrics/${samsSteps}/days?from=2026-11-01&to=2026-12-31`,
      ]) {
        for (const who of [SAM, KIM, NOA]) answers.push({ asked: `${who} ${path}`, body: await (await w.call(who, "GET", path)).text() });
      }
      return answers;
    };
    const check = async () => {
      const answers = await everything();
      for (const { asked, body } of answers) {
        for (const secret of secrets) expect(body.includes(secret), `${secret} in ${asked}: ${body}`).toBe(false);
      }
      return answers;
    };

    // What Sam is given of Lin's is this, whole: her name, and for each kind a total, its days, its rank.
    const sams = await p.board(SAM);
    expect(sams).toEqual({
      period: "this_week",
      from: "2026-11-30",
      to: "2026-12-06",
      cards: [
        {
          kind: "steps",
          lines: [
            { userId: w.lin.id, name: "lin", total: 61_234, days: 1, withToday: false, rank: 1, shown: "all" },
            { userId: w.sam.id, name: "owner", total: 4000, days: 1, withToday: false, rank: 2, shown: "all", metricId: samsSteps },
          ],
        },
        { kind: "workout", lines: [{ userId: w.lin.id, name: "lin", total: 75.25, days: 1, withToday: false, rank: 1, shown: "all" }] },
      ],
      places: [{ kind: "steps", metricId: samsSteps, name: null, today: false, heldBack: [] }],
      heldBack: [],
      members: [
        { id: w.lin.id, name: "lin" },
        { id: w.kim.id, name: "kim" },
      ],
    });
    expect((await p.board(SAM, w.family, "last_week")).cards[0]?.lines[0]).toMatchObject({ name: "lin", total: 54_234, days: 7 });
    const answers = await check();
    // The totals are in the leaderboard's answers to the group's members, and in no other answer to anyone.
    const withTotals = answers.filter(({ body }) => body.includes("61234") || body.includes("75.25") || body.includes("54234")).map(({ asked }) => asked);
    expect(withTotals).toEqual(
      ["", "?period=this_week", "?period=last_week"].flatMap((query) => [SAM, KIM].map((who) => `${who} /api/spaces/${w.family}/leaderboard${query}`)),
    );
    expect(answers.filter(({ body }) => body.includes("not_found")).length).toBeGreaterThan(20);

    // With "Count today as I log it", her today's total too, as it stands, and still no entry of it.
    await p.on(LIN, steps, { today: true });
    expect((await p.board(SAM)).cards[0]?.lines[0]).toEqual({ userId: w.lin.id, name: "lin", total: 134_468, days: 1, withToday: true, rank: 1, shown: "all" });
    expect((await p.board(KIM, w.family, "this_month")).cards[0]?.lines[0]).toMatchObject({ name: "lin", total: 73_234, days: 0, withToday: true });
    await check();

    // Nor may anyone else write to what a place shows, or change the place.
    for (const who of [SAM, KIM, NOA]) {
      for (const [method, path, body] of [
        ["POST", `/api/spaces/${w.linsSpace}/metrics/${steps}/entries`, { key: "theirs", day: "2026-12-01", value: 1 }],
        ["POST", `/api/spaces/${w.family}/metrics/${steps}/entries`, { key: "theirs", day: "2026-12-01", value: 1 }],
        ["PATCH", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { name: "Seen" }],
        ["DELETE", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { confirm: `Marker ${MARKER}` }],
        ["PATCH", `/api/spaces/${w.linsSpace}/entries/${entries[0]!.id}`, { note: "Seen" }],
        ["DELETE", `/api/spaces/${w.family}/entries/${entries[0]!.id}`, undefined],
        ["PUT", `/api/spaces/${w.family}/leaderboard/${steps}`, { today: false, members: [] }],
        ["DELETE", `/api/spaces/${w.family}/leaderboard/${steps}`, undefined],
      ] as const) {
        await expectRefusal(await w.call(who, method, path, body), 404, "not_found");
      }
    }
    // Lin herself reads all of it, and her places as she left them.
    const own = await (await w.call(LIN, "GET", `/api/spaces/${w.linsSpace}/metrics/${steps}/entries`)).text();
    for (const secret of [MARKER, entries[0]!.id, "07:05:00+08:00", "51234", "71234"]) expect(own).toContain(secret);
    const hers = myLeaderboardsSchema.parse(await (await w.call(LIN, "GET", "/api/me/leaderboards")).json());
    expect(hers.groups[0]?.places).toEqual([
      { kind: "steps", metricId: steps, name: `Marker ${MARKER}`, today: true, heldBack: [] },
      { kind: "workout", metricId: workout, name: null, today: false, heldBack: [] },
    ]);
    expect(w.errors).toEqual([]);
  });

  it("gives Sam's chats and his model nothing of a place of Lin's that he sees on the leaderboard", async () => {
    const MARKER = "7f3a9c";
    const c = await numbersChat();
    const q = places(c);
    // 23:05 UTC on Monday 30 November: Tuesday in Shanghai, Monday afternoon in California. Lin's steps, open to her own model.
    const metricId = await c.define(LIN, c.linsSpace, { kind: "steps", name: `Marker ${MARKER}`, target: 54_321, model: "read" });
    const first = await c.log(LIN, c.linsSpace, metricId, { key: `key-${MARKER}`, day: "2026-11-28", at: "2026-11-28T07:05:00+08:00", value: 51_234, note: `note-${MARKER}` });
    const second = await c.log(LIN, c.linsSpace, metricId, { key: "saturday-2", day: "2026-11-28", value: 3000 });
    await q.on(LIN, metricId);
    // Sam sees her place: last week's total, and that alone.
    expect(await q.given(SAM, c.family, "last_week")).toEqual(["steps lin 54234"]);
    const samsSleep = await c.define(SAM, c.samsSpace, { kind: "sleep", model: "read" });
    await c.log(SAM, c.samsSpace, samsSleep, { key: "sam-1", day: "2026-11-29", value: 400 });

    const toldIn = (sent: Sent) => JSON.stringify([(sent.body.messages as { role: string }[]).filter((message) => message.role !== "assistant"), sent.body.tools]);
    const givenBy = (turn: Turn) => [...turn.requests.map(toldIn), JSON.stringify(turn.events)].join("\n");
    const range = { from: "2026-11-01", to: "2026-12-31", by: "week" };
    const tries = (metric: string, one: string, other: string): Call[] => [
      ["read_numbers", { metrics: [metric], ...range }],
      ["read_numbers", { metrics: [samsSleep, metric], ...range }],
      ["log", { metric, value: 1 }],
      ["log", { metric, value: 1, again: true }],
      ["change_entry", { entry: one, value: 1 }],
      ["change_entry", { entry: other, note: "Seen" }],
    ];
    const secrets = [MARKER, metricId, first.id, second.id, "07:05:00+08:00", "51234", "54321", "54234"];
    // Her own model reads it in her own space, so it would be found, were it given.
    const hers = await c.ask(LIN, c.linsSpace, [["read_numbers", { metrics: [metricId], ...range }]]);
    for (const secret of [`Marker ${MARKER}`, metricId, "54234", "54321"]) expect(givenBy(hers), secret).toContain(secret);

    // In his own space and in the group whose leaderboard shows it, her metric and entries are not there, as no one's are not;
    // and no tool, no prompt and no kept conversation of his says a word of the leaderboard's total either.
    for (const space of [c.samsSpace, c.family]) {
      const turn = await c.ask(SAM, space, tries(metricId, first.id, second.id));
      const made = await c.ask(SAM, space, tries("k-0000000000", "e-0000000000", "e-1111111111"));
      expect(turn.results.slice(0, 4)).toEqual([NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE]);
      expect(turn.results).toEqual(made.results);
      expect(turn.actions).toEqual([]);
      const all = [givenBy(turn), givenBy(made), JSON.stringify(await c.kept(SAM, space, turn.chatId)), JSON.stringify(await c.kept(SAM, space, made.chatId))].join("\n");
      for (const secret of secrets) expect(all.includes(secret), `${secret} in what Sam got in ${space}: ${all}`).toBe(false);
      expect(all).not.toMatch(/leaderboard/i);
    }
    // Her own model reaches it from her own space alone: in Family, it is not there for it either.
    expect((await c.ask(LIN, c.family, tries(metricId, first.id, second.id))).results.slice(0, 4)).toEqual([NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE]);
    // Nothing was logged to it or changed, and the place is as it was.
    expect((await c.entries(LIN, c.linsSpace, metricId)).map((entry) => Number(entry.value)).sort((a, b) => a - b)).toEqual([3000, 51_234]);
    expect(await q.given(SAM, c.family, "last_week")).toEqual(["steps lin 54234"]);
    expect(c.errors).toEqual([]);
  });

  describe("is taken back at once", () => {
    beforeEach(async () => {
      await p.on(LIN, steps, { today: true });
      expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
      expect(await p.given(KIM)).toEqual(["steps lin 8000"]);
    });

    /** Nobody else is given anything of it, on the leaderboard or by SEEN. */
    const gone = async (others: string[] = [SAM, KIM]) => {
      for (const who of others) expect((await p.board(who)).cards).toEqual([]);
      for (const person of [w.sam, w.kim, w.noa]) expect(p.seenPlaces(person.id)).toEqual([]);
    };

    it("by Stop showing", async () => {
      expect((await w.call(LIN, "DELETE", `/api/spaces/${w.family}/leaderboard/${steps}`)).status).toBe(204);
      await gone();
      expect(p.stored()).toEqual([]);
      expect((await p.board(LIN)).cards).toEqual([]);
    });

    it("by archiving the metric, which opening it again does not undo", async () => {
      const archive = (archived: boolean) => w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { archived });
      // Any other change to it leaves it on.
      expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { name: "Walks", target: 9000, color: "green" })).status).toBe(200);
      expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
      expect((await archive(true)).status).toBe(200);
      await gone();
      expect(p.stored()).toEqual([]);
      expect((await archive(false)).status).toBe(200);
      await gone();
      expect((await p.board(LIN)).places).toEqual([]);
      // Its entries stay, and it goes on again when she says so.
      expect(w.db.prepare("SELECT count(*) FROM entries WHERE metric_id = ?").pluck().get(steps)).toBe(1);
      await p.on(LIN, steps);
      expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
    });

    it("by hiding from every leaderboard, which keeps the choice until Show me again", async () => {
      expect((await w.call(LIN, "PATCH", "/api/me", { leaderboardsHidden: true })).status).toBe(200);
      await gone();
      // Her place is kept, with its tick, and she sees her own line marked as hers alone.
      expect(p.stored()).toHaveLength(1);
      const hers = await p.board(LIN);
      expect(hers.places).toEqual([{ kind: "steps", metricId: steps, name: null, today: true, heldBack: [] }]);
      expect(hers.cards[0]?.lines).toEqual([{ userId: w.lin.id, name: "lin", total: 8000, days: 1, withToday: true, rank: null, shown: "hidden", metricId: steps }]);
      // Hidden from every one: what she puts on while hidden is hers alone too.
      const distance = await w.define(LIN, w.linsSpace, { kind: "distance" });
      await p.on(LIN, distance);
      await gone();
      expect((await w.call(LIN, "PATCH", "/api/me", { leaderboardsHidden: false })).status).toBe(200);
      expect(await p.given(SAM)).toEqual(["steps lin 8000", "distance lin 0"]);
    });

    it("by deleting the metric", async () => {
      expect((await w.call(LIN, "DELETE", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { confirm: "steps" })).status).toBe(204);
      await gone();
      expect(p.stored()).toEqual([]);
      expect((await p.board(LIN)).places).toEqual([]);
    });

    it("by Delete all my numbers", async () => {
      expect((await w.call(LIN, "DELETE", "/api/me/numbers", { confirm: true })).status).toBe(204);
      await gone();
      expect(p.stored()).toEqual([]);
      expect(await (await w.call(LIN, "GET", "/api/me/leaderboards")).json()).toEqual({ groups: [] });
    });

    it("by leaving the group, and not given back by joining it again", async () => {
      await p.remove(LIN, w.lin.id);
      await gone();
      expect(p.stored()).toEqual([]);
      await expectRefusal(await w.call(LIN, "GET", `/api/spaces/${w.family}/leaderboard`), 404, "not_found");
      // Her steps are her own still, whole.
      expect(seenMetric(w.db, { viewer: w.lin.id, spaceId: w.linsSpace, metricId: steps })).not.toBeNull();
      expect(w.db.prepare("SELECT count(*) FROM entries WHERE metric_id = ?").pluck().get(steps)).toBe(1);
      await p.add(SAM, LIN);
      await gone();
      expect((await p.board(LIN)).places).toEqual([]);
    });

    it("by being removed from the group", async () => {
      await p.remove(SAM, w.lin.id);
      await gone();
      expect(p.stored()).toEqual([]);
      expect(await (await w.call(LIN, "GET", "/api/me/leaderboards")).json()).toEqual({ groups: [] });
    });

    it("by the group being deleted, with everyone's places on it and nobody's elsewhere", async () => {
      const flat = p.flat();
      await p.on(LIN, steps, {}, flat);
      const kims = await w.define(KIM, w.kimsSpace, { kind: "steps" });
      await p.on(KIM, kims, {}, flat);
      expect(await p.given(KIM, flat)).toEqual(["steps lin 8000", "steps kim 0"]);
      // Kim leaves Flat: her place there goes, and Flat's leaderboard is not there for her.
      await p.remove(KIM, w.kim.id, flat);
      await expectRefusal(await w.call(KIM, "GET", `/api/spaces/${flat}/leaderboard`), 404, "not_found");
      expect(p.seenPlaces(w.kim.id)).toEqual([`${w.linsSpace} ${steps} via ${w.family}`]);
      // Lin, alone in it, leaves: Flat is deleted, and her place on it with it. Family's is as it was.
      await p.remove(LIN, w.lin.id, flat, { confirm: "Flat" });
      expect(w.db.prepare("SELECT count(*) FROM spaces WHERE id = 'flat'").pluck().get()).toBe(0);
      expect(p.stored()).toEqual([{ space_id: w.family, created_by: w.lin.id, kind: "steps", metric_id: steps }]);
      await expectRefusal(await w.call(LIN, "GET", `/api/spaces/${flat}/leaderboard`), 404, "not_found");
      expect(myLeaderboardsSchema.parse(await (await w.call(LIN, "GET", "/api/me/leaderboards")).json()).groups.map((group) => group.spaceId)).toEqual([w.family]);
      expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
      expect(w.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    });
  });

  const at = "2026-11-01T00:00:00.000Z";
  /** A metric written as the database takes it, past what the routes would write. */
  const metric = (spaceId: string, id: string, userId: string, kind: string, more: Record<string, unknown> = {}) => {
    const row = { space_id: spaceId, id, created_by: userId, kind, daily: "sum", better: "higher", color: "green", created_at: at, updated_at: at, ...more };
    const columns = Object.keys(row);
    w.db.prepare(`INSERT INTO metrics (${columns.join(", ")}) VALUES (${columns.map((column) => `@${column}`).join(", ")})`).run(row);
  };
  /** A place written as the database takes it: Lin's steps on Family's, but where told. */
  const put = (values: Record<string, unknown> = {}) =>
    w.db
      .prepare(
        `INSERT INTO leaderboard_metrics (space_id, created_by, kind, source_space_id, metric_id, today, confirmed_at, created_at)
         VALUES (@space_id, @created_by, @kind, @source_space_id, @metric_id, 0, @at, @at)`,
      )
      .run({ space_id: w.family, created_by: w.lin.id, kind: "steps", source_space_id: w.linsSpace, metric_id: steps, at, ...values });

  it("stands on triggers that refuse a group's metric of any kind but Wealth's, a kind or a day's sum changed, and any place but an open, summed metric of its person's own space in a group", async () => {
    // A group keeps Wealth's kinds alone.
    for (const kind of ["steps", "distance", "sleep", "own"]) expect(() => metric(w.family, `k-group-${kind}`, w.sam.id, kind), kind).toThrow(/Wealth's metrics alone/);
    for (const kind of ["balance", "spending", "income"]) expect(() => metric(w.family, `k-group-${kind}`, w.sam.id, kind), kind).not.toThrow();

    // A metric keeps its kind and how its day adds up; written again as they are, they pass.
    const change = (set: string) => w.db.prepare(`UPDATE metrics SET ${set} WHERE space_id = ? AND id = ?`).run(w.linsSpace, steps);
    for (const set of ["kind = 'sleep'", "kind = 'distance'", "daily = 'mean'", "daily = 'last'"]) expect(() => change(set), set).toThrow(/keeps its space, its kind and how its day adds up/);
    expect(() => change("kind = 'steps', daily = 'sum', name = 'Walks'")).not.toThrow();

    // A place: Lin's open steps, of her own space, in a group she is in, and nothing else.
    metric(w.linsSpace, "k-sleep00001", w.lin.id, "sleep");
    metric(w.linsSpace, "k-own0000001", w.lin.id, "own", { name: "Pages", unit: "pages" });
    metric(w.linsSpace, "k-archived01", w.lin.id, "distance", { archived_at: at });
    metric(w.linsSpace, "k-mean000001", w.lin.id, "exercise", { daily: "mean" });
    metric(w.samsSpace, "k-sams000001", w.sam.id, "focus");
    const refused = /open metric of its person's own space, of a kind that adds up, in a group/;
    for (const [why, values] of Object.entries({
      "a kind that goes on none": { kind: "sleep", metric_id: "k-sleep00001" },
      "a kind of one's own": { kind: "own", metric_id: "k-own0000001" },
      "an archived metric": { kind: "distance", metric_id: "k-archived01" },
      "a metric whose day is a mean": { kind: "exercise", metric_id: "k-mean000001" },
      "a kind that is not the metric's": { kind: "distance" },
      "someone else's metric": { kind: "focus", source_space_id: w.samsSpace, metric_id: "k-sams000001" },
      "a group's metric": { kind: "balance", source_space_id: w.family, metric_id: "k-group-balance", created_by: w.sam.id },
      "a place in a personal space": { space_id: w.linsSpace },
    })) {
      expect(() => put(values), why).toThrow(refused);
    }
    // Someone who is not in the group, with a metric of their own that could go on one: the key refuses.
    metric(w.noasSpace, "k-noas000001", w.noa.id, "steps");
    expect(() => put({ created_by: w.noa.id, source_space_id: w.noasSpace, metric_id: "k-noas000001" })).toThrow(/FOREIGN KEY/);
    expect(p.stored()).toEqual([]);
    expect(() => put()).not.toThrow();
    expect(() => put()).toThrow(/UNIQUE|PRIMARY KEY/);
    expect(await p.given(SAM)).toEqual(["steps lin 8000"]);
  });

  it("gives nothing of a place that is not a metric of its person's own space, were one ever written past the triggers", async () => {
    // The keys take a place from any space its person is in, so from a group too; the trigger above refuses that, and SEEN
    // does not lean on it: it asks again whose space the metric is in. Steps in a group, which only its owners see, and a
    // place made of them: a member would be given their total.
    w.db.exec("DROP TRIGGER leaderboard_metrics_allowed; DROP TRIGGER metrics_in_a_group;");
    const flat = p.flat();
    const entry = w.db.prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, '2026-11-30', 4242, 'hand', 'k-1', '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')`,
    );
    metric(w.family, "k-familys001", w.sam.id, "steps", { seen_by: "owners" });
    entry.run(w.family, "e-familys001", "k-familys001", w.sam.id);
    metric(flat, "k-flats00001", w.lin.id, "distance", { seen_by: "owners" });
    entry.run(flat, "e-flats00001", "k-flats00001", w.lin.id);
    // Family's steps as a place of Sam's on Family's leaderboard, and Flat's distance as a place of Lin's on Family's.
    put({ created_by: w.sam.id, source_space_id: w.family, metric_id: "k-familys001" });
    put({ kind: "distance", source_space_id: flat, metric_id: "k-flats00001" });
    expect(p.stored()).toHaveLength(2);
    for (const person of [w.sam, w.lin, w.kim, w.noa]) expect(p.seenPlaces(person.id)).toEqual([]);
    // Kim, in both groups and an owner of neither, is given no total of either.
    expect((await p.board(KIM)).cards).toEqual([]);
    expect(JSON.stringify(await p.board(KIM))).not.toContain("4242");
    // A place of Lin's own, as the trigger takes it, is seen as ever.
    put({ kind: "focus", metric_id: await w.define(LIN, w.linsSpace, { kind: "focus" }) });
    expect(await p.given(KIM)).toEqual(["focus lin 0"]);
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
