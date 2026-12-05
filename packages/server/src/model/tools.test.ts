/**
 * The chat's tools for numbers (docs/quantified.md, "Chat tools", step
 * 13), each called by a model that does what the test tells it, through
 * `POST /api/chat`. What ./chat.test.ts tries is not tried again here (the
 * prompt's lines, the units, the double, what `log` answers at each level,
 * what is kept). The risks here: a model logging to, changing or reading
 * what its person may not, or what they hid from it; a number kept that the
 * routes would refuse; a change to an entry the conversation did not log,
 * or too late; a metric added where only owners add one; a read past its
 * limit; money joined across currencies; and owners who switch the
 * assistant down mid-answer not being obeyed. Nothing here reaches a real
 * model.
 */
import { describe, expect, it } from "vitest";
import { KIM, LIN, SAM } from "../test-world";
import { ENTRY_ID, eventsOf, METRIC_ID, NOT_HERE, numbersChat, openAiAnswer, systemOf, toolCall, withoutIds, type Sent } from "./test-chat";

const LOGGED_TODAY = { logged: true, entry: ENTRY_ID, day: "2026-12-01" };

/** The tools' answers a request carries, each read where it is JSON. */
function resultsIn(sent: Sent): unknown[] {
  return (sent.body.messages as { role: string; content?: unknown }[])
    .filter((message) => message.role === "tool")
    .map((message) => (String(message.content).startsWith("{") ? (JSON.parse(String(message.content)) as unknown) : message.content));
}

describe("log", () => {
  it("refuses a unit that is not the metric's, a value outside its range in the unit given, and a day too far ahead, as the routes do", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep" });
    const weight = await w.define(LIN, mine, { kind: "weight" });
    const steps = await w.define(LIN, mine, { kind: "steps" });
    const mood = await w.define(LIN, mine, { kind: "mood" });
    const water = await w.define(LIN, mine, { kind: "own", name: "Water", unit: "glasses" });

    const { results, actions } = await w.ask(LIN, mine, [
      ["log", { metric: sleep, value: 7, unit: "kg" }],
      ["log", { metric: steps, value: 100, unit: "km" }],
      ["log", { metric: water, value: 2, unit: "kg" }],
      ["log", { metric: sleep, value: 25 }],
      ["log", { metric: sleep, value: 1500, unit: "minutes" }],
      ["log", { metric: weight, value: 900 }],
      ["log", { metric: weight, value: 1, unit: "kg" }],
      ["log", { metric: steps, value: 10.5 }],
      ["log", { metric: mood, value: 6 }],
      ["log", { metric: sleep, value: 7, day: "2026-12-03" }],
      ["log", { metric: sleep, value: 7, currency: "CNY" }],
    ]);
    expect(results).toEqual([
      "unit: kg is not a unit of this metric; give its value in hours.",
      "unit: km is not a unit of this metric; give its value in steps.",
      'unit: kg is not a unit of this metric; give its value in "glasses".',
      "value: A value of this metric is from 0 to 24 hours.",
      "value: A value of this metric is from 0 to 1440 minutes.",
      "value: A value of this metric is from 4 to 800 jin.",
      "value: A value of this metric is from 2 to 400 kg.",
      "value: A value of this metric is a whole number from 0 to 200000 steps.",
      "value: A value of this metric is a whole number from 1 to 5.",
      "day: A day is at most one day after the writer's today.",
      "currency: Only money takes a currency.",
    ]);
    expect(actions).toEqual([]);
    for (const metric of [sleep, weight, steps, mood, water]) expect(await w.entries(LIN, mine, metric)).toEqual([]);

    // The edges are in: a whole day of sleep, tomorrow, the heaviest and the lightest.
    const kept = await w.ask(LIN, mine, [
      ["log", { metric: sleep, value: 24, day: "2026-12-02" }],
      ["log", { metric: weight, value: 800 }],
      ["log", { metric: weight, value: 2, unit: "kg" }],
      ["log", { metric: mood, value: 5 }],
    ]);
    expect(kept.results).toEqual([{ ...LOGGED_TODAY, day: "2026-12-02" }, LOGGED_TODAY, LOGGED_TODAY, LOGGED_TODAY]);
    expect(w.errors).toEqual([]);
  });

  it("tells the model what does not fit the tool: a field it does not have, a day that is not, input that is not JSON", async () => {
    const w = await numbersChat();
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const turn = await w.ask(LIN, w.linsSpace, [
      ["log", { metric: sleep, value: 7, delete: true }],
      ["log", { metric: sleep, value: 7, day: "2026-02-30" }],
      ["log", { metric: sleep, value: "7.5" }],
      ["log", { metric: sleep }],
    ]);
    expect(turn.results).toHaveLength(4);
    for (const result of turn.results) expect(result).toMatch(/^The input does not fit the tool: /);
    expect(turn.results[0]).toContain("delete");
    expect(turn.results[1]).toContain("day");
    expect(turn.results[2]).toContain("value");
    expect(turn.results[3]).toContain("value");

    w.answer(
      () => openAiAnswer({ tool_calls: [{ id: "call_1", type: "function", function: { name: "log", arguments: '{"metric": "k-' } }] }, "tool_calls"),
      () => openAiAnswer({ content: "Sorry." }),
    );
    expect((await w.say(LIN, w.linsSpace, "slept 7")).events.at(-1)).toEqual({ type: "done" });
    expect(resultsIn(w.sent.at(-1)!)).toEqual([expect.stringMatching(/^The input does not fit the tool: /)]);
    expect(await w.entries(LIN, w.linsSpace, sleep)).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  it("logs to no metric that is hidden from the model, archived, of another space or of no one's, and says no more of them than that", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const hidden = await w.define(LIN, mine, { kind: "own", name: "Private", model: "hidden" });
    const archived = await w.define(LIN, mine, { kind: "steps" });
    expect((await w.call(LIN, "PATCH", `/api/spaces/${mine}/metrics/${archived}`, { archived: true })).status).toBe(200);
    const sams = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    const familys = await w.define(SAM, w.family, { kind: "spending" });

    const turn = await w.ask(LIN, mine, [
      ["log", { metric: hidden, value: 1 }],
      ["log", { metric: sams, value: 7 }],
      ["log", { metric: familys, value: 7 }],
      ["log", { metric: "k-0000000000", value: 7 }],
      ["log", { metric: archived, value: 100 }],
    ]);
    expect(turn.results).toEqual([NOT_HERE, NOT_HERE, NOT_HERE, NOT_HERE, "metric: This metric is archived; the person opens it again on its page first."]);
    expect(turn.actions).toEqual([]);
    expect(w.db.prepare("SELECT count(*) AS n FROM entries").get()).toEqual({ n: 0 });
    expect(w.errors).toEqual([]);
  });

  it("logs spending and income in the person's currency or the one said, with a category, and a balance in its account's alone", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const spending = await w.define(LIN, mine, { kind: "spending" });
    const income = await w.define(LIN, mine, { kind: "income" });
    const account = await w.define(LIN, mine, { kind: "balance", name: "Everyday", currency: "CNY", account: "checking" });
    const card = await w.define(LIN, mine, { kind: "balance", name: "Card", currency: "USD", account: "credit" });

    const turn = await w.ask(LIN, mine, [
      ["log", { metric: spending, value: 35.5, tag: "food", note: "Lunch" }],
      ["log", { metric: spending, value: 12.99, currency: "USD", tag: "shopping" }],
      ["log", { metric: income, value: 20000, tag: "salary" }],
      ["log", { metric: account, value: 12345.67 }],
      ["log", { metric: card, value: -2500.5, currency: "USD" }],
      ["log", { metric: account, value: 1, currency: "USD" }],
      ["log", { metric: spending, value: -5 }],
    ]);
    expect(turn.results).toEqual([
      LOGGED_TODAY,
      LOGGED_TODAY,
      LOGGED_TODAY,
      LOGGED_TODAY,
      LOGGED_TODAY,
      "currency: This account is kept in CNY: give its balance in CNY.",
      "value: A value of this metric is from 0 to 9999999999.99.",
    ]);
    const stored = async (metricId: string) =>
      (await w.entries(LIN, mine, metricId)).map((entry) => [entry.value, entry.currency, entry.tag, entry.note, entry.source]).sort((a, b) => Number(a[0]) - Number(b[0]));
    // Whole fen and cents; Lin, who reads Chinese and chose no currency, spends in yuan.
    expect(await stored(spending)).toEqual([
      [1299, "USD", "shopping", null, "chat"],
      [3550, "CNY", "food", "Lunch", "chat"],
    ]);
    expect(await stored(income)).toEqual([[2_000_000, "CNY", "salary", null, "chat"]]);
    expect(await stored(account)).toEqual([[1_234_567, "CNY", null, null, "chat"]]);
    expect(await stored(card)).toEqual([[-250_050, "USD", null, null, "chat"]]);
    expect(turn.actions.map((action) => [action.metricKind, action.metricName, action.value, action.currency])).toEqual([
      ["spending", null, 3550, "CNY"],
      ["spending", null, 1299, "USD"],
      ["income", null, 2_000_000, "CNY"],
      ["balance", "Everyday", 1_234_567, "CNY"],
      ["balance", "Card", -250_050, "USD"],
    ]);
    expect(w.errors).toEqual([]);
  });

  it("keeps an amount to the fen or cent where a hundred times it is no whole number in floating point, and changes one so", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const spending = await w.define(LIN, mine, { kind: "spending", model: "read" });
    // 19.99 * 100 is 1998.9999999999998, 0.29 * 100 is 28.999999999999996, 8.7 * 100 is 869.9999999999999.
    const turn = await w.ask(LIN, mine, [
      [
        ["log", { metric: spending, value: 19.99, tag: "food" }],
        ["log", { metric: spending, value: 0.29, tag: "food" }],
      ],
      [["read_numbers", { metrics: [spending], from: "2026-12-01", to: "2026-12-01", by: "day" }]],
    ]);
    expect(turn.results.slice(0, 2)).toEqual([
      { ...LOGGED_TODAY, others: [] },
      { ...LOGGED_TODAY, others: [{ value: 19.99, currency: "CNY", tag: "food" }] },
    ]);
    expect(turn.results[2]).toMatchObject({ metrics: [{ periods: [{ start: "2026-12-01", amounts: [{ currency: "CNY", amount: 20.28 }] }] }] });
    const small = (turn.results[1] as { entry: string }).entry;
    const changed = await w.ask(LIN, mine, [["change_entry", { entry: small, value: 8.7 }]], { chatId: turn.chatId });
    expect(changed.results).toEqual([{ changed: true, entry: small, day: "2026-12-01" }]);
    expect((await w.entries(LIN, mine, spending)).map((entry) => entry.value).sort((a, b) => Number(a) - Number(b))).toEqual([870, 1999]);
    expect(w.errors).toEqual([]);
  });
});

