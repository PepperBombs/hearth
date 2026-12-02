/**
 * GitHub Trending's routes and runs (docs/quantified.md, "GitHub Trending,
 * as Hearth's own"), over a stand-in transport that answers GitHub's search
 * by the text of its query, and a clock that moves only when told: a look
 * and Refresh now, a run kept whole or not at all, the hour and the 10
 * minutes, one run per space across two processes, a run cut off by a
 * restart, hiding and Undo, turning it off and on again with its Hide list
 * kept, and 404 for a group. Nothing reaches GitHub. Sample data only.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubSchema, type Github } from "@hearth/shared";
import { describe, expect, it } from "vitest";
import { migrate, openDatabase, type Db } from "../db/database";
import { createPace, FetchError, type Outbound, type Transport, type TransportRequest } from "../outbound";
import { fakeClock } from "../test-clock";
import { family, KIM, LIN, NOA, SAM } from "../test-world";
import { as, testApp } from "../testing";
import { expectRefusal } from "../numbers/test-numbers";
import { createGithubRuns } from "./runs";

const BASE = "http://hearth.example.com";
const START = "2026-12-01T04:00:00.000Z";
const MINUTE = 60_000;

/** A repository as GitHub's search lists one. */
const found = (id: number, fullName: string, extra: Record<string, unknown> = {}) => ({
  id,
  full_name: fullName,
  description: "A sample repository",
  language: "Rust",
  stargazers_count: 1000 - id,
  forks_count: 40,
  created_at: "2026-11-30T08:00:00Z",
  ...extra,
});

/** What GitHub's search answers by default: for each query, a repository of its own and one every list holds. */
function byQuery(request: TransportRequest): Response {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  const range = q.includes("forks:>=3") ? "day" : q.includes("forks:>=10") ? "week" : "month";
  const language = /language:(\w+)/.exec(q)?.[1] ?? "all";
  const items = [found(1, "sample-org/everywhere"), found(10 + "dwm".indexOf(range[0] ?? "d") * 100 + language.length, `sample-org/${range}-${language}`)];
  return Response.json({ total_count: items.length, incomplete_results: false, items });
}

/**
 * The family of src/test-world.ts, the application over it, and GitHub
 * Trending's runs over a stand-in transport: `answer` answers each search
 * (by query, unless a test says otherwise), `requests` holds every one
 * made, and the clock moves when told.
 */
