/**
 * A group's leaderboard (docs/quantified.md, "Leaderboard" and "A
 * leaderboard's totals", step 14): the totals, tried as the plan tried
 * them, with Lin in Asia/Shanghai, Sam in America/Los_Angeles and Kim in
 * UTC, at 03:00 UTC on 1 December 2026 (a month's end inside a week) and
 * at 20:00 UTC on 6 December (a week's end); then its routes, as the web
 * app calls them. Who sees a place, and that it gives its totals alone, is
 * numbers/seen.test.ts's. Sample data only.
 */
import {
  apiErrorSchema,
  LEADERBOARD_KINDS,
  leaderboardCardSchema,
  leaderboardLineSchema,
  leaderboardPersonSchema,
  leaderboardPlaceSchema,
  leaderboardSchema,
  METRIC_KINDS,
  myLeaderboardsSchema,
  type Leaderboard,
  type LeaderboardLine,
  type LeaderboardPeriod,
} from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../days";
import { MIGRATIONS } from "../db/migrations";
import { KIM, LIN, NOA, SAM } from "../test-world";
import { myLeaderboards, myPlacesIn, periodDays, readLeaderboard } from "./leaderboard";
import { expectRefusal, numbersWorld, type NumbersWorld } from "./test-numbers";

/** 11:00 on Tuesday 1 December in Shanghai, 19:00 on Monday 30 November in Los Angeles, 03:00 on Tuesday in UTC. */
const MONTHS_END = "2026-12-01T03:00:00.000Z";
/** 04:00 on Monday 7 December in Shanghai, noon on Sunday 6 December in Los Angeles, 20:00 on Sunday in UTC. */
const WEEKS_END = "2026-12-06T20:00:00.000Z";
/** Later than every day a test logs on, so that the route takes each of them. */
const LATER = "2026-12-20T00:00:00.000Z";

/** An answer with nothing in it that the contract does not name, in a line, a place or a person. */
const strictLeaderboard = leaderboardSchema
  .extend({
    cards: leaderboardCardSchema.extend({ lines: leaderboardLineSchema.strict().array() }).strict().array(),
    places: leaderboardPlaceSchema.extend({ heldBack: leaderboardPersonSchema.strict().array() }).strict().array(),
    heldBack: leaderboardPersonSchema.strict().array(),
    members: leaderboardPersonSchema.strict().array(),
  })
  .strict();

/** 400 `invalid_request`, wherever in the request it is. */
async function invalid(response: Response): Promise<void> {
  expect(response.status, await response.clone().text()).toBe(400);
  expect(apiErrorSchema.parse(await response.json()).error.code).toBe("invalid_request");
}

/** `count` days in a row from `from`, each with `value`. */
const run = (from: string, count: number, value: number): Record<string, number> =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [addDays(from, index), value]));

/** The world's people under their names, each in their zone, and what the tests ask of the routes. */
async function leaderboardWorld(start = LATER) {
  const w = numbersWorld(start);
  for (const [who, name, timeZone] of [
    [SAM, "Sam", "America/Los_Angeles"],
    [LIN, "Lin", "Asia/Shanghai"],
    [KIM, "Kim", "UTC"],
    [NOA, "Noa", "UTC"],
  ] as const) {
    expect((await w.call(who, "PATCH", "/api/me", { name, timeZone })).status).toBe(200);
  }
  const people: Record<string, string> = { [SAM]: w.sam.id, [LIN]: w.lin.id, [KIM]: w.kim.id, [NOA]: w.noa.id };
  const spaces: Record<string, string> = { [SAM]: w.samsSpace, [LIN]: w.linsSpace, [KIM]: w.kimsSpace, [NOA]: w.noasSpace };
  const names: Record<string, string> = { [SAM]: "Sam", [LIN]: "Lin", [KIM]: "Kim", [NOA]: "Noa" };
  const person = (who: string) => ({ id: people[who]!, name: names[who]! });

  /** Defines a metric in the person's own space. */
  const metric = (who: string, body: Record<string, unknown>) => w.define(who, spaces[who]!, body);

  /** Logs a value on each day, by hand, through the route. */
  const logDays = async (who: string, metricId: string, days: Record<string, number>) => {
    for (const [day, value] of Object.entries(days)) await w.log(who, spaces[who]!, metricId, { key: `${metricId}-${day}`, day, value });
  };

  /** A group's leaderboard as a person is sent it. */
  const board = async (who: string, period?: LeaderboardPeriod, group: string = w.family): Promise<Leaderboard> => {
    const response = await w.call(who, "GET", `/api/spaces/${group}/leaderboard${period ? `?period=${period}` : ""}`);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return strictLeaderboard.parse(await response.json());
  };

  /** The lines of a kind's card on it, or none where it has no such card. */
  const lines = async (who: string, period: LeaderboardPeriod, kind = "steps", group: string = w.family) =>
    (await board(who, period, group)).cards.find((card) => card.kind === kind)?.lines ?? [];

  /** Puts a metric on a leaderboard, naming the group's other members as its route gives them unless told otherwise. */
  const putOn = async (who: string, metricId: string, body: { today?: boolean; members?: string[] } = {}, group: string = w.family) => {
    const members = body.members ?? (await board(who, undefined, group)).members.map((member) => member.id);
    return w.call(who, "PUT", `/api/spaces/${group}/leaderboard/${metricId}`, { today: body.today ?? false, members });
  };
  const on = async (who: string, metricId: string, body: { today?: boolean; members?: string[] } = {}, group: string = w.family) => {
    const response = await putOn(who, metricId, body, group);
    expect(response.status, await response.clone().text()).toBe(204);
  };

  /** A line as the tests expect it: ranked among those everyone sees, with no tick, unless told otherwise. */
  const line = (who: string, total: number, days: number, rank: number | null, more: Partial<LeaderboardLine> = {}): LeaderboardLine => ({
    userId: people[who]!,
    name: names[who]!,
    total,
    days,
    withToday: false,
    rank,
    shown: "all",
    ...more,
  });

  return { ...w, people, spaces, person, metric, logDays, board, lines, putOn, on, line };
}

type World = Awaited<ReturnType<typeof leaderboardWorld>>;