describe("in a group", () => {
  it("reaches the group's Wealth that the person sees and may log, and nothing of their own or anyone's own numbers", async () => {
    const w = await numbersChat();
    const group = w.family;
    const joint = await w.define(SAM, group, { kind: "balance", name: "Joint", currency: "USD" });
    const owners = await w.define(SAM, group, { kind: "balance", name: "Savings 4417", currency: "USD", seenBy: "owners" });
    const ownersLog = await w.define(SAM, group, { kind: "balance", name: "Mortgage", currency: "USD", account: "loan", loggers: "owners" });
    const spending = await w.define(SAM, group, { kind: "spending", model: "read" });
    const linsSleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });

    // Lin's prompt in Family: what she sees there, and not her own space's.
    const lins = await w.ask(LIN, group, [
      ["log", { metric: joint, value: 1200 }],
      ["log", { metric: owners, value: 1 }],
      // That she may not log it is said before anything about the value, which no account holds.
      ["log", { metric: ownersLog, value: 1e12 }],
      ["log", { metric: linsSleep, value: 7 }],
      ["log", { metric: spending, value: 35.5, tag: "groceries" }],
    ]);
    const prompt = systemOf(lins.requests[0]!);
    expect(prompt).toContain('in the group "Family", which lin shares with others.');
    expect(prompt.split("\n").filter((line) => line.startsWith("- metric "))).toEqual([
      `- metric ${joint}: "Joint", balance, other account in USD, a day is its last value, log only`,
      `- metric ${ownersLog}: "Mortgage", balance, loan account in USD, a day is its last value, log only`,
      `- metric ${spending}: spending, money, each entry in its own currency (CNY or USD), a day is its sum, log and read`,
    ]);
    for (const absent of [owners, "4417", linsSleep]) expect(prompt, absent).not.toContain(absent);
    expect(lins.results).toEqual([
      LOGGED_TODAY,
      NOT_HERE,
      "This metric is logged by the group's owners and the people they chose.",
      NOT_HERE,
      { ...LOGGED_TODAY, others: [] },
    ]);

    // Sam, an owner, a moment later, for the day that is Lin's today: the same amount to the same metric is his own, no
    // double of hers, and of that day's other entries his model is told his own alone.
    w.setNow("2026-11-30T23:05:20.000Z");
    const sams = await w.ask(SAM, group, [
      ["log", { metric: spending, value: 35.5, tag: "groceries", day: "2026-12-01" }],
      ["log", { metric: spending, value: 8, tag: "transport", day: "2026-12-01" }],
      ["log", { metric: owners, value: 1 }],
      ["log", { metric: ownersLog, value: -250000 }],
    ]);
    expect(sams.results).toEqual([
      { ...LOGGED_TODAY, others: [] },
      { ...LOGGED_TODAY, others: [{ value: 35.5, currency: "USD", tag: "groceries" }] },
      { logged: true, entry: ENTRY_ID, day: "2026-11-30" },
      { logged: true, entry: ENTRY_ID, day: "2026-11-30" },
    ]);
    expect((await w.entries(SAM, group, spending)).map((entry) => [entry.value, entry.currency, entry.day, entry.createdBy]).sort()).toEqual(
      [
        [3550, "CNY", "2026-12-01", w.lin.id],
        [3550, "USD", "2026-12-01", w.sam.id],
        [800, "USD", "2026-12-01", w.sam.id],
      ].sort(),
    );
    // Kim, who has no model of her own, is asked for one: nobody else's answers for her.
    expect((await w.say(KIM, group, "Hello")).events).toEqual([{ type: "error", failure: "no_model", detail: expect.any(String) }]);
    expect(w.errors).toEqual([]);
  });

  it("changes what its person logged from the conversation while they may still log the metric, and no one else's entry", async () => {
    const w = await numbersChat();
    const group = w.family;
    const joint = await w.define(SAM, group, { kind: "balance", name: "Joint", currency: "USD" });
    const first = await w.ask(LIN, group, [["log", { metric: joint, value: 1200 }]]);
    const entry = (first.results[0] as { entry: string }).entry;
    const again = (value: number) => w.ask(LIN, group, [["change_entry", { entry, value }]], { chatId: first.chatId });
    expect((await again(1250)).results).toEqual([{ changed: true, entry, day: "2026-12-01" }]);

    // Its owners now log it alone: her model changes it no more, though she sees it still.
    expect((await w.call(SAM, "PATCH", `/api/spaces/${group}/metrics/${joint}`, { loggers: "owners" })).status).toBe(200);
    expect((await again(1300)).results).toEqual(["This metric is logged by the group's owners and the people they chose."]);
    expect((await w.call(SAM, "PATCH", `/api/spaces/${group}/metrics/${joint}`, { loggers: "members" })).status).toBe(200);
    // An entry that is someone else's is not hers to change, even under an ID her conversation knows (which no route brings about).
    w.db.prepare("UPDATE entries SET created_by = ? WHERE space_id = ? AND id = ?").run(w.sam.id, group, entry);
    expect((await again(1300)).results).toEqual([NOT_HERE]);
    expect((await w.entries(SAM, group, joint)).map((row) => row.value)).toEqual([125_000]);
    expect(w.errors).toEqual([]);
  });

  it("adds a metric for its owners alone, of Wealth's kinds alone, and tells the model who sees it", async () => {
    const w = await numbersChat();
    const group = w.family;
    const lins = await w.ask(LIN, group, [["define_metric", { kind: "spending" }]]);
    expect(lins.results).toEqual(["Defining a group's metrics is for the group's owners."]);
    const sams = await w.ask(SAM, group, [
      ["define_metric", { kind: "sleep" }],
      ["define_metric", { kind: "own", name: "Chores", unit: "times" }],
      ["define_metric", { kind: "balance", name: "Joint", currency: "USD", account: "checking" }],
    ]);
    const joint = (sams.results[2] as { added: string }).added;
    expect(sams.results).toEqual([
      "kind: A group keeps Wealth's metrics alone.",
      "kind: A group keeps Wealth's metrics alone.",
      {
        added: METRIC_ID,
        line: `- metric ${joint}: "Joint", balance, checking account in USD, a day is its last value, log only`,
        note: "Every member of the group sees it and may log to it. Its owners change who does on Wealth's page: tell the person so.",
      },
    ]);
    expect(sams.actions).toEqual([{ type: "action", action: "metric_added", metricId: joint, metricName: "Joint", metricKind: "balance", unit: null }]);
    const metrics = (await (await w.call(LIN, "GET", `/api/spaces/${group}/metrics`)).json()) as { metrics: Record<string, unknown>[] };
    expect(metrics.metrics).toMatchObject([{ id: joint, kind: "balance", name: "Joint", currency: "USD", account: "checking", model: "log", seenBy: "members", loggers: "members" }]);
    expect(w.errors).toEqual([]);
  });
});