function githubWorld(options: { db?: Db; pace?: boolean; family?: ReturnType<typeof family> } = {}) {
  // A second process over the same database finds the family there already.
  const world = options.family ? { ...options.family, db: options.db ?? options.family.db } : family(options.db);
  let instant = new Date(START);
  const now = () => new Date(instant);
  const fake = fakeClock();
  const requests: TransportRequest[] = [];
  const state: { answer: (request: TransportRequest) => Response | Promise<Response> } = { answer: byQuery };
  const transport: Transport = async (request) => {
    requests.push(request);
    return state.answer(request);
  };
  const outbound: Outbound = { transport, pace: options.pace ? createPace(fake.clock) : null, clock: fake.clock };
  const errors: unknown[] = [];
  const runs = createGithubRuns({ db: world.db, outbound, clock: fake.clock, now, logError: (error) => errors.push(error) });
  const { app, errors: appErrors } = testApp({ db: world.db, now, github: runs });

  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(`${BASE}${path}`, {
      method,
      headers: as(who, body === undefined ? {} : { "content-type": "application/json" }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const read = async (who: string, spaceId: string): Promise<Github> => {
    const response = await call(who, "GET", `/api/spaces/${spaceId}/github`);
    expect(response.status, await response.clone().text()).toBe(200);
    return githubSchema.parse(await response.json());
  };
  const turnOn = async (who: string, spaceId: string, languages: string[] = []) => {
    const response = await call(who, "PUT", `/api/spaces/${spaceId}/github`, { on: true, languages });
    expect(response.status, await response.clone().text()).toBe(200);
    return githubSchema.parse(await response.json());
  };
  /** Asks for a run, as a look or as Refresh now, and gives the status and body. */
  const ask = async (who: string, spaceId: string, body: object = {}) => {
    const response = await call(who, "POST", `/api/spaces/${spaceId}/github/run`, body);
    return { status: response.status, body: (await response.json()) as unknown };
  };
  const row = (spaceId: string) => world.db.prepare("SELECT * FROM github_spaces WHERE space_id = ?").get(spaceId) as Record<string, unknown>;

  return {
    ...world,
    app,
    runs,
    fake,
    requests,
    errors,
    appErrors,
    state,
    call,
    read,
    turnOn,
    ask,
    row,
    /** Moves the time of day the server reads by `ms`. */
    later: (ms: number) => {
      instant = new Date(instant.getTime() + ms);
    },
    now,
  };
}

/** The query of each request made, without the time it reaches back to. */
const queries = (requests: readonly TransportRequest[]) =>
  requests.map((request) => (new URL(request.url).searchParams.get("q") ?? "").replace(/^created:>=\S+ /, ""));

describe("GitHub Trending, in a person's own space alone", () => {
  it("is off until the person turns it on, with the languages they follow in Trending's order", async () => {
    const world = githubWorld();
    expect(await world.read(LIN, world.linsSpace)).toEqual({
      on: false,
      off: false,
      languages: [],
      range: "week",
      hideDescriptions: false,
      lists: [],
      hidden: [],
      run: { running: false, done: 0, total: 0, startedAt: null, updatedAt: null, failedAt: null, due: false },
    });
    // Nothing to run before it is on.
    await expectRefusal(await world.call(LIN, "POST", `/api/spaces/${world.linsSpace}/github/run`, {}), 409, "conflict", "on");
    const on = await world.turnOn(LIN, world.linsSpace, ["rust", "typescript"]);
    expect(on).toMatchObject({ on: true, off: false, languages: ["typescript", "rust"] });
    // Never run: the first look asks for one.
    expect(on.run.due).toBe(true);
    await expectRefusal(await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github`, { on: true, languages: ["cobol"] }), 400, "invalid_request", "languages.0");
    await expectRefusal(await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github`, { on: true, languages: ["rust", "rust"] }), 400, "invalid_request", "languages");
    expect(world.requests).toEqual([]);
  });

  it("is 404 for a group, a space the person is not in, and one that is not there, on every route", async () => {
    const world = githubWorld();
    await world.turnOn(LIN, world.linsSpace);
    for (const [who, spaceId] of [
      [SAM, world.family],
      [LIN, world.family],
      [KIM, world.linsSpace],
      [NOA, world.family],
      [SAM, "nowhere"],
    ] as const) {
      for (const [method, path, body] of [
        ["GET", "github", undefined],
        ["PUT", "github", { on: true, languages: [] }],
        ["POST", "github/run", {}],
        ["PUT", "github/hidden/9001", { fullName: "sample-org/quill" }],
        ["DELETE", "github/hidden/9001", undefined],
        ["PATCH", "github/me", { range: "day" }],
      ] as const) {
        await expectRefusal(await world.call(who, method, `/api/spaces/${spaceId}/${path}`, body), 404, "not_found");
      }
    }
    // And the database keeps a group's out whatever asks.
    expect(() =>
      world.db.prepare("INSERT INTO github_spaces (space_id, created_by, created_at) VALUES ('family', ?, ?)").run(world.sam.id, START),
    ).toThrow(/personal spaces alone/);
    expect(world.requests).toEqual([]);
    expect(world.appErrors).toEqual([]);
  });
});

describe("a run", () => {
  it("searches 3 × (1 + languages) times, through the way out with GitHub's headers and nothing of anyone's, and keeps the lists", async () => {
    const world = githubWorld();
    await world.turnOn(LIN, world.linsSpace, ["rust", "typescript"]);
    expect(await world.ask(LIN, world.linsSpace)).toEqual({ status: 202, body: { started: true } });
    // It goes on without the page that asked for it.
    await world.runs.settled();

    expect(queries(world.requests)).toEqual([
      "fork:false archived:false forks:>=3",
      "fork:false archived:false forks:>=3 language:typescript",
      "fork:false archived:false forks:>=3 language:rust",
      "fork:false archived:false forks:>=10",
      "fork:false archived:false forks:>=10 language:typescript",
      "fork:false archived:false forks:>=10 language:rust",
      "fork:false archived:false forks:>=25",
      "fork:false archived:false forks:>=25 language:typescript",
      "fork:false archived:false forks:>=25 language:rust",
    ]);
    expect(new URL(world.requests[4]?.url ?? "").searchParams.get("q")).toBe(
      "created:>=2026-11-24T04:00:00+00:00 fork:false archived:false forks:>=10 language:typescript",
    );
    for (const request of world.requests) {
      expect(request.headers).toEqual({ accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "Hearth" });
      // Nothing says who looked.
      expect(request.url).not.toMatch(/lin|example\.com/i);
    }

    const lins = await world.read(LIN, world.linsSpace);
    expect(lins.run).toEqual({ running: false, done: 9, total: 9, startedAt: START, updatedAt: START, failedAt: null, due: false });
    expect(lins.lists.map((list) => `${list.range}:${list.language}`)).toEqual([
      "day:",
      "day:typescript",
      "day:rust",
      "week:",
      "week:typescript",
      "week:rust",
      "month:",
      "month:typescript",
      "month:rust",
    ]);
    expect(lins.lists.find((list) => list.range === "week" && list.language === "rust")?.repos.map((repo) => repo.fullName)).toEqual([
      "sample-org/everywhere",
      "sample-org/week-rust",
    ]);
    expect(lins.lists[0]?.repos[0]).toEqual({
      githubId: 1,
      fullName: "sample-org/everywhere",
      description: "A sample repository",
      language: "Rust",
      stars: 999,
      forks: 40,
      createdAt: "2026-11-30T08:00:00.000Z",
    });
    // The lists name whose look started the run, and the run's state, for no one else to read.
    expect(world.db.prepare("SELECT DISTINCT created_by AS by FROM github_repos").all()).toEqual([{ by: world.lin.id }]);
    expect(world.row(world.linsSpace)).toMatchObject({ started_by: world.lin.id, ok: 1, error: null, good_at: START });
    expect(world.errors).toEqual([]);
  });

  it("leaves spam and names GitHub could not have given out of the lists, 25 at most", async () => {
    const world = githubWorld();
    world.state.answer = () =>
      Response.json({
        incomplete_results: false,
        items: [
          found(2, "sample-org/solana-mint-bot"),
          found(3, "sample-org/tool", { description: "Flash USDT for wallets" }),
          found(4, "evil.example/page"),
          ...Array.from({ length: 30 }, (_, n) => found(100 + n, `sample-org/repo-${n}`)),
        ],
      });
    await world.turnOn(SAM, world.samsSpace);
    await world.ask(SAM, world.samsSpace);
    await world.runs.settled();
    const lists = (await world.read(SAM, world.samsSpace)).lists;
    expect(lists.map((list) => list.repos.length)).toEqual([25, 25, 25]);
    expect(lists[0]?.repos[0]?.fullName).toBe("sample-org/repo-0");
  });

  it("is kept whole or not at all: any failed search keeps the last good lists, and says when it failed", async () => {
    const world = githubWorld();
    await world.turnOn(LIN, world.linsSpace, ["rust"]);
    await world.ask(LIN, world.linsSpace);
    await world.runs.settled();
    const good = await world.read(LIN, world.linsSpace);

    const failures: [string, (request: TransportRequest) => Response | Promise<Response>, RegExp][] = [
      ["403", () => Response.json({ message: "rate limited" }, { status: 403 }), /turned the search down \(403\)/],
      ["429", () => Response.json({}, { status: 429 }), /turned the search down \(429\)/],
      ["500", () => new Response("down", { status: 500 }), /answered 500/],
      ["not a list", () => Response.json({ items: "none" }), /list of repositories/],
      ["incomplete_results", () => Response.json({ incomplete_results: true, items: [] }), /incomplete_results/],
      [
        "no network",
        () => {
          throw new FetchError("network", "Could not reach api.github.com.");
        },
        /Could not reach/,
      ],
    ];
    for (const [what, failing, why] of failures) {
      world.later(60 * MINUTE);
      const failedAt = world.now().toISOString();
      let searches = 0;
      // The fifth search of six fails; the four before answered well, each with a repository the good run never found,
      // which a run that kept what it found as it went would have put in the lists.
      world.state.answer = (request) =>
        ++searches === 5
          ? failing(request)
          : Response.json({ incomplete_results: false, items: [found(500 + searches, `sample-org/${what.replace(/\W/g, "-")}-${searches}`)] });
      expect((await world.ask(LIN, world.linsSpace)).status, what).toBe(202);
      await world.runs.settled();
      const after = await world.read(LIN, world.linsSpace);
      expect(after.lists, what).toEqual(good.lists);
      expect(after.run, what).toEqual({ running: false, done: 4, total: 6, startedAt: failedAt, updatedAt: START, failedAt, due: false });
      expect(String(world.row(world.linsSpace)["error"]), what).toMatch(why);
    }
    // A run that goes well again replaces the lists, and says nothing of the failure.
    world.later(60 * MINUTE);
    world.state.answer = byQuery;
    await world.ask(LIN, world.linsSpace);
    await world.runs.settled();
    expect((await world.read(LIN, world.linsSpace)).run).toMatchObject({ failedAt: null, updatedAt: world.now().toISOString() });
    expect(world.errors).toEqual([]);
  });

  it("starts by a look once an hour, and by Refresh now once in 10 minutes", async () => {
    const world = githubWorld();
    await world.turnOn(SAM, world.samsSpace);
    expect((await world.ask(SAM, world.samsSpace)).status).toBe(202);
    await world.runs.settled();

    world.later(59 * MINUTE);
    expect((await world.read(SAM, world.samsSpace)).run.due).toBe(false);
    expect(await world.ask(SAM, world.samsSpace)).toEqual({ status: 200, body: { started: false } });
    world.later(MINUTE);
    expect((await world.read(SAM, world.samsSpace)).run.due).toBe(true);
    expect(await world.ask(SAM, world.samsSpace)).toEqual({ status: 202, body: { started: true } });
    await world.runs.settled();

    world.later(10 * MINUTE - 1);
    const tooSoon = await world.call(SAM, "POST", `/api/spaces/${world.samsSpace}/github/run`, { now: true });
    const error = await expectRefusal(tooSoon, 409, "conflict", "now");
    expect(error.message).toBe("Refreshed less than 10 minutes ago. Try again later.");
    world.later(1);
    expect(await world.ask(SAM, world.samsSpace, { now: true })).toEqual({ status: 202, body: { started: true } });
    await world.runs.settled();
    expect(world.requests).toHaveLength(9);
    await expectRefusal(await world.call(SAM, "POST", `/api/spaces/${world.samsSpace}/github/run`, { now: "yes" }), 400, "invalid_request", "now");
  });

  it("runs once in a space at a time, across two server processes on one database", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "hearth-github-")), "hearth.db");
    const first = openDatabase(path);
    migrate(first);
    const owners = githubWorld({ db: first });
    const second = openDatabase(path);
    const members = githubWorld({ db: second, family: owners });
    try {
      await owners.turnOn(LIN, owners.linsSpace);
      // GitHub keeps the first process's searches waiting.
      let release: () => void = () => {};
      const waiting = new Promise<void>((resolve) => (release = resolve));
      owners.state.answer = async (request) => {
        await waiting;
        return byQuery(request);
      };
      expect((await owners.ask(LIN, owners.linsSpace)).status).toBe(202);
      // The other process sees the run going on: a look starts nothing, Refresh now is refused.
      expect(await members.ask(LIN, owners.linsSpace)).toEqual({ status: 200, body: { started: false } });
      await expectRefusal(await members.call(LIN, "POST", `/api/spaces/${owners.linsSpace}/github/run`, { now: true }), 409, "conflict", "now");
      expect((await members.read(LIN, owners.linsSpace)).run).toMatchObject({ running: true, done: 0, total: 3 });
      release();
      await owners.runs.settled();
      expect(members.requests).toEqual([]);
      expect(owners.requests).toHaveLength(3);
      expect((await members.read(LIN, owners.linsSpace)).run).toMatchObject({ running: false, done: 3, updatedAt: START });
    } finally {
      first.close();
      second.close();
    }
  });

  it("writes a sign of life every 15 seconds while it waits, and once a restart cut it off, counts as never started", async () => {
    const world = githubWorld();
    await world.turnOn(LIN, world.linsSpace);
    // GitHub never answers this one.
    world.state.answer = () => new Promise<Response>(() => {});
    expect((await world.ask(LIN, world.linsSpace)).status).toBe(202);
    world.later(15_000);
    await world.fake.advance(15_000);
    expect(world.row(world.linsSpace)).toMatchObject({ beat_at: "2026-12-01T04:00:15.000Z", ok: null });
    // While its beat is fresh, it is running: nothing starts.
    world.later(45_000);
    expect((await world.read(LIN, world.linsSpace)).run).toMatchObject({ running: true, failedAt: null, due: false });
    await expectRefusal(await world.call(LIN, "POST", `/api/spaces/${world.linsSpace}/github/run`, { now: true }), 409, "conflict", "now");

    // The server stops: the run writes nothing more.
    world.runs.stop();
    await world.runs.settled();
    expect(world.row(world.linsSpace)).toMatchObject({ beat_at: "2026-12-01T04:00:15.000Z", ok: null, error: null });
    // A minute after its last sign, it was cut off: it failed then, and the next look starts again.
    world.later(16_000);
    expect((await world.read(LIN, world.linsSpace)).run).toMatchObject({ running: false, failedAt: "2026-12-01T04:00:15.000Z", due: true });

    // The server that started again (new runs, the same database) runs it.
    const restarted = createGithubRuns({
      db: world.db,
      outbound: { transport: async (request) => byQuery(request), pace: null, clock: world.fake.clock },
      clock: world.fake.clock,
      now: world.now,
      logError: (error) => world.errors.push(error),
    });
    expect(restarted.start({ spaceId: world.linsSpace, userId: world.lin.id, now: false })).toBe("started");
    await restarted.settled();
    expect((await world.read(LIN, world.linsSpace)).run).toMatchObject({ running: false, failedAt: null, updatedAt: world.now().toISOString() });
    expect(world.errors).toEqual([]);
  });

  it("paces its searches 6.5 seconds apart across the server, two people's runs together", async () => {
    const world = githubWorld({ pace: true });
    const startedAt: number[] = [];
    world.state.answer = (request) => {
      startedAt.push(world.fake.clock.now());
      return byQuery(request);
    };
    await world.turnOn(LIN, world.linsSpace);
    await world.turnOn(SAM, world.samsSpace);
    await world.ask(LIN, world.linsSpace);
    await world.ask(SAM, world.samsSpace);
    await world.fake.advance(60_000);
    await world.runs.settled();
    expect(startedAt).toEqual([0, 6500, 13_000, 19_500, 26_000, 32_500]);
  });

  it("reaches no host when the application was given no way out", async () => {
    const world = family();
    const { app, errors } = testApp({ db: world.db, now: () => new Date(START) });
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`${BASE}${path}`, { method, headers: as(SAM, { "content-type": "application/json" }), body: body === undefined ? undefined : JSON.stringify(body) });
    expect((await call("PUT", `/api/spaces/${world.samsSpace}/github`, { on: true, languages: [] })).status).toBe(200);
    expect((await call("POST", `/api/spaces/${world.samsSpace}/github/run`, {})).status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const sams = githubSchema.parse(await (await call("GET", `/api/spaces/${world.samsSpace}/github`)).json());
    expect(sams.run).toMatchObject({ running: false, failedAt: START });
    expect(errors).toEqual([]);
  });
});