/** Everyone's steps over November and the week of 30 November, as the plan's totals need them. */
async function withSteps(w: World) {
  const lins = await w.metric(LIN, { kind: "steps" });
  const sams = await w.metric(SAM, { kind: "steps" });
  const kims = await w.metric(KIM, { kind: "steps" });
  await w.logDays(LIN, lins, {
    "2026-10-31": 9999,
    "2026-11-01": 1100,
    ...run("2026-11-02", 27, 2000),
    "2026-11-29": 3000,
    "2026-11-30": 7000,
    "2026-12-01": 9000,
    "2026-12-02": 9500,
    ...run("2026-12-03", 3, 10_000),
    "2026-12-06": 8000,
    "2026-12-07": 300,
  });
  await w.logDays(SAM, sams, {
    "2026-11-01": 1400,
    ...run("2026-11-02", 28, 1700),
    "2026-11-30": 6000,
    ...run("2026-12-01", 5, 6300),
    "2026-12-06": 6600,
    "2026-12-07": 700,
  });
  await w.logDays(KIM, kims, { ...run("2026-11-30", 6, 6250), "2026-12-06": 100 });
  return { lins, sams, kims };
}

describe("a leaderboard's totals", () => {
  let w: World;
  let steps: { lins: string; sams: string; kims: string };
  beforeEach(async () => {
    w = await leaderboardWorld();
    steps = await withSteps(w);
  });

  it("counts the days over for everyone on a card, and with a tick the person's own days and today: a month's end inside a week", async () => {
    await w.on(LIN, steps.lins);
    await w.on(SAM, steps.sams);
    w.setNow(MONTHS_END);
    const lins = { metricId: steps.lins };
    const sams = { metricId: steps.sams };

    // Sam's month is November, and his Monday the 30th is not over: 29 days for each, Lin's too, whose 30th is.
    expect(await w.board(SAM, "this_month")).toMatchObject({ period: "this_month", from: "2026-11-01", to: "2026-11-30" });
    expect(await w.lines(SAM, "this_month")).toEqual([w.line(LIN, 58_100, 29, 1), w.line(SAM, 49_000, 29, 2, sams)]);
    expect(await w.lines(SAM, "last_week")).toEqual([w.line(LIN, 15_000, 7, 1), w.line(SAM, 11_900, 7, 2, sams)]);
    // The week has begun for both, and its Monday counts for neither yet: no day of it is over for Sam.
    expect(await w.board(SAM, "this_week")).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
    expect(await w.lines(SAM, "this_week")).toEqual([w.line(LIN, 0, 0, null), w.line(SAM, 0, 0, null, sams)]);
    // Lin's month is December already, with no day of it over; her weeks are his.
    expect(await w.board(LIN, "this_month")).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    expect(await w.lines(LIN, "this_month")).toEqual([w.line(LIN, 0, 0, null, lins), w.line(SAM, 0, 0, null)]);
    expect(await w.lines(LIN, "this_week")).toEqual([w.line(LIN, 0, 0, null, lins), w.line(SAM, 0, 0, null)]);
    expect(await w.lines(LIN, "last_week")).toEqual([w.line(LIN, 15_000, 7, 1, lins), w.line(SAM, 11_900, 7, 2)]);

    // Sam ticks "Count today as I log it": his Monday counts as he logs it, and Lin's waits for his as before.
    await w.on(SAM, steps.sams, { today: true });
    const today = { withToday: true };
    expect(await w.lines(SAM, "this_month")).toEqual([w.line(LIN, 58_100, 29, 1), w.line(SAM, 55_000, 29, 2, { ...today, ...sams })]);
    expect(await w.lines(SAM, "this_week")).toEqual([w.line(SAM, 6000, 0, 1, { ...today, ...sams }), w.line(LIN, 0, 0, null)]);
    expect(await w.lines(LIN, "this_week")).toEqual([w.line(SAM, 6000, 0, 1, today), w.line(LIN, 0, 0, null, lins)]);
    // His today is in neither last week nor Lin's December: his line there is as it was.
    expect(await w.lines(SAM, "last_week")).toEqual([w.line(LIN, 15_000, 7, 1), w.line(SAM, 11_900, 7, 2, sams)]);
    expect(await w.lines(LIN, "this_month")).toEqual([w.line(LIN, 0, 0, null, lins), w.line(SAM, 0, 0, null)]);

    // Lin ticks hers: her own days up to her Tuesday, whatever day it is for Sam.
    await w.on(LIN, steps.lins, { today: true });
    expect(await w.lines(LIN, "this_week")).toEqual([w.line(LIN, 16_000, 1, 1, { ...today, ...lins }), w.line(SAM, 6000, 0, 2, today)]);
    expect(await w.lines(LIN, "this_month")).toEqual([w.line(LIN, 9000, 0, 1, { ...today, ...lins }), w.line(SAM, 0, 0, null)]);
    // In Sam's November all 30 of her days are over, and her today is no part of it.
    expect(await w.lines(SAM, "this_month")).toEqual([w.line(LIN, 65_100, 30, 1), w.line(SAM, 55_000, 29, 2, { ...today, ...sams })]);
  });

  it("counts six days for all three at a week's end, ties sharing a rank, until a ticked Sunday", async () => {
    await w.on(LIN, steps.lins);
    await w.on(SAM, steps.sams);
    await w.on(KIM, steps.kims);
    w.setNow(WEEKS_END);
    const sams = { metricId: steps.sams };

    // Sunday is not over for Sam and Kim: the week of 30 November counts six days, for Lin too, whose Monday it is.
    const week = [w.line(LIN, 55_500, 6, 1), w.line(KIM, 37_500, 6, 2), w.line(SAM, 37_500, 6, 2)];
    expect(await w.board(SAM, "this_week")).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
    expect(await w.lines(SAM, "this_week")).toEqual([week[0], week[1], { ...week[2], ...sams }]);
    expect(await w.lines(KIM, "this_week")).toEqual([week[0], { ...week[1], metricId: steps.kims }, week[2]]);
    // That week is Lin's last, and her new one has no day over: everyone on it is unranked, by name.
    expect(await w.board(LIN, "last_week")).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
    expect(await w.lines(LIN, "last_week")).toEqual([{ ...week[0], metricId: steps.lins }, week[1], week[2]]);
    expect(await w.board(LIN, "this_week")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(await w.lines(LIN, "this_week")).toEqual([w.line(KIM, 0, 0, null), w.line(LIN, 0, 0, null, { metricId: steps.lins }), w.line(SAM, 0, 0, null)]);
    // December has five days over for everyone, and the week before had no steps of Kim's: last, unranked.
    expect(await w.lines(SAM, "this_month")).toEqual([w.line(LIN, 48_500, 5, 1), w.line(SAM, 31_500, 5, 2, sams), w.line(KIM, 31_250, 5, 3)]);
    expect(await w.lines(SAM, "last_week")).toEqual([w.line(LIN, 15_000, 7, 1), w.line(SAM, 11_900, 7, 2, sams), w.line(KIM, 0, 7, null)]);

    // Sam's ticked Sunday makes his 44,100: second alone, and Kim third.
    await w.on(SAM, steps.sams, { today: true });
    expect(await w.lines(SAM, "this_week")).toEqual([
      w.line(LIN, 55_500, 6, 1),
      w.line(SAM, 44_100, 6, 2, { withToday: true, ...sams }),
      w.line(KIM, 37_500, 6, 3),
    ]);

    // Midnight in Los Angeles: Sunday is over for everyone, the week is everyone's last, whole, and Sam's new one has his Monday so far.
    w.setNow("2026-12-07T08:00:00.000Z");
    expect(await w.board(SAM, "last_week")).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
    expect(await w.lines(SAM, "last_week")).toEqual([w.line(LIN, 63_500, 7, 1), w.line(SAM, 44_100, 7, 2, sams), w.line(KIM, 37_600, 7, 3)]);
    expect(await w.lines(SAM, "this_week")).toEqual([
      w.line(SAM, 700, 0, 1, { withToday: true, ...sams }),
      w.line(KIM, 0, 0, null),
      w.line(LIN, 0, 0, null),
    ]);
  });

  it("counts the phone's value alone on a day it sent one, and every other source together", async () => {
    await w.on(LIN, steps.lins);
    await w.on(SAM, steps.sams);
    // No route writes as the phone until phase 2: as its ingest will, and as the chat does.
    const written = w.db.prepare(
      `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
       VALUES (@spaceId, @id, @metricId, @userId, @day, @value, @source, @id, '2026-12-03T12:00:00.000Z', '2026-12-03T12:00:00.000Z')`,
    );
    const write = (id: string, day: string, value: number, source: string) =>
      written.run({ spaceId: w.linsSpace, id, metricId: steps.lins, userId: w.lin.id, day, value, source });
    w.setNow(WEEKS_END);
    expect((await w.lines(SAM, "this_week"))[0]).toEqual(w.line(LIN, 55_500, 6, 1));

    // Thursday the 3rd held 10,000 by hand. The phone sends 4,000, then 500 more: that day counts 4,500.
    write("e-phone00001", "2026-12-03", 4000, "apple_health");
    write("e-phone00002", "2026-12-03", 500, "apple_health");
    expect((await w.lines(SAM, "this_week"))[0]).toEqual(w.line(LIN, 50_000, 6, 1));
    // What the chat logged on another day adds to what was logged by hand there.
    write("e-chat000001", "2026-12-02", 250, "chat");
    expect((await w.lines(SAM, "this_week"))[0]).toEqual(w.line(LIN, 50_250, 6, 1));
    // The phone's Sunday counts for nobody yet, as a day by hand does not.
    write("e-phone00003", "2026-12-06", 1, "apple_health");
    expect((await w.lines(SAM, "this_week"))[0]).toEqual(w.line(LIN, 50_250, 6, 1));
    // With her tick, her own days and today: Sunday is the phone's 1, not the 8,000 by hand, and Monday her 300.
    await w.on(LIN, steps.lins, { today: true });
    expect((await w.lines(SAM, "this_week"))[0]).toEqual(w.line(LIN, 50_251, 7, 1));
    expect((await w.lines(LIN, "this_week"))[0]).toEqual(w.line(LIN, 300, 0, 1, { withToday: true, metricId: steps.lins }));
  });

  it("gives the viewer their own line, unranked, only on a card someone else's place made, from the first open metric of their own space", async () => {
    await w.on(LIN, steps.lins);
    await w.on(SAM, steps.sams);
    // Kim put nothing on. She has her steps, a second steps metric after it, and a distance nobody put on.
    const walks = await w.metric(KIM, { kind: "steps", name: "Walks" });
    await w.logDays(KIM, walks, { "2026-12-01": 111, "2026-12-06": 5 });
    const distance = await w.metric(KIM, { kind: "distance" });
    await w.logDays(KIM, distance, { "2026-12-01": 4.2 });
    w.setNow(WEEKS_END);

    // Her own total as the leaderboard would count it, in its place, with no rank; Sam keeps second.
    const yours = { shown: "yours" as const, metricId: steps.kims };
    expect((await w.board(KIM, "this_week")).cards).toEqual([
      { kind: "steps", lines: [w.line(LIN, 55_500, 6, 1), w.line(KIM, 37_500, 6, null, yours), w.line(SAM, 37_500, 6, 2)] },
    ]);
    expect(await w.lines(KIM, "this_month")).toEqual([w.line(LIN, 48_500, 5, 1), w.line(SAM, 31_500, 5, 2), w.line(KIM, 31_250, 5, null, yours)]);
    // Nobody else is given it, and it is no place of hers.
    for (const who of [LIN, SAM]) expect((await w.lines(who, "this_week")).map((each) => each.name)).toEqual(["Lin", "Sam"]);
    expect(await w.board(KIM)).toMatchObject({ places: [], heldBack: [] });
    expect(w.db.prepare("SELECT count(*) FROM leaderboard_metrics WHERE created_by = ?").pluck().get(w.kim.id)).toBe(0);

    // Her first steps archived, the line is her next open one's; opened again, the first's again.
    const archive = (metricId: string, archived: boolean) => w.call(KIM, "PATCH", `/api/spaces/${w.kimsSpace}/metrics/${metricId}`, { archived });
    expect((await archive(steps.kims, true)).status).toBe(200);
    expect((await w.lines(KIM, "this_week"))[2]).toEqual(w.line(KIM, 111, 6, null, { shown: "yours", metricId: walks }));
    // With every one of them archived she has no line: an archived metric is on no leaderboard, as hers or as anyone's.
    expect((await archive(walks, true)).status).toBe(200);
    expect((await w.lines(KIM, "this_week")).map((each) => each.name)).toEqual(["Lin", "Sam"]);
    expect((await archive(walks, false)).status).toBe(200);
    expect((await archive(steps.kims, false)).status).toBe(200);
    expect((await w.lines(KIM, "this_week"))[1]).toEqual(w.line(KIM, 37_500, 6, null, yours));

    // "Show mine here": the one she chooses is ranked with the rest, and seen by them.
    await w.on(KIM, walks);
    expect(await w.lines(KIM, "this_week")).toEqual([w.line(LIN, 55_500, 6, 1), w.line(SAM, 37_500, 6, 2), w.line(KIM, 111, 6, 3, { metricId: walks })]);
    expect(await w.lines(SAM, "this_week")).toEqual([w.line(LIN, 55_500, 6, 1), w.line(SAM, 37_500, 6, 2, { metricId: steps.sams }), w.line(KIM, 111, 6, 3)]);

    // A card is a kind someone put on: her distance alone makes none, for her or anyone.
    for (const who of [KIM, LIN, SAM]) expect((await w.board(who, "this_week")).cards.map((card) => card.kind)).toEqual(["steps"]);
    // Once Lin puts a distance on, Kim's own stands beside it.
    const linsDistance = await w.metric(LIN, { kind: "distance" });
    await w.on(LIN, linsDistance);
    expect(await w.lines(KIM, "this_month", "distance")).toEqual([
      w.line(KIM, 4.2, 5, null, { shown: "yours", metricId: distance }),
      w.line(LIN, 0, 5, null),
    ]);
  });

  it("takes the viewer's own line from their own space alone, never from a group's metric", async () => {
    await w.on(LIN, steps.lins);
    // Only a trigger keeps steps out of a group (migration 13). Without it, steps of Kim's making in Family, which she
    // sees whole as every member does, are still no line of hers: with none in her own space, she has no line.
    w.db.exec("DROP TRIGGER metrics_in_a_group");
    w.db
      .prepare(
        `INSERT INTO metrics (space_id, id, created_by, kind, daily, better, color, created_at, updated_at)
         VALUES (?, 'k-groupsteps', ?, 'steps', 'sum', 'higher', 'green', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`,
      )
      .run(w.family, w.kim.id);
    w.db
      .prepare(
        `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, source, source_key, created_at, updated_at)
         VALUES (?, 'e-groupsteps', 'k-groupsteps', ?, '2026-12-01', 4242, 'hand', 'k-1', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      )
      .run(w.family, w.kim.id);
    expect((await w.call(KIM, "PATCH", `/api/spaces/${w.kimsSpace}/metrics/${steps.kims}`, { archived: true })).status).toBe(200);
    w.setNow(WEEKS_END);
    // Lin is alone on the card as Kim sees it, so all seven of Lin's days are over for everyone on it.
    expect(await w.lines(KIM, "this_week")).toEqual([w.line(LIN, 63_500, 7, 1)]);
    // Nor does it go on the leaderboard as hers: it is no metric of her own space.
    await expectRefusal(await w.putOn(KIM, "k-groupsteps"), 404, "not_found");
    // Her own, opened again, is her line: and with her on the card, as she sees it, her Sunday is not over for everyone on it.
    expect((await w.call(KIM, "PATCH", `/api/spaces/${w.kimsSpace}/metrics/${steps.kims}`, { archived: false })).status).toBe(200);
    expect((await w.lines(KIM, "this_week")).map((each) => [each.name, each.total, each.days, each.shown])).toEqual([
      ["Lin", 55_500, 6, "all"],
      ["Kim", 37_500, 6, "yours"],
    ]);
  });

  it("keeps a hidden person's line for them alone, unranked, and off everyone else's leaderboard", async () => {
    await w.on(LIN, steps.lins);
    await w.on(SAM, steps.sams);
    await w.on(KIM, steps.kims);
    const distance = await w.metric(LIN, { kind: "distance" });
    await w.logDays(LIN, distance, { "2026-12-02": 5.5 });
    await w.on(LIN, distance);
    w.setNow(WEEKS_END);
    expect((await w.call(LIN, "PATCH", "/api/me", { leaderboardsHidden: true })).status).toBe(200);

    // The others see what they would had she put nothing on: no line of hers, no card of hers alone, the ranks closed up.
    for (const who of [SAM, KIM]) {
      const board = await w.board(who, "this_week");
      expect(board.cards.map((card) => card.kind)).toEqual(["steps"]);
      expect(board.cards[0]?.lines.map((each) => [each.name, each.total, each.rank])).toEqual([
        ["Kim", 37_500, 1],
        ["Sam", 37_500, 1],
      ]);
    }
    // She sees her own lines in their places, marked, with no rank, among the others as they rank without her.
    const hidden = { shown: "hidden" as const };
    expect((await w.board(LIN, "last_week")).cards).toEqual([
      { kind: "steps", lines: [w.line(LIN, 55_500, 6, null, { ...hidden, metricId: steps.lins }), w.line(KIM, 37_500, 6, 1), w.line(SAM, 37_500, 6, 1)] },
      // Alone on her distance's card, all seven of her own days are over for everyone on it.
      { kind: "distance", lines: [w.line(LIN, 5.5, 7, null, { ...hidden, metricId: distance })] },
    ]);
    // Her choices are kept: both places, as she left them.
    expect((await w.board(LIN)).places.map((place) => place.kind)).toEqual(["steps", "distance"]);

    // "Show me again": everything is back as it was.
    expect((await w.call(LIN, "PATCH", "/api/me", { leaderboardsHidden: false })).status).toBe(200);
    expect((await w.board(SAM, "this_week")).cards).toEqual([
      { kind: "steps", lines: [w.line(LIN, 55_500, 6, 1), w.line(KIM, 37_500, 6, 2), w.line(SAM, 37_500, 6, 2, { metricId: steps.sams })] },
      // Sam is not on her distance's card: nobody's day but hers holds hers back there, and all seven are over.
      { kind: "distance", lines: [w.line(LIN, 5.5, 7, 1)] },
    ]);
    expect((await w.board(LIN, "last_week")).cards[1]?.lines).toEqual([w.line(LIN, 5.5, 7, 1, { metricId: distance })]);
  });

  it("leaves a kind taken out of LEADERBOARD_KINDS off every card, place and list, and orders the cards as the kinds are", async () => {
    const distance = await w.metric(LIN, { kind: "distance" });
    const focus = await w.metric(SAM, { kind: "focus" });
    await w.on(LIN, distance);
    await w.on(LIN, steps.lins);
    await w.on(SAM, focus);
    await w.on(SAM, steps.sams);
    w.setNow(WEEKS_END);
    const lin = { id: w.lin.id, timeZone: "Asia/Shanghai" };
    const read = (kinds?: readonly string[]) =>
      readLeaderboard(w.db, { viewer: lin, spaceId: w.family, ownSpace: w.linsSpace, period: "last_week" }, new Date(WEEKS_END), kinds);
    const mine = { viewer: w.lin.id, spaceId: w.linsSpace };

    // As the kinds are ordered, whatever was put on first.
    expect(read().cards.map((card) => card.kind)).toEqual(["steps", "distance", "focus"]);
    expect(read().places.map((place) => place.kind)).toEqual(["steps", "distance"]);
    expect(read()).toEqual(await w.board(LIN, "last_week"));
    expect(read(["focus", "distance", "steps"]).cards.map((card) => card.kind)).toEqual(["focus", "distance", "steps"]);
    expect(read(["focus", "distance", "steps"]).places.map((place) => place.kind)).toEqual(["distance", "steps"]);

    // Steps taken out: no card of it, no place, no line of the viewer's own, though the rows are still there.
    const without = read(LEADERBOARD_KINDS.filter((kind) => kind !== "steps"));
    expect(without.cards.map((card) => [card.kind, card.lines.map((each) => each.name)])).toEqual([
      ["distance", ["Lin"]],
      ["focus", ["Sam"]],
    ]);
    expect(without.places.map((place) => place.kind)).toEqual(["distance"]);
    expect(myLeaderboards(w.db, mine, ["distance"]).groups.map((group) => group.places.map((place) => place.kind))).toEqual([["distance"]]);
    expect(myLeaderboards(w.db, mine, ["focus"]).groups).toEqual([]);
    expect(myPlacesIn(w.db, { ...mine, groupId: w.family }, [])).toEqual({ places: [], heldBack: [] });
    expect(read([]).cards).toEqual([]);
    expect(w.db.prepare("SELECT count(*) FROM leaderboard_metrics").pluck().get()).toBe(4);
  });

  it("holds LEADERBOARD_KINDS equal to the kinds migration 20's trigger names", () => {
    const sql = MIGRATIONS.find((migration) => migration.id === 20)!.sql;
    const list = /CREATE TRIGGER leaderboard_metrics_allowed BEFORE INSERT ON leaderboard_metrics\s+WHEN NEW\.kind NOT IN \(([^)]*)\)/.exec(sql);
    expect(list).not.toBeNull();
    expect(list![1]!.split(",").map((kind) => kind.trim())).toEqual(LEADERBOARD_KINDS.map((kind) => `'${kind}'`));
    // And the database refuses the rest: every kind there is, tried in numbers-schema.test.ts.
  });
});

describe("a leaderboard's totals, like with like", () => {
  it("never puts whoever walks less first for living further east, at any hour of a week", async () => {
    const w = await leaderboardWorld();
    const lins = await w.metric(LIN, { kind: "steps" });
    const sams = await w.metric(SAM, { kind: "steps" });
    // Each whole day's steps are there from its start: Sam's 10,000 a day and Lin's 9,000.
    await w.logDays(LIN, lins, run("2026-11-01", 45, 9000));
    await w.logDays(SAM, sams, run("2026-11-01", 45, 10_000));
    await w.on(LIN, lins);
    await w.on(SAM, sams);
    const viewers = [
      { viewer: { id: w.lin.id, timeZone: "Asia/Shanghai" }, ownSpace: w.linsSpace },
      { viewer: { id: w.sam.id, timeZone: "America/Los_Angeles" }, ownSpace: w.samsSpace },
    ];

    // From the hour the week of 30 November starts in Shanghai to the hour after it ends in Los Angeles.
    const first = Date.parse("2026-11-29T16:00:00.000Z");
    const last = Date.parse("2026-12-07T09:00:00.000Z");
    const daysOfTheWeek = new Set<number>();
    for (let hour = first; hour <= last; hour += 3_600_000) {
      const now = new Date(hour);
      for (const looking of viewers) {
        for (const period of ["this_week", "last_week", "this_month"] as const) {
          const board = readLeaderboard(w.db, { ...looking, spaceId: w.family, period }, now);
          const at = `${now.toISOString()} ${looking.viewer.timeZone} ${period}`;
          const [top, next] = board.cards[0]!.lines;
          const sam = board.cards[0]!.lines.find((each) => each.userId === w.sam.id)!;
          const lin = board.cards[0]!.lines.find((each) => each.userId === w.lin.id)!;
          // The same days of each, so the same number of them: 10,000 against 9,000 for every one.
          expect(sam.days, at).toBe(lin.days);
          expect([sam.total, lin.total], at).toEqual([10_000 * sam.days, 9000 * lin.days]);
          expect([sam.rank, lin.rank], at).toEqual(sam.days === 0 ? [null, null] : [1, 2]);
          if (sam.days > 0) expect([top?.name, next?.name], at).toEqual(["Sam", "Lin"]);
          if (board.from === "2026-11-30") daysOfTheWeek.add(sam.days);
        }
      }
    }
    // The hours tried saw the week with none of its days over, with each number of them, and whole.
    expect([...daysOfTheWeek].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

    // Tuesday at 23:00 in Los Angeles is Wednesday afternoon in Shanghai: Monday alone is over for both. An hour later, Tuesday too.
    const week = (iso: string) => readLeaderboard(w.db, { ...viewers[0]!, spaceId: w.family, period: "this_week" }, new Date(iso)).cards[0]!.lines.map((each) => each.days);
    expect(week("2026-12-02T07:00:00.000Z")).toEqual([1, 1]);
    expect(week("2026-12-02T08:00:00.000Z")).toEqual([2, 2]);
    // 186 hours, each read by two viewers over three periods: more than vitest's five seconds while every test file runs at once.
  }, 30_000);

  it("ranks ties together, 0.1 + 0.2 km against 0.3 km among them, and leaves someone with nothing counted last, unranked", async () => {
    const w = await leaderboardWorld();
    // Noa joins Family before anything is on its leaderboard.
    expect((await w.call(SAM, "POST", `/api/spaces/${w.family}/members`, { email: NOA })).status).toBe(200);
    const distances: Record<string, string> = {};
    for (const who of [LIN, SAM, KIM, NOA]) distances[who] = await w.metric(who, { kind: "distance" });
    await w.logDays(LIN, distances[LIN]!, { "2026-12-01": 0.1, "2026-12-02": 0.2 });
    await w.logDays(SAM, distances[SAM]!, { "2026-12-01": 0.3 });
    await w.logDays(KIM, distances[KIM]!, { "2026-12-03": 0.25 });
    // Noa logged a walk of no length: on the card, with nothing counted.
    await w.logDays(NOA, distances[NOA]!, { "2026-12-02": 0 });
    for (const who of [LIN, SAM, KIM, NOA]) await w.on(who, distances[who]!);
    w.setNow(WEEKS_END);

    // 0.1 + 0.2 is 0.30000000000000004 as a computer adds it: rounded to a thousandth it ties with 0.3. Ranks 1, 1, 3.
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(await w.lines(KIM, "this_week", "distance")).toEqual([
      w.line(LIN, 0.3, 6, 1),
      w.line(SAM, 0.3, 6, 1),
      w.line(KIM, 0.25, 6, 3, { metricId: distances[KIM]! }),
      w.line(NOA, 0, 6, null),
    ]);
    // A thousandth apart is apart; less than that is a tie.
    await w.logDays(LIN, distances[LIN]!, { "2026-12-04": 0.001 });
    expect((await w.lines(KIM, "this_week", "distance")).map((each) => [each.name, each.total, each.rank])).toEqual([
      ["Lin", 0.301, 1],
      ["Sam", 0.3, 2],
      ["Kim", 0.25, 3],
      ["Noa", 0, null],
    ]);
    await w.logDays(SAM, distances[SAM]!, { "2026-12-04": 0.0011 });
    expect((await w.lines(KIM, "this_week", "distance")).map((each) => [each.name, each.total, each.rank]).slice(0, 2)).toEqual([
      ["Lin", 0.301, 1],
      ["Sam", 0.301, 1],
    ]);
  });
});

describe("a leaderboard's periods", () => {
  it("are this week, the last and this month, weeks from Monday, by the day given", () => {
    // Tuesday 1 December 2026.
    expect(periodDays("this_week", "2026-12-01")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(periodDays("last_week", "2026-12-01")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(periodDays("this_month", "2026-12-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    // A Monday and a Sunday are the first and the last day of their week.
    expect(periodDays("this_week", "2026-11-30")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(periodDays("this_week", "2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(periodDays("last_week", "2026-12-07")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    // A week across a year's end, and February in a leap year and out of one.
    expect(periodDays("this_week", "2027-01-01")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(periodDays("last_week", "2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
    expect(periodDays("this_month", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodDays("this_month", "2027-02-28")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("are read by the viewer's own today, this week when none is asked for, and no other is taken", async () => {
    const w = await leaderboardWorld(MONTHS_END);
    const days = async (who: string, period?: LeaderboardPeriod) => {
      const { period: read, from, to } = await w.board(who, period);
      return [read, from, to];
    };
    // It is Monday 30 November for Sam and Tuesday 1 December for Lin and Kim.
    expect(await days(SAM)).toEqual(["this_week", "2026-11-30", "2026-12-06"]);
    expect(await days(SAM, "this_month")).toEqual(["this_month", "2026-11-01", "2026-11-30"]);
    expect(await days(LIN, "this_month")).toEqual(["this_month", "2026-12-01", "2026-12-31"]);
    expect(await days(KIM, "last_week")).toEqual(["last_week", "2026-11-23", "2026-11-29"]);

    // Sunday noon for Sam, Monday already for Lin: their weeks are a week apart.
    w.setNow(WEEKS_END);
    expect(await days(SAM, "this_week")).toEqual(["this_week", "2026-11-30", "2026-12-06"]);
    expect(await days(LIN, "this_week")).toEqual(["this_week", "2026-12-07", "2026-12-13"]);
    expect(await days(LIN, "last_week")).toEqual(["last_week", "2026-11-30", "2026-12-06"]);
    // Someone who never set a zone has UTC's days, as everywhere.
    w.db.prepare("UPDATE users SET time_zone = NULL WHERE id = ?").run(w.lin.id);
    expect(await days(LIN, "this_week")).toEqual(["this_week", "2026-11-30", "2026-12-06"]);

    for (const query of ["?period=this_year", "?period=", "?period=last_month", "?period=THIS_WEEK"]) {
      await expectRefusal(await w.call(SAM, "GET", `/api/spaces/${w.family}/leaderboard${query}`), 400, "invalid_request", "period");
    }
    // Nothing older is asked for by any other name.
    for (const query of ["?period=this_week&from=2026-01-01", "?days=7", "?from=2026-01-01&to=2026-12-31"]) {
      await invalid(await w.call(SAM, "GET", `/api/spaces/${w.family}/leaderboard${query}`));
    }
  });
});

describe("the leaderboard's routes", () => {
  let w: World;
  let steps: string;
  const place = (who: string, metricId: string, group: string) => `/api/spaces/${group}/leaderboard/${metricId}`;
  const stored = (db: NumbersWorld["db"]) =>
    db.prepare("SELECT space_id, created_by, kind, source_space_id, metric_id, today, confirmed_at, created_at FROM leaderboard_metrics ORDER BY space_id, created_by, kind").all();
  const mine = async (who: string) => {
    const response = await w.call(who, "GET", "/api/me/leaderboards");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return myLeaderboardsSchema.parse(await response.json());
  };

  beforeEach(async () => {
    w = await leaderboardWorld("2026-12-01T04:00:00.000Z");
    steps = await w.metric(LIN, { kind: "steps" });
  });

  it("starts empty, for a member alone: no card, no place, and the group's other members in the order they joined", async () => {
    expect(await w.board(LIN)).toEqual({
      period: "this_week",
      from: "2026-11-30",
      to: "2026-12-06",
      cards: [],
      places: [],
      heldBack: [],
      members: [w.person(SAM), w.person(KIM)],
    });
    expect((await w.board(SAM)).members).toEqual([w.person(LIN), w.person(KIM)]);
    expect((await w.board(KIM)).members).toEqual([w.person(SAM), w.person(LIN)]);
    expect(await mine(LIN)).toEqual({ groups: [] });
    expect(await mine(NOA)).toEqual({ groups: [] });
    // Having a metric that could go on puts nothing on, and makes no card for anyone, its person included.
    expect(stored(w.db)).toEqual([]);
  });

  it("puts a metric on, shown to the members named, with the tick as sent, and takes it off", async () => {
    const response = await w.putOn(LIN, steps, { today: true });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(stored(w.db)).toEqual([
      {
        space_id: w.family,
        created_by: w.lin.id,
        kind: "steps",
        source_space_id: w.linsSpace,
        metric_id: steps,
        today: 1,
        confirmed_at: "2026-12-01T04:00:00.000Z",
        created_at: "2026-12-01T04:00:00.000Z",
      },
    ]);
    // Its person is told which of theirs it is, by its own name where it has one, and that nobody is held back.
    const places = [{ kind: "steps", metricId: steps, name: null, today: true, heldBack: [] }];
    expect(await w.board(LIN)).toMatchObject({ places, heldBack: [] });
    expect(await mine(LIN)).toEqual({ groups: [{ spaceId: w.family, name: "Family", places, heldBack: [] }] });
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${steps}`, { name: "Walks" })).status).toBe(200);
    expect((await mine(LIN)).groups[0]?.places[0]?.name).toBe("Walks");
    // Nobody else's answer says which metric, what it is called, or that it is one of the person's places: her line alone,
    // with her Monday, which is over for her, and her today.
    for (const who of [SAM, KIM]) {
      expect(await w.board(who)).toMatchObject({ cards: [{ kind: "steps", lines: [w.line(LIN, 0, 1, null, { withToday: true })] }], places: [], heldBack: [] });
      expect(await mine(who)).toEqual({ groups: [] });
    }

    const off = await w.call(LIN, "DELETE", place(LIN, steps, w.family));
    expect(off.status).toBe(204);
    expect(stored(w.db)).toEqual([]);
    for (const who of [LIN, SAM, KIM]) expect((await w.board(who)).cards).toEqual([]);
    // What is not on it is not there to take off: again, or anyone else's.
    await expectRefusal(await w.call(LIN, "DELETE", place(LIN, steps, w.family)), 404, "not_found");
  });

  it("changes the tick alone on a place already there, whoever is named, and keeps when it was confirmed", async () => {
    await w.on(LIN, steps);
    const before = stored(w.db);
    w.setNow("2026-12-01T09:00:00.000Z");
    await w.on(LIN, steps, { today: true });
    expect(stored(w.db)).toEqual([{ ...(before[0] as object), today: 1 }]);
    // The names are for putting on: a place already there is shown to whom it was, so they are not read.
    await w.on(LIN, steps, { today: false, members: [] });
    await w.on(LIN, steps, { today: false, members: [w.noa.id] });
    expect(stored(w.db)).toEqual(before);
    // The same again changes nothing, and answers the same.
    await w.on(LIN, steps);
    expect(stored(w.db)).toEqual(before);
  });

  it("refuses a kind that goes on no leaderboard, an archived metric, and a second metric of one kind", async () => {
    // Every kind there is but those that go on one: what is averaged, weighed, felt or owned, and a kind of one's own, though it adds up.
    const others: Record<string, unknown>[] = METRIC_KINDS.filter((kind) => !(LEADERBOARD_KINDS as readonly string[]).includes(kind)).map((kind) =>
      kind === "balance" ? { kind, name: "Savings", currency: "USD" } : kind === "own" ? { kind, name: "Pages", unit: "pages", daily: "sum" } : { kind },
    );
    expect(others).toHaveLength(10);
    for (const body of others) {
      await expectRefusal(await w.putOn(LIN, await w.metric(LIN, body)), 400, "invalid_request", "kind");
    }

    const archived = await w.metric(LIN, { kind: "distance" });
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${archived}`, { archived: true })).status).toBe(200);
    await expectRefusal(await w.putOn(LIN, archived), 400, "invalid_request", "archived");

    await w.on(LIN, steps);
    const second = await w.metric(LIN, { kind: "steps", name: "Walks" });
    await expectRefusal(await w.putOn(LIN, second), 409, "conflict", "kind");
    // On another group's leaderboard it may go, and on this one once the first is off.
    expect(stored(w.db)).toHaveLength(1);
    expect((await w.call(LIN, "DELETE", place(LIN, steps, w.family))).status).toBe(204);
    await w.on(LIN, second);
    expect((await w.board(LIN)).places).toEqual([{ kind: "steps", metricId: second, name: "Walks", today: false, heldBack: [] }]);
    // Opened again, the archived one goes on.
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${archived}`, { archived: false })).status).toBe(200);
    await w.on(LIN, archived);
    expect((await w.board(LIN)).places.map((each) => each.kind)).toEqual(["steps", "distance"]);
    expect(w.errors).toEqual([]);
  });

  it("refuses a body that is not the tick and the members named", async () => {
    const members = [w.sam.id, w.kim.id];
    for (const body of [
      {},
      { today: true },
      { members },
      { today: "yes", members },
      { today: 1, members },
      { today: true, members: "everyone" },
      { today: true, members: [w.sam.id, w.sam.id] },
      { today: true, members: [""] },
      { today: true, members: [1] },
      { today: true, members, kind: "steps" },
      { today: true, members, confirmedAt: "2020-01-01T00:00:00.000Z" },
      [],
      "{ today",
    ]) {
      await invalid(await w.call(LIN, "PUT", place(LIN, steps, w.family), body));
    }
    for (const body of [{}, { members: "everyone" }, { members: [w.kim.id, w.kim.id] }, { members, today: true }, []]) {
      await invalid(await w.call(LIN, "POST", `/api/spaces/${w.family}/leaderboard/confirm`, body));
    }
    expect(stored(w.db)).toEqual([]);
  });

  it("is a group's, for its members, and a place its person's alone: anything else is not there", async () => {
    const samsSteps = await w.metric(SAM, { kind: "steps" });
    await w.on(SAM, samsSteps);
    const confirm = (group: string) => `/api/spaces/${group}/leaderboard/confirm`;
    const notThere = async (response: Response) => expectRefusal(response, 404, "not_found");

    // A personal space has no leaderboard, one's own included; nor has a space that is not there.
    for (const group of [w.linsSpace, w.samsSpace, "nowhere"]) {
      await notThere(await w.call(LIN, "GET", `/api/spaces/${group}/leaderboard`));
      await notThere(await w.putOn(LIN, steps, { members: [] }, group));
      await notThere(await w.call(LIN, "DELETE", place(LIN, steps, group)));
      await notThere(await w.call(LIN, "POST", confirm(group), { members: [] }));
    }
    // Someone who is not in the group: Noa, with a metric of her own that could go on one.
    const noas = await w.metric(NOA, { kind: "steps" });
    await notThere(await w.call(NOA, "GET", `/api/spaces/${w.family}/leaderboard`));
    await notThere(await w.putOn(NOA, noas, { members: [w.sam.id, w.lin.id, w.kim.id] }));
    await notThere(await w.call(NOA, "DELETE", place(NOA, samsSteps, w.family)));
    await notThere(await w.call(NOA, "POST", confirm(w.family), { members: [] }));

    // A member puts on a metric of their own space alone: not another member's, not a group's, not one that is not there.
    const account = await w.define(SAM, w.family, { kind: "balance", name: "Joint", currency: "USD" });
    for (const metricId of [samsSteps, noas, account, "k-0000000000", "nothing"]) {
      await notThere(await w.putOn(LIN, metricId));
    }
    // And takes off their own alone: Sam's place is not Lin's to take off, nor an owner's to take off for a member.
    await w.on(LIN, steps);
    await notThere(await w.call(LIN, "DELETE", place(LIN, samsSteps, w.family)));
    await notThere(await w.call(SAM, "DELETE", place(SAM, steps, w.family)));
    await notThere(await w.call(SAM, "PUT", place(SAM, steps, w.family), { today: true, members: [w.lin.id, w.kim.id] }));
    expect((stored(w.db) as { created_by: string; today: number }[]).map((row) => [row.created_by, row.today])).toEqual([
      [w.lin.id, 0],
      [w.sam.id, 0],
    ].sort());

    // Signed out, nothing answers.
    for (const [method, path] of [
      ["GET", `/api/spaces/${w.family}/leaderboard`],
      ["GET", "/api/me/leaderboards"],
      ["PUT", place(LIN, steps, w.family)],
      ["DELETE", place(LIN, steps, w.family)],
      ["POST", confirm(w.family)],
    ] as const) {
      const response = await w.app.request(`http://hearth.example.com${path}`, { method });
      expect(response.status, path).toBe(401);
    }
    expect(w.errors).toEqual([]);
  });

  it("lists a person's places by group, the oldest group first, each with its tick and who is held back", async () => {
    // Flat, Lin's, with Kim in it; made after Family.
    w.db.prepare("INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES ('flat', 'group', 'Flat', ?, '2026-02-01T00:00:00.000Z')").run(w.lin.id);
    const join = w.db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES ('flat', ?, ?, ?)");
    join.run(w.lin.id, "owner", "2026-02-01T00:00:00.000Z");
    join.run(w.kim.id, "member", "2026-02-02T00:00:00.000Z");
    const distance = await w.metric(LIN, { kind: "distance", name: "Rides" });

    // Her steps to Family and to Flat, her distance to Flat alone, with its tick.
    await w.on(LIN, distance, { today: true }, "flat");
    await w.on(LIN, steps, {}, "flat");
    await w.on(LIN, steps);
    expect(await mine(LIN)).toEqual({
      groups: [
        { spaceId: w.family, name: "Family", places: [{ kind: "steps", metricId: steps, name: null, today: false, heldBack: [] }], heldBack: [] },
        {
          spaceId: "flat",
          name: "Flat",
          places: [
            { kind: "steps", metricId: steps, name: null, today: false, heldBack: [] },
            { kind: "distance", metricId: distance, name: "Rides", today: true, heldBack: [] },
          ],
          heldBack: [],
        },
      ],
    });
    // Each leaderboard has its own: Family's shows her steps, and nothing of her distance; Flat's both, to Kim alone.
    expect((await w.board(SAM)).cards.map((card) => card.kind)).toEqual(["steps"]);
    expect((await w.board(KIM, undefined, "flat")).cards.map((card) => card.kind)).toEqual(["steps", "distance"]);
    expect((await w.board(LIN, undefined, "flat")).members).toEqual([w.person(KIM)]);
    await expectRefusal(await w.call(SAM, "GET", "/api/spaces/flat/leaderboard"), 404, "not_found");

    // Noa joins Flat: held back from both of Lin's places there, and listed so on Me, once for the group.
    join.run(w.noa.id, "member", "2026-12-01T05:00:00.000Z");
    const held = [w.person(NOA)];
    const flat = (await mine(LIN)).groups[1];
    expect(flat).toMatchObject({ spaceId: "flat", heldBack: held, places: [{ kind: "steps", heldBack: held }, { kind: "distance", heldBack: held }] });
    expect((await mine(LIN)).groups[0]).toMatchObject({ spaceId: w.family, heldBack: [] });
    // Taking a place off takes it from the list, and a group with none left is not listed.
    expect((await w.call(LIN, "DELETE", place(LIN, steps, w.family))).status).toBe(204);
    expect((await mine(LIN)).groups.map((group) => group.spaceId)).toEqual(["flat"]);
    // Nobody else's list holds any of it.
    for (const who of [SAM, KIM, NOA]) expect(await mine(who)).toEqual({ groups: [] });
  });
});