describe("define_metric", () => {
  it("adds a metric of the person's own space with its target in their units, at log only, and the next message's prompt lists it", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const turn = await w.ask(LIN, mine, [
      ["define_metric", { kind: "sleep", target: 7.5 }],
      ["define_metric", { kind: "weight", target: 110 }],
      ["define_metric", { kind: "workout", target: 150, per: "week" }],
      ["define_metric", { kind: "own", name: "Pages read", unit: "pages", daily: "sum", target: 20 }],
      ["define_metric", { kind: "own", name: "Blood pressure", unit: "mmHg", daily: "mean" }],
      ["define_metric", { kind: "balance", name: "Everyday", currency: "CNY", account: "checking" }],
    ]);
    const ids = turn.results.map((result) => (result as { added: string }).added);
    // A target is not in its line while the metric is at log only.
    expect(turn.results.map((result) => (result as { line: string }).line)).toEqual([
      `- metric ${ids[0]}: sleep, hours, a day is its sum, log only`,
      `- metric ${ids[1]}: weight, jin, a day is its last value, log only`,
      `- metric ${ids[2]}: workout, minutes, a day is its sum, log only`,
      `- metric ${ids[3]}: "Pages read", own, "pages", a day is its sum, log only`,
      `- metric ${ids[4]}: "Blood pressure", own, "mmHg", a day is its mean, log only`,
      `- metric ${ids[5]}: "Everyday", balance, checking account in CNY, a day is its last value, log only`,
    ]);
    const { metrics } = (await (await w.call(LIN, "GET", `/api/spaces/${mine}/metrics`)).json()) as { metrics: Record<string, unknown>[] };
    expect(metrics.map((metric) => [metric.kind, metric.name, metric.unit, metric.daily, metric.target, metric.targetPer, metric.model, metric.currency])).toEqual([
      // 7.5 hours are 450 minutes, 110 jin 55 kg.
      ["sleep", null, null, "sum", 450, "day", "log", null],
      ["weight", null, null, "last", 55, "day", "log", null],
      ["workout", null, null, "sum", 150, "week", "log", null],
      ["own", "Pages read", "pages", "sum", 20, "day", "log", null],
      ["own", "Blood pressure", "mmHg", "mean", null, "day", "log", null],
      ["balance", "Everyday", null, "last", null, "day", "log", "CNY"],
    ]);
    expect(turn.actions.map((action) => [action.action, action.metricId, action.metricName, action.metricKind, action.unit])).toEqual([
      ["metric_added", ids[0], null, "sleep", null],
      ["metric_added", ids[1], null, "weight", null],
      ["metric_added", ids[2], null, "workout", null],
      ["metric_added", ids[3], "Pages read", "own", "pages"],
      ["metric_added", ids[4], "Blood pressure", "own", "mmHg"],
      ["metric_added", ids[5], "Everyday", "balance", null],
    ]);

    const next = await w.ask(LIN, mine, [["log", { metric: ids[3], value: 12 }]], { chatId: turn.chatId });
    expect(systemOf(next.requests[0]!).split("\n").filter((line) => line.startsWith("- metric "))).toEqual(turn.results.map((result) => (result as { line: string }).line));
    expect(next.results).toEqual([LOGGED_TODAY]);
    expect(w.errors).toEqual([]);
  });

  it("refuses what the routes refuse, a target for Wealth's kinds, and everything where an assistant may only read", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const turn = await w.ask(LIN, mine, [
      ["define_metric", { kind: "own", unit: "glasses" }],
      ["define_metric", { kind: "sleep", unit: "naps" }],
      ["define_metric", { kind: "sleep", daily: "mean" }],
      ["define_metric", { kind: "balance", name: "Everyday" }],
      ["define_metric", { kind: "sleep", currency: "CNY" }],
      ["define_metric", { kind: "spending", target: 3000 }],
      ["define_metric", { kind: "balance", name: "Savings", currency: "CNY", target: 100000 }],
      ["define_metric", { kind: "sleep", per: "week" }],
      ["define_metric", { kind: "naps" }],
    ]);
    expect(turn.results.slice(0, 8)).toEqual([
      "name: A metric of one's own needs a name.",
      "unit: Only a metric of one's own has a unit to choose.",
      "daily: How a day adds up is fixed by the metric's kind.",
      "currency: An account needs its currency.",
      "currency: Only an account has a currency of its own.",
      "target: An account, spending and income take no target. What a month may cost is a budget, which the person sets on Wealth's page.",
      "target: An account, spending and income take no target. What a month may cost is a budget, which the person sets on Wealth's page.",
      "per: What a target is for goes with a target.",
    ]);
    expect(turn.results[8]).toMatch(/^The input does not fit the tool: /);
    expect(turn.actions).toEqual([]);
    expect(w.db.prepare("SELECT count(*) AS n FROM metrics").get()).toEqual({ n: 0 });

    w.assistant(mine, "view");
    const readOnly = await w.ask(LIN, mine, [["define_metric", { kind: "sleep" }]]);
    expect(readOnly.results).toEqual(["This space's owners let an assistant read only: nothing is logged, changed or added here."]);
    expect(w.db.prepare("SELECT count(*) AS n FROM metrics").get()).toEqual({ n: 0 });
    expect(w.errors).toEqual([]);
  });
});