describe("the Hide list", () => {
  /** Lin with her lists fetched. */
  async function linsLists() {
    const world = githubWorld();
    await world.turnOn(LIN, world.linsSpace);
    await world.ask(LIN, world.linsSpace);
    await world.runs.settled();
    return world;
  }
  const names = (github: Github) => github.lists.find((list) => list.range === "week" && list.language === "")?.repos.map((repo) => repo.fullName) ?? [];

  it("leaves a hidden repository out of every list, and Undo brings it back", async () => {
    const world = await linsLists();
    expect(names(await world.read(LIN, world.linsSpace))).toEqual(["sample-org/everywhere", "sample-org/week-all"]);
    world.later(MINUTE);
    const hide = await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github/hidden/1`, { fullName: "sample-org/everywhere" });
    expect(hide.status).toBe(204);
    const hidden = await world.read(LIN, world.linsSpace);
    expect(hidden.lists.every((list) => list.repos.every((repo) => repo.githubId !== 1))).toBe(true);
    expect(hidden.hidden).toEqual([{ githubId: 1, fullName: "sample-org/everywhere", hiddenAt: "2026-12-01T04:01:00.000Z" }]);
    // Hidden again: as it was.
    expect((await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github/hidden/1`, { fullName: "sample-org/renamed" })).status).toBe(204);
    expect((await world.read(LIN, world.linsSpace)).hidden).toEqual(hidden.hidden);

    expect((await world.call(LIN, "DELETE", `/api/spaces/${world.linsSpace}/github/hidden/1`)).status).toBe(204);
    const shown = await world.read(LIN, world.linsSpace);
    expect(names(shown)).toEqual(["sample-org/everywhere", "sample-org/week-all"]);
    expect(shown.hidden).toEqual([]);
    // Showing one that is not hidden changes nothing.
    expect((await world.call(LIN, "DELETE", `/api/spaces/${world.linsSpace}/github/hidden/77`)).status).toBe(204);
  });

  it("holds 1000 at most, an owner/name GitHub could have given, by a GitHub ID", async () => {
    const world = await linsLists();
    const insert = world.db.prepare("INSERT INTO github_hidden (space_id, github_id, full_name, created_by, created_at) VALUES (?, ?, ?, ?, ?)");
    for (let n = 1; n <= 1000; n += 1) insert.run(world.linsSpace, 5000 + n, `sample-org/repo-${n}`, world.lin.id, START);
    await expectRefusal(await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github/hidden/1`, { fullName: "sample-org/everywhere" }), 409, "conflict", "hidden");
    // One already on it is no new one.
    expect((await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github/hidden/5001`, { fullName: "sample-org/repo-1" })).status).toBe(204);
    for (const [id, body, place] of [
      ["abc", { fullName: "sample-org/x" }, "githubId"],
      ["0", { fullName: "sample-org/x" }, "githubId"],
      ["-4", { fullName: "sample-org/x" }, "githubId"],
      ["12", { fullName: "evil.example/x" }, "fullName"],
      ["12", { fullName: "sample-org/x", note: "x" }, undefined],
    ] as const) {
      await expectRefusal(await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github/hidden/${id}`, body), 400, "invalid_request", place);
    }
  });

  it("needs GitHub Trending turned on once, as the person's range does", async () => {
    const world = githubWorld();
    await expectRefusal(await world.call(KIM, "PUT", `/api/spaces/${world.kimsSpace}/github/hidden/1`, { fullName: "sample-org/x" }), 409, "conflict", "on");
    await expectRefusal(await world.call(KIM, "PATCH", `/api/spaces/${world.kimsSpace}/github/me`, { range: "day" }), 409, "conflict", "on");
  });
});

describe("turning it off and on again", () => {
  it("keeps the Hide list, the languages and the person's range, and runs nothing while off", async () => {
    const world = githubWorld();
    await world.turnOn(LIN, world.linsSpace, ["go"]);
    expect((await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github/hidden/9001`, { fullName: "sample-org/quill" })).status).toBe(204);
    expect((await world.call(LIN, "PATCH", `/api/spaces/${world.linsSpace}/github/me`, { range: "month", hideDescriptions: true })).status).toBe(204);

    world.later(MINUTE);
    const off = await world.call(LIN, "PUT", `/api/spaces/${world.linsSpace}/github`, { on: false, languages: ["go"] });
    expect(githubSchema.parse(await off.json())).toMatchObject({
      on: false,
      off: true,
      languages: ["go"],
      range: "month",
      hideDescriptions: true,
      hidden: [{ githubId: 9001, fullName: "sample-org/quill" }],
      run: { due: false },
    });
    expect(world.row(world.linsSpace)["off_at"]).toBe("2026-12-01T04:01:00.000Z");
    await expectRefusal(await world.call(LIN, "POST", `/api/spaces/${world.linsSpace}/github/run`, {}), 409, "conflict", "on");

    const on = await world.turnOn(LIN, world.linsSpace, ["go", "swift"]);
    expect(on).toMatchObject({ on: true, off: false, languages: ["go", "swift"], range: "month", hideDescriptions: true, run: { due: true } });
    expect(on.hidden.map((hidden) => hidden.fullName)).toEqual(["sample-org/quill"]);
    expect(world.row(world.linsSpace)["off_at"]).toBeNull();
    expect(world.requests).toEqual([]);
  });

  it("keeps each person's range and descriptions their own, changing what is named", async () => {
    const world = githubWorld();
    await world.turnOn(SAM, world.samsSpace);
    expect((await world.call(SAM, "PATCH", `/api/spaces/${world.samsSpace}/github/me`, { range: "day" })).status).toBe(204);
    expect(await world.read(SAM, world.samsSpace)).toMatchObject({ range: "day", hideDescriptions: false });
    expect((await world.call(SAM, "PATCH", `/api/spaces/${world.samsSpace}/github/me`, { hideDescriptions: true })).status).toBe(204);
    expect(await world.read(SAM, world.samsSpace)).toMatchObject({ range: "day", hideDescriptions: true });
    for (const [body, place] of [
      [{}, undefined],
      [{ range: "today" }, "range"],
      [{ range: "day", languages: [] }, undefined],
    ] as const) {
      await expectRefusal(await world.call(SAM, "PATCH", `/api/spaces/${world.samsSpace}/github/me`, body), 400, "invalid_request", place);
    }
  });
});