describe("change_entry", () => {
  it("changes the value, day or note of an entry the conversation logged, in the same answer or a later one, and keeps what it was", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep" });
    // In one answer: the model logs, reads the entry's ID from the tool's answer, and corrects it.
    w.answer(
      () => openAiAnswer({ tool_calls: [toolCall("call_1", "log", { metric: sleep, value: 7.5, note: "Woke twice" })] }, "tool_calls"),
      (sent) => {
        const { entry } = resultsIn(sent)[0] as { entry: string };
        return openAiAnswer({ tool_calls: [toolCall("call_1", "change_entry", { entry, value: 6.5 })] }, "tool_calls");
      },
      () => openAiAnswer({ content: "6.5 it is." }),
    );
    const first = await w.say(LIN, mine, "slept 7.5, no, 6.5");
    expect(first.events.at(-1)).toEqual({ type: "done" });
    expect(resultsIn(w.sent.at(-1)!)).toEqual([LOGGED_TODAY, { changed: true, entry: ENTRY_ID, day: "2026-12-01" }]);
    const [entry] = await w.entries(LIN, mine, sleep);
    expect(entry).toMatchObject({ value: 390, day: "2026-12-01", note: "Woke twice", source: "chat" });
    expect(first.events.filter((event) => event.type === "action")).toMatchObject([
      { action: "number_logged", entryId: entry!.id, value: 450 },
      { action: "number_changed", entryId: entry!.id, value: 390, previous: 450, day: "2026-12-01", previousDay: "2026-12-01", note: "Woke twice", previousNote: "Woke twice" },
    ]);

    // Later in the conversation: in minutes, to another day, and its note taken away by an empty one.
    w.setNow("2026-12-01T09:00:00.000Z");
    const later = await w.ask(
      LIN,
      mine,
      [
        ["change_entry", { entry: entry!.id, value: 400, unit: "minutes" }],
        ["change_entry", { entry: entry!.id, day: "2026-11-30", note: "" }],
      ],
      { chatId: first.chatId },
    );
    expect(later.results).toEqual([
      { changed: true, entry: entry!.id, day: "2026-12-01" },
      { changed: true, entry: entry!.id, day: "2026-11-30" },
    ]);
    expect(later.actions).toMatchObject([
      { action: "number_changed", value: 400, previous: 390, at: "2026-12-01T09:00:00.000Z" },
      { action: "number_changed", value: 400, previous: 400, day: "2026-11-30", previousDay: "2026-12-01", note: null, previousNote: "Woke twice" },
    ]);
    expect(await w.entries(LIN, mine, sleep)).toMatchObject([{ id: entry!.id, value: 400, day: "2026-11-30", note: null, source: "chat" }]);
    // The next prompt lists it as the conversation left it.
    const next = await w.ask(LIN, mine, [], { chatId: first.chatId });
    expect(systemOf(next.requests[0]!)).toContain(`- entry ${entry!.id}: metric ${sleep}, 2026-11-30, 6.67 hours`);
    expect(w.errors).toEqual([]);
  });

  it("changes nothing the conversation did not log, nothing older than 24 hours, and nothing its person took back or hid", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep" });
    const byHand = await w.log(LIN, mine, sleep, { key: "by-hand", day: "2026-11-29", value: 400 });
    const other = await w.ask(LIN, mine, [["log", { metric: sleep, value: 8 }]]);
    const others = (other.results[0] as { entry: string }).entry;
    const here = await w.ask(LIN, mine, [["log", { metric: sleep, value: 7.5 }]]);
    const mineHere = (here.results[0] as { entry: string }).entry;

    const notLoggedHere = "entry: This conversation logged no entry with that ID; older entries are changed on their metric's page.";
    const refused = await w.ask(
      LIN,
      mine,
      [
        ["change_entry", { entry: byHand.id, value: 6 }],
        ["change_entry", { entry: others, value: 6 }],
        ["change_entry", { entry: "e-0000000000", value: 6 }],
        ["change_entry", { entry: mineHere }],
        ["change_entry", { entry: mineHere, unit: "minutes", day: "2026-11-30" }],
        ["change_entry", { entry: mineHere, value: 25 }],
        ["change_entry", { entry: mineHere, day: "2026-12-09" }],
      ],
      { chatId: here.chatId },
    );
    expect(refused.results).toEqual([
      notLoggedHere,
      notLoggedHere,
      notLoggedHere,
      "Give a value, a day or a note to change.",
      "unit: A unit goes with a value.",
      "value: A value of this metric is from 0 to 24 hours.",
      "day: A day is at most one day after the writer's today.",
    ]);
    expect(refused.actions).toEqual([]);

    // 24 hours after it was logged it may still be changed; a second later no more, and the prompt lists it no longer.
    w.setNow("2026-12-01T23:05:00.000Z");
    const inTime = await w.ask(LIN, mine, [["change_entry", { entry: mineHere, value: 7 }]], { chatId: here.chatId });
    expect(inTime.results).toEqual([{ changed: true, entry: mineHere, day: "2026-12-01" }]);
    expect(systemOf(inTime.requests[0]!)).toContain(`- entry ${mineHere}: metric ${sleep}, 2026-12-01, 7.5 hours`);
    w.setNow("2026-12-01T23:05:01.000Z");
    const late = await w.ask(LIN, mine, [["change_entry", { entry: mineHere, value: 6 }]], { chatId: here.chatId });
    expect(late.results).toEqual(["entry: It was logged more than 24 hours ago: the person changes it on its metric's page."]);
    expect(systemOf(late.requests[0]!)).not.toContain("What this conversation logged");
    expect((await w.entries(LIN, mine, sleep)).map((entry) => [entry.id, entry.value]).sort()).toEqual(
      [
        [byHand.id, 400],
        [others, 480],
        [mineHere, 420],
      ].sort(),
    );

    // An entry its person took back with Undo is gone for the conversation too; one whose metric they hid or archived is not changed.
    w.setNow("2026-12-02T01:00:00.000Z");
    const fresh = await w.ask(LIN, mine, [["log", { metric: sleep, value: 5 }], ["log", { metric: sleep, value: 5.5 }]], { chatId: here.chatId });
    const [undone, kept] = fresh.results.map((result) => (result as { entry: string }).entry);
    expect((await w.call(LIN, "DELETE", `/api/spaces/${mine}/entries/${undone}`)).status).toBe(204);
    const afterUndo = await w.ask(LIN, mine, [["change_entry", { entry: undone, value: 6 }]], { chatId: here.chatId });
    expect(afterUndo.results).toEqual([NOT_HERE]);
    expect(systemOf(afterUndo.requests[0]!)).not.toContain(undone);
    expect(systemOf(afterUndo.requests[0]!)).toContain(`- entry ${kept}: metric ${sleep}, 2026-12-02, 5.5 hours`);
    expect((await w.call(LIN, "PATCH", `/api/spaces/${mine}/metrics/${sleep}`, { archived: true })).status).toBe(200);
    const afterArchive = await w.ask(LIN, mine, [["change_entry", { entry: kept, value: 6 }]], { chatId: here.chatId });
    expect(afterArchive.results).toEqual(["entry: This metric is archived; the person opens it again on its page first."]);
    expect(systemOf(afterArchive.requests[0]!)).not.toContain("What this conversation logged");
    expect((await w.call(LIN, "PATCH", `/api/spaces/${mine}/metrics/${sleep}`, { archived: false, model: "hidden" })).status).toBe(200);
    expect((await w.ask(LIN, mine, [["change_entry", { entry: kept, value: 6 }]], { chatId: here.chatId })).results).toEqual([NOT_HERE]);
    expect((await w.entries(LIN, mine, sleep)).find((entry) => entry.id === kept)).toMatchObject({ value: 330 });
    expect(w.errors).toEqual([]);
  });

  it("tells the model nothing of what its person set right on the metric's page since: a change's answer, the next prompt and a double's refusal hold what the conversation wrote", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    // At log only, as every metric starts: the model reads nothing of it.
    const sleep = await w.define(LIN, mine, { kind: "sleep" });
    const first = await w.ask(LIN, mine, [["log", { metric: sleep, value: 7.5 }]]);
    const entry = (first.results[0] as { entry: string }).entry;
    const patch = (body: Record<string, unknown>) => w.call(LIN, "PATCH", `/api/spaces/${mine}/entries/${entry}`, body);

    // Lin moves it to another day herself. Said again within two minutes, it is a double still, of the day the conversation gave it.
    expect((await patch({ day: "2026-11-27" })).status).toBe(200);
    const again = await w.ask(LIN, mine, [["log", { metric: sleep, value: 7.5 }]], { chatId: first.chatId });
    expect(again.results).toEqual([expect.stringContaining(`less than two minutes ago (entry ${entry}, for 2026-12-01), so`)]);

    // And sets its value right: 6 h 13 min. A note the model adds leaves both as she typed them, and tells it neither.
    expect((await patch({ value: 373 })).status).toBe(200);
    const noted = await w.ask(LIN, mine, [["change_entry", { entry, note: "Woke twice" }]], { chatId: first.chatId });
    expect(noted.results).toEqual([{ changed: true, entry, day: "2026-12-01" }]);
    expect(await w.entries(LIN, mine, sleep)).toMatchObject([{ id: entry, value: 373, day: "2026-11-27", note: "Woke twice" }]);
    // What Lin is shown is the entry as it is, for her card and its Undo.
    expect(noted.actions).toMatchObject([
      { action: "number_changed", value: 373, previous: 373, day: "2026-11-27", previousDay: "2026-11-27", note: "Woke twice", previousNote: null },
    ]);
    const next = await w.ask(LIN, mine, [], { chatId: first.chatId });
    expect(systemOf(next.requests[0]!)).toContain(`- entry ${entry}: metric ${sleep}, 2026-12-01, 7.5 hours`);

    // What the model changes itself it knows from then on, in the same answer too: the value, then the day, then a note again.
    const changed = await w.ask(
      LIN,
      mine,
      [
        ["change_entry", { entry, value: 7 }],
        ["change_entry", { entry, day: "2026-11-29" }],
        ["change_entry", { entry, note: "" }],
      ],
      { chatId: first.chatId },
    );
    expect(changed.results).toEqual([
      { changed: true, entry, day: "2026-12-01" },
      { changed: true, entry, day: "2026-11-29" },
      { changed: true, entry, day: "2026-11-29" },
    ]);
    expect(await w.entries(LIN, mine, sleep)).toMatchObject([{ id: entry, value: 420, day: "2026-11-29", note: null }]);
    const last = await w.ask(LIN, mine, [], { chatId: first.chatId });
    expect(systemOf(last.requests[0]!)).toContain(`- entry ${entry}: metric ${sleep}, 2026-11-29, 7 hours`);

    // A day the model gives is the day it is answered, and knows in that answer, though Lin had moved the entry there already.
    w.setNow("2026-12-01T01:00:00.000Z");
    const second = await w.ask(LIN, mine, [["log", { metric: sleep, value: 8 }]], { chatId: first.chatId });
    const other = (second.results[0] as { entry: string }).entry;
    expect((await w.call(LIN, "PATCH", `/api/spaces/${mine}/entries/${other}`, { day: "2026-11-30" })).status).toBe(200);
    const moved = await w.ask(
      LIN,
      mine,
      [
        ["change_entry", { entry: other, day: "2026-11-30" }],
        ["change_entry", { entry: other, note: "A nap" }],
      ],
      { chatId: first.chatId },
    );
    expect(moved.results).toEqual([
      { changed: true, entry: other, day: "2026-11-30" },
      { changed: true, entry: other, day: "2026-11-30" },
    ]);

    // Nothing any request carried held the day or the value she typed for the first.
    expect(w.sent.length).toBeGreaterThan(12);
    for (const sent of w.sent) {
      const carried = withoutIds(JSON.stringify(sent.body));
      expect(carried).not.toContain("2026-11-27");
      expect(carried).not.toMatch(/6\.22|373/);
    }
    expect(w.errors).toEqual([]);
  });
});

describe("read_numbers", () => {
  it("reads by day, week or month in the person's units, with the days that have a value, those on target and the streaks", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep", target: 450, model: "read" });
    const weight = await w.define(LIN, mine, { kind: "weight", name: "Morning weight", model: "read" });
    // Two weeks of sleep but for Friday 27 November; her target met on 24, 25, 26, 28, 29 and 30 November and today.
    const nights: [string, number][] = [
      ["2026-11-23", 400],
      ["2026-11-24", 450],
      ["2026-11-25", 480],
      ["2026-11-26", 465],
      ["2026-11-28", 500],
      ["2026-11-29", 450],
      ["2026-11-30", 455],
      ["2026-12-01", 470],
    ];
    for (const [day, value] of nights) await w.log(LIN, mine, sleep, { key: `sleep-${day}`, day, value });
    await w.log(LIN, mine, weight, { key: "w-1", day: "2026-11-30", value: 56.5 });
    await w.log(LIN, mine, weight, { key: "w-2", day: "2026-12-01", value: 56 });

    const turn = await w.ask(LIN, mine, [
      ["read_numbers", { metrics: [sleep], from: "2026-11-28", to: "2026-12-01", by: "day" }],
      ["read_numbers", { metrics: [sleep, weight, sleep], from: "2026-11-25", to: "2026-12-01", by: "week" }],
      ["read_numbers", { metrics: [weight], from: "2026-11-15", to: "2026-12-01", by: "month" }],
    ]);
    // What its page reads of its streaks, which the tool must agree with.
    const page = (await (await w.call(LIN, "GET", `/api/spaces/${mine}/metrics/${sleep}/days?from=2026-11-28&to=2026-12-01`)).json()) as { streak: unknown };
    expect(page.streak).toEqual({ per: "day", current: 4, best: 4 });
    expect(turn.results[0]).toEqual({
      from: "2026-11-28",
      to: "2026-12-01",
      by: "day",
      today: "2026-12-01",
      metrics: [
        {
          metric: sleep,
          kind: "sleep",
          unit: "hours",
          periods: [
            { start: "2026-11-28", value: 8.33, days: 1, met: true, daysOnTarget: 1 },
            { start: "2026-11-29", value: 7.5, days: 1, met: true, daysOnTarget: 1 },
            { start: "2026-11-30", value: 7.58, days: 1, met: true, daysOnTarget: 1 },
            { start: "2026-12-01", value: 7.83, days: 1, met: true, daysOnTarget: 1 },
          ],
          summary: { average: 7.81, days: 4, daysOnTarget: 4 },
          streak: page.streak,
        },
      ],
    });
    // By week, whole weeks from Monday: a week's total, its daily mean, its days with a value and those on target.
    expect(turn.results[1]).toEqual({
      from: "2026-11-23",
      to: "2026-12-06",
      by: "week",
      today: "2026-12-01",
      metrics: [
        {
          metric: sleep,
          kind: "sleep",
          unit: "hours",
          periods: [
            { start: "2026-11-23", value: 45.75, mean: 7.63, days: 6, daysOnTarget: 5 },
            { start: "2026-11-30", value: 15.42, mean: 7.71, days: 2, daysOnTarget: 2 },
          ],
          summary: { average: 7.65, days: 8, daysOnTarget: 7 },
          streak: page.streak,
        },
        {
          metric: weight,
          name: "Morning weight",
          kind: "weight",
          unit: "jin",
          // A week of weights is the mean of its days, in her jin.
          periods: [{ start: "2026-11-30", value: 112.5, mean: 112.5, days: 2 }],
          summary: { average: 112.5, days: 2 },
          streak: { per: "day", current: 2, best: 2 },
        },
      ],
    });
    expect(turn.results[2]).toMatchObject({
      from: "2026-11-01",
      to: "2026-12-31",
      by: "month",
      metrics: [
        {
          periods: [
            { start: "2026-11-01", value: 113, mean: 113, days: 1 },
            { start: "2026-12-01", value: 112, mean: 112, days: 1 },
          ],
        },
      ],
    });
    expect(turn.actions).toMatchObject([
      { action: "numbers_read", metrics: [{ metricId: sleep }], from: "2026-11-28", to: "2026-12-01", by: "day" },
      { action: "numbers_read", metrics: [{ metricId: sleep }, { metricId: weight, metricName: "Morning weight", metricKind: "weight" }], from: "2026-11-23", to: "2026-12-06", by: "week" },
      { action: "numbers_read", metrics: [{ metricId: weight }], from: "2026-11-01", to: "2026-12-31", by: "month" },
    ]);
    expect(w.errors).toEqual([]);
  });

  it("counts a rest day of the person's as the page does, and reads pounds and miles to Sam", async () => {
    const w = await numbersChat();
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep", target: 450, model: "read" });
    for (const [day, value] of [["2026-11-27", 460], ["2026-11-28", 455], ["2026-11-30", 470], ["2026-12-01", 480]] as const) {
      await w.log(LIN, w.linsSpace, sleep, { key: `sleep-${day}`, day, value });
    }
    expect((await w.call(LIN, "POST", "/api/me/rest-days", { from: "2026-11-29", to: "2026-11-29", reason: "ill" })).status).toBe(201);
    const lins = await w.ask(LIN, w.linsSpace, [["read_numbers", { metrics: [sleep], from: "2026-12-01", to: "2026-12-01", by: "day" }]]);
    // The rest day on the 29th breaks nothing: four days in a row.
    expect((lins.results[0] as { metrics: { streak: unknown }[] }).metrics[0]!.streak).toEqual({ per: "day", current: 4, best: 4 });

    const weight = await w.define(SAM, w.samsSpace, { kind: "weight", model: "read" });
    const distance = await w.define(SAM, w.samsSpace, { kind: "distance", target: 5, model: "read" });
    await w.log(SAM, w.samsSpace, weight, { key: "w", day: "2026-11-30", value: 70.216099 });
    await w.log(SAM, w.samsSpace, distance, { key: "d", day: "2026-11-30", value: 8.04672 });
    const sams = await w.ask(SAM, w.samsSpace, [["read_numbers", { metrics: [weight, distance], from: "2026-11-30", to: "2026-11-30", by: "day" }]]);
    expect(sams.results[0]).toMatchObject({
      today: "2026-11-30",
      metrics: [
        { unit: "lb", periods: [{ start: "2026-11-30", value: 154.8, days: 1 }] },
        { unit: "mi", periods: [{ start: "2026-11-30", value: 5, days: 1, met: true, daysOnTarget: 1 }] },
      ],
    });
    expect(w.errors).toEqual([]);
  });

  it("keeps money apart by currency, with its categories, and an account in its own currency", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const spending = await w.define(LIN, mine, { kind: "spending", name: "Household", model: "read" });
    const account = await w.define(LIN, mine, { kind: "balance", name: "Everyday", currency: "CNY", model: "read" });
    const spent: [string, number, string, string | undefined][] = [
      ["2026-11-28", 3550, "CNY", "food"],
      ["2026-11-28", 1800, "CNY", "transport"],
      ["2026-11-30", 1299, "USD", "shopping"],
      ["2026-12-01", 4200, "CNY", "food"],
      ["2026-12-01", 500, "CNY", undefined],
    ];
    for (const [index, [day, value, currency, tag]] of spent.entries()) {
      await w.log(LIN, mine, spending, { key: `s-${index}`, day, value, currency, ...(tag ? { tag } : {}), note: `secret note ${index}` });
    }
    await w.log(LIN, mine, account, { key: "b-1", day: "2026-11-28", value: 1_234_567 });
    await w.log(LIN, mine, account, { key: "b-2", day: "2026-12-01", value: 1_200_000 });

    const turn = await w.ask(LIN, mine, [["read_numbers", { metrics: [spending, account], from: "2026-11-25", to: "2026-12-01", by: "week" }]]);
    expect(turn.results[0]).toEqual({
      from: "2026-11-23",
      to: "2026-12-06",
      by: "week",
      today: "2026-12-01",
      metrics: [
        {
          metric: spending,
          name: "Household",
          kind: "spending",
          unit: "money, by currency",
          periods: [
            { start: "2026-11-23", days: 1, amounts: [{ currency: "CNY", amount: 53.5 }] },
            {
              start: "2026-11-30",
              days: 2,
              amounts: [
                { currency: "CNY", amount: 47 },
                { currency: "USD", amount: 12.99 },
              ],
            },
          ],
          summary: {
            days: 3,
            amounts: [
              { currency: "CNY", amount: 100.5 },
              { currency: "USD", amount: 12.99 },
            ],
            categories: [
              { currency: "CNY", amount: 77.5, category: "food" },
              { currency: "CNY", amount: 18, category: "transport" },
              { currency: "CNY", amount: 5, category: null },
              { currency: "USD", amount: 12.99, category: "shopping" },
            ],
          },
          streak: { per: "day", current: 2, best: 2 },
        },
        {
          metric: account,
          name: "Everyday",
          kind: "balance",
          unit: "CNY",
          periods: [
            { start: "2026-11-23", value: 12345.67, mean: 12345.67, days: 1 },
            { start: "2026-11-30", value: 12000, mean: 12000, days: 1 },
          ],
          summary: { average: 12172.84, days: 2 },
          streak: { per: "day", current: 1, best: 1 },
        },
      ],
    });
    // Numbers are read, not what was written beside them.
    expect(JSON.stringify(turn.requests.map((request) => request.body))).not.toContain("secret note");
    expect(w.errors).toEqual([]);
  });

  it("reads at most 400 periods a call, all its metrics together, and no days the wrong way round", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep", model: "read" });
    const steps = await w.define(LIN, mine, { kind: "steps", model: "read" });
    await w.log(LIN, mine, sleep, { key: "a", day: "2025-10-28", value: 420 });
    const turn = await w.ask(LIN, mine, [
      // 400 days to today.
      ["read_numbers", { metrics: [sleep], from: "2025-10-28", to: "2026-12-01", by: "day" }],
      ["read_numbers", { metrics: [sleep], from: "2025-10-27", to: "2026-12-01", by: "day" }],
      ["read_numbers", { metrics: [sleep, steps], from: "2026-05-15", to: "2026-12-01", by: "day" }],
      // Five years by month are 60 periods a metric.
      ["read_numbers", { metrics: [sleep, steps], from: "2021-12-02", to: "2026-12-01", by: "month" }],
      ["read_numbers", { metrics: [sleep], from: "2026-12-01", to: "2026-11-30", by: "day" }],
    ]);
    expect(turn.results[0]).toMatchObject({ from: "2025-10-28", to: "2026-12-01", metrics: [{ periods: [{ start: "2025-10-28", value: 7 }] }] });
    expect(turn.results[1]).toBe(
      "from: One call reads at most 400 periods, all its metrics together; this one asks for 1 × 401. Read fewer metrics, fewer days, or by week or month.",
    );
    expect(turn.results[2]).toBe(
      "from: One call reads at most 400 periods, all its metrics together; this one asks for 2 × 201. Read fewer metrics, fewer days, or by week or month.",
    );
    expect(turn.results[3]).toMatchObject({ from: "2021-12-01", to: "2026-12-31", by: "month" });
    expect(turn.results[4]).toBe("to: The last day comes before the first.");
    expect(turn.actions).toHaveLength(2);
    expect(w.errors).toEqual([]);
  });

  it("is all an assistant has where it may only read, and reads there what is at log and read alone", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep", model: "read" });
    const steps = await w.define(LIN, mine, { kind: "steps" });
    await w.log(LIN, mine, sleep, { key: "a", day: "2026-12-01", value: 450 });
    const first = await w.ask(LIN, mine, [["log", { metric: steps, value: 9000 }]]);
    const logged = (first.results[0] as { entry: string }).entry;

    w.assistant(mine, "view");
    const turn = await w.ask(
      LIN,
      mine,
      [
        ["read_numbers", { metrics: [sleep], from: "2026-12-01", to: "2026-12-01", by: "day" }],
        ["read_numbers", { metrics: [steps], from: "2026-12-01", to: "2026-12-01", by: "day" }],
        ["log", { metric: sleep, value: 7 }],
        ["change_entry", { entry: logged, value: 9500 }],
      ],
      { chatId: first.chatId },
    );
    const readOnly = "This space's owners let an assistant read only: nothing is logged, changed or added here.";
    expect(turn.results).toEqual([
      expect.objectContaining({ metrics: [expect.objectContaining({ periods: [{ start: "2026-12-01", value: 7.5, days: 1 }] })] }),
      `metrics: ${steps} is at log only: you may log to it but not read it. Its person lets you read it by choosing "Log and read" on its page.`,
      readOnly,
      readOnly,
    ]);
    const prompt = systemOf(turn.requests[0]!);
    expect((turn.requests[0]!.body.tools as { function: { name: string } }[]).map((tool) => tool.function.name)).toEqual(["read_numbers"]);
    // What it logged while it might is not offered for a change that it may no longer make.
    expect(prompt).not.toContain("What this conversation logged");
    expect(prompt).not.toContain(logged);
    expect((await w.entries(LIN, mine, steps)).map((entry) => entry.value)).toEqual([9000]);
    expect(await w.entries(LIN, mine, sleep)).toHaveLength(1);
    expect(w.errors).toEqual([]);
  });
});

describe("owners who change their mind while the model answers", () => {
  it("are obeyed by the next call: nothing more is changed once they let it read only, nothing read once they switch it off", async () => {
    const w = await numbersChat();
    const mine = w.linsSpace;
    const sleep = await w.define(LIN, mine, { kind: "sleep", model: "read" });
    const log = (value: number) => openAiAnswer({ tool_calls: [toolCall("call_1", "log", { metric: sleep, value })] }, "tool_calls");
    const read = () => openAiAnswer({ tool_calls: [toolCall("call_1", "read_numbers", { metrics: [sleep], from: "2026-12-01", to: "2026-12-01", by: "day" })] }, "tool_calls");
    w.answer(
      () => log(7),
      () => {
        w.assistant(mine, "view");
        return log(8);
      },
      () => read(),
      () => {
        w.assistant(mine, "none");
        return read();
      },
      () => openAiAnswer({ content: "I had to stop." }),
    );
    const { events, chatId } = await w.say(LIN, mine, "slept 7, then 8, and how was it?");
    expect(events.map((event) => event.type)).toEqual(["action", "action", "text", "done"]);
    expect(resultsIn(w.sent.at(-1)!)).toEqual([
      { ...LOGGED_TODAY, others: [] },
      "This space's owners let an assistant read only: nothing is logged, changed or added here.",
      expect.objectContaining({ by: "day" }),
      "The assistant was switched off in this space: do nothing more here.",
    ]);
    expect((await w.entries(LIN, mine, sleep)).map((entry) => entry.value)).toEqual([420]);
    // The next message asks no model at all.
    expect((await w.say(LIN, mine, "Hello?", chatId)).events).toEqual([{ type: "error", failure: "assistant_off", detail: expect.any(String) }]);
    expect(w.sent).toHaveLength(5);
    expect(w.errors).toEqual([]);
  });

  it("stop the run of one they removed from the group: no tool runs for them, and their model is asked nothing more", async () => {
    const w = await numbersChat();
    const spending = await w.define(SAM, w.family, { kind: "spending", model: "read" });
    w.answer(
      () => {
        // Sam removes Lin from Family while her model is answering: her conversations there go with her place.
        w.db.prepare("DELETE FROM space_members WHERE space_id = ? AND user_id = ?").run(w.family, w.lin.id);
        return openAiAnswer(
          {
            tool_calls: [
              toolCall("call_1", "log", { metric: spending, value: 12 }),
              toolCall("call_2", "read_numbers", { metrics: [spending], from: "2026-12-01", to: "2026-12-01", by: "day" }),
            ],
          },
          "tool_calls",
        );
      },
      () => openAiAnswer({ content: "I cannot." }),
    );
    const events = await eventsOf(await w.call(LIN, "POST", "/api/chat", { spaceId: w.family, message: "12 on lunch" }));
    // Neither call ran, nothing was read for her model or sent to it again, and the stream ended as it was.
    expect(events.map((event) => event.type)).toEqual(["chat"]);
    expect(w.sent).toHaveLength(1);
    expect(w.db.prepare("SELECT count(*) AS n FROM entries").get()).toEqual({ n: 0 });
    expect(w.db.prepare("SELECT count(*) AS n FROM chats").get()).toEqual({ n: 0 });
    expect(w.errors).toEqual([]);
  });
});
