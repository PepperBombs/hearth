/**
 * Today (`/`, docs/quantified.md, "Pages", step 10, in place of the stub),
 * drawn whole against a stand-in for the server that answers the session,
 * Today's one answer, GitHub Trending and what Today sends: the date in the
 * person's own zone, not the device's; their tiles, "Not logged yet" first;
 * a number logged in two taps, the field focused in the first tap's own
 * handler; +1 with Undo for five seconds on a count of one's own; "Start
 * tracking" on a first visit; "Net worth" from Today's answer, opening
 * Wealth; "This week"; and at its foot GitHub Trending's card, as the stub
 * had it (step 8): what it is before the person turns it on, then the first
 * five of their range and when they were fetched, or the failure. In
 * English and in Chinese.
 */
import type { DayValuePeriod, Github, GithubRepo, Metric, Session, Today, TodayTile, TodayWealth } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";
import { countsOne, UNDO_MS } from "./today";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

function metricOf(id: string, kind: Metric["kind"], rest: Partial<Metric> = {}): Metric {
  return {
    id,
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: "higher",
    target: null,
    targetPer: "day",
    color: "blue",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2026-11-01T08:00:00.000Z",
    updatedAt: "2026-11-01T08:00:00.000Z",
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  };
}

/** Sleep, 8 hours a night or more; steps, 70,000 a week; and cups of water, a count of one's own. */
const SLEEP = metricOf("k-sleep00001", "sleep", { target: 480, color: "purple" });
const STEPS = metricOf("k-steps00001", "steps", { target: 70_000, targetPer: "week", color: "green", position: 1 });
const WATER = metricOf("k-water00001", "own", { name: "Cups of water", unit: "cups", color: "teal", position: 2 });
const WEIGHT = metricOf("k-weight0001", "weight", { daily: "last", better: "neither", color: "orange", position: 3 });

/** One day with a value, as the days route gives it. */
const day = (start: string, value: number, met: boolean | null = null): DayValuePeriod => ({
  start,
  value,
  mean: value,
  days: 1,
  met,
  daysMet: met === null ? null : met ? 1 : 0,
});

function tileOf(metric: Metric, rest: Partial<TodayTile> = {}): TodayTile {
  return { metric, value: null, days: [], period: null, last: null, streak: { per: metric.targetPer, current: 0, best: 0 }, ...rest };
}

const NO_WEALTH: TodayWealth = { accounts: 0, rate: null, worth: null, line: null };

/** Sam's own net worth: two accounts, in dollars and in yuan, ≈ in dollars at 7.2 yuan to a dollar. */
const SAMS_WEALTH: TodayWealth = {
  accounts: 2,
  rate: 7.2,
  worth: { currency: "USD", assets: 220000, debts: 0, total: 220000, approximate: true },
  line: {
    range: "3m",
    currency: "USD",
    points: [
      { day: "2026-09-02", value: 200000 },
      { day: "2026-12-02", value: 220000 },
    ],
  },
};

/** A first visit: nothing tracked yet. */
function firstVisit(today: string): Today {
  return { today, spaceId: PERSONAL, tiles: [], notLogged: [], wealth: NO_WEALTH, thisWeek: [] };
}

/**
 * Sam's Thursday, 3 December: sleep and the water not logged yet, steps
 * logged; sleep met its target five nights running before last night.
 */
function withNumbers(): Today {
  return {
    today: "2026-12-03",
    spaceId: PERSONAL,
    tiles: [
      tileOf(SLEEP, {
        days: [day("2026-11-27", 420, false), day("2026-11-28", 490, true), day("2026-11-29", 500, true), day("2026-11-30", 485, true), day("2026-12-01", 495, true), day("2026-12-02", 510, true)],
        last: 510,
        streak: { per: "day", current: 5, best: 9 },
      }),
      tileOf(STEPS, {
        value: 8432,
        days: [day("2026-11-30", 7100), day("2026-12-01", 6900), day("2026-12-02", 7568), day("2026-12-03", 8432)],
        period: { start: "2026-11-30", value: 30000, mean: 7500, days: 4, met: null, daysMet: null },
        last: 8432,
        streak: { per: "week", current: 2, best: 6 },
      }),
      tileOf(WATER, { days: [day("2026-12-01", 6), day("2026-12-02", 8)], last: 1 }),
      tileOf(WEIGHT, { days: [day("2026-11-30", 70.4)], last: 70.4 }),
    ],
    notLogged: [SLEEP.id, WATER.id, WEIGHT.id],
    wealth: SAMS_WEALTH,
    thisWeek: [
      { kind: "average", metricId: SLEEP.id, mean: 492, lastWeek: 468 },
      { kind: "onTarget", metricId: SLEEP.id, daysMet: 3, days: 3 },
      { kind: "average", metricId: STEPS.id, mean: 7500, lastWeek: null },
    ],
  };
}

/** GitHub Trending before the person turns it on. */
const GITHUB_OFF: Github = {
  on: false,
  off: false,
  languages: [],
  range: "week",
  hideDescriptions: false,
  lists: [],
  hidden: [],
  run: { running: false, done: 0, total: 0, startedAt: null, updatedAt: null, failedAt: null, due: false },
};

/** A repository of a list, with fewer stars the further down. */
const repo = (n: number): GithubRepo => ({
  githubId: 9000 + n,
  fullName: `sample-org/repo-${n}`,
  description: `Sample repository ${n}`,
  language: "Rust",
  stars: 13_000 - n * 1000,
  forks: 40,
  createdAt: "2026-11-30T08:00:00.000Z",
});

/** Sam's GitHub Trending, turned on, the lists fetched at 11:48 on 2 December, UTC, seven a list. */
const SAMS_GITHUB: Github = {
  ...GITHUB_OFF,
  on: true,
  range: "month",
  lists: [
    { range: "week", language: "", repos: [7, 8].map(repo) },
    { range: "month", language: "", repos: [1, 2, 3, 4, 5, 6, 7].map(repo) },
  ],
  run: { running: false, done: 3, total: 3, startedAt: "2026-12-02T11:47:00.000Z", updatedAt: "2026-12-02T11:48:00.000Z", failedAt: null, due: false },
};

function sessionWith(user: Partial<Session["user"]> = {}): Session {
  const me: Session["user"] = {
    id: "u1",
    email: "sam@example.com",
    name: "Sam Example",
    locale: "en",
    theme: "light",
    timeZone: "UTC",
    units: "metric",
    jin: false,
    currency: null,
    leaderboardsHidden: false,
    ...user,
  };
  return {
    user: me,
    spaces: [
      { id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: me.id, name: me.name, role: "owner" }] },
      {
        id: FAMILY,
        kind: "group",
        name: "Family",
        role: "member",
        assistant: "none",
        members: [
          { id: "u2", name: "Lin Example", role: "owner" },
          { id: me.id, name: me.name, role: "member" },
        ],
      },
    ],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "test",
  };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/**
 * Stands in for the server: answers the session, Today and GitHub Trending,
 * and keeps what is logged, taken back or started, so that Today read again
 * shows it, as the server's own would.
 */
class Server {
  readonly requests: string[] = [];
  /** What was sent, as "METHOD path body". */
  readonly sent: string[] = [];
  /** How many reads of Today fail before one is answered. */
  failToday = 0;
  /** While set, a read of Today waits for it before it is answered. */
  holdToday: Promise<void> | null = null;
  /** How many entries logged or taken back are turned down before one is kept. */
  failChanges = 0;
  private entries = new Map<string, { metricId: string; value: number }>();

  constructor(
    readonly session: Session,
    public today: Today,
    public github: Github,
  ) {}

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? "GET";
    const path = String(input);
    this.requests.push(`${method} ${path}`);
    if (method !== "GET") this.sent.push(`${method} ${path}${init.body ? ` ${String(init.body)}` : ""}`);
    if (path === "/api/session") return json(this.session);
    if (path === "/api/today" && method === "GET") {
      if (this.holdToday) await this.holdToday;
      if (this.failToday > 0) {
        this.failToday -= 1;
        return json({ error: { code: "internal", message: "Sample failure" } }, 500);
      }
      return json(this.today);
    }
    if (path === `/api/spaces/${PERSONAL}/github` && method === "GET") return json(this.github);
    if (path === `/api/spaces/${PERSONAL}/github/run` && method === "POST") return json({ started: true }, 202);
    const logged = new RegExp(`^/api/spaces/${PERSONAL}/metrics/([^/]+)/entries$`).exec(path);
    const gone = new RegExp(`^/api/spaces/${PERSONAL}/entries/([^/]+)$`).exec(path);
    if (((logged && method === "POST") || (gone && method === "DELETE")) && this.failChanges > 0) {
      this.failChanges -= 1;
      return json({ error: { code: "internal", message: "Sample failure" } }, 500);
    }
    if (logged && method === "POST") {
      const metricId = logged[1] ?? "";
      const body = JSON.parse(String(init.body)) as { day: string; value: number };
      const id = `e-${String(this.entries.size + 1).padStart(10, "0")}`;
      this.entries.set(id, { metricId, value: body.value });
      this.change(metricId, body.value);
      return json(
        {
          id,
          metricId,
          day: body.day,
          at: null,
          value: body.value,
          currency: null,
          tag: null,
          note: null,
          source: "hand",
          createdBy: this.session.user.id,
          createdAt: "2026-12-03T08:00:00.000Z",
          updatedAt: "2026-12-03T08:00:00.000Z",
        },
        201,
      );
    }
    if (gone && method === "DELETE") {
      const entry = this.entries.get(gone[1] ?? "");
      if (!entry) return json({ error: { code: "not_found", message: "No such entry." } }, 404);
      this.entries.delete(gone[1] ?? "");
      this.change(entry.metricId, -entry.value);
      return new Response(null, { status: 204 });
    }
    if (path === `/api/spaces/${PERSONAL}/metrics` && method === "POST") {
      const body = JSON.parse(String(init.body)) as { kind: Metric["kind"] };
      const metric = metricOf(`k-${body.kind.slice(0, 5)}new001`, body.kind, { position: this.today.tiles.length });
      this.today = { ...this.today, tiles: [...this.today.tiles, tileOf(metric)], notLogged: [...this.today.notLogged, metric.id] };
      return json({ id: metric.id }, 201);
    }
    return json({ error: { code: "not_found", message: "No such route." } }, 404);
  };

  /** Today's value of a metric changed by a log or its undoing; nothing left is nothing logged. */
  private change(metricId: string, by: number) {
    const tiles = this.today.tiles.map((tile) => {
      if (tile.metric.id !== metricId) return tile;
      const value = (tile.value ?? 0) + by;
      return { ...tile, value: value === 0 && by < 0 ? null : value };
    });
    const notLogged = tiles.filter((tile) => tile.value === null).map((tile) => tile.metric.id);
    this.today = { ...this.today, tiles, notLogged };
  }
}

function start(session: Session, today: Today, github: Github = GITHUB_OFF): Server {
  const server = new Server(session, today, github);
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
  return server;
}

/**
 * Taps a button as a browser does, outside React's test scheduling, and
 * says what had the focus, and what of it was selected, the moment the
 * tap's handler returned.
 */
function tap(button: HTMLElement): { focused: Element | null; selected: string | null } {
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const before = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    button.click();
    const focused = document.activeElement;
    const selected = focused instanceof HTMLInputElement ? focused.value.slice(focused.selectionStart ?? 0, focused.selectionEnd ?? 0) : null;
    return { focused, selected };
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = before;
  }
}

const region = (name: string) => screen.findByRole("region", { name });
const tileIn = (section: HTMLElement, metric: Metric) => within(section).getAllByTestId("tile").find((tile) => tile.dataset.metric === metric.id);

afterEach(async () => {
  // Whatever a tap left scheduled runs before the next test.
  await act(async () => {});
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Today", () => {
  it("is dated by the person's own zone, not the device's, and asks Today's answer of their own space alone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 20:00 on Wednesday in UTC, where the device is; Thursday already in Shanghai, where Sam's days are.
    vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
    const server = start(sessionWith({ timeZone: "Asia/Shanghai" }), firstVisit("2026-12-03"));
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeTruthy();
    expect(screen.getByText("Thursday, December 3")).toBeTruthy();
    expect(screen.queryByText("Wednesday, December 2")).toBeNull();
    // "Ask" opens the chat in the person's own space.
    expect(screen.getByRole("link", { name: "Ask" }).getAttribute("href")).toBe(`/chat?space=${PERSONAL}`);
    // The stub is gone: no app, no way to add one, and none of its notes.
    expect(screen.queryByText("Nothing here yet")).toBeNull();
    expect(screen.queryByRole("link", { name: /Apps/ })).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelector("[data-held-note]")).toBeNull();
    await screen.findByTestId("start-card");
    await screen.findByText("New repositories on GitHub with the most stars, by day, week and month.");
    // The session, Today in one answer and GitHub Trending's card: nothing of a group's, and no run started.
    expect([...server.requests].sort()).toEqual(["GET /api/session", `GET /api/spaces/${PERSONAL}/github`, "GET /api/today"]);
  });

  it("draws nothing of the day before as the person's today once their day has changed, and logs nothing on it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // A minute to Sam's midnight: Thursday, with steps logged.
    vi.setSystemTime(new Date("2026-12-03T23:59:00.000Z"));
    const server = start(sessionWith(), withNumbers());
    const thursday = await region("Logged today");
    expect(within(tileIn(thursday, STEPS)!).getByText("8,432 steps", { selector: "p" })).toBeTruthy();

    // Friday comes while the page is open, nothing logged on it yet, and its answer is slow to come.
    let answer = () => {};
    server.holdToday = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const before = withNumbers();
    server.today = { ...before, today: "2026-12-04", tiles: before.tiles.map((tile) => ({ ...tile, value: null })), notLogged: before.tiles.map((tile) => tile.metric.id) };
    vi.setSystemTime(new Date("2026-12-04T00:00:30.000Z"));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("Friday, December 4")).toBeTruthy();
    await waitFor(() => expect(server.requests.filter((request) => request === "GET /api/today")).toHaveLength(2));
    // Until Friday's answer comes, Thursday's tiles are not drawn as Friday's: no steps logged "today", and no tile to log on Thursday from.
    expect(screen.queryByRole("region", { name: "Logged today" })).toBeNull();
    expect(screen.queryAllByTestId("tile")).toEqual([]);
    expect(screen.getByText("Loading…")).toBeTruthy();

    act(() => answer());
    const waiting = await region("Not logged yet");
    expect(within(waiting).getAllByTestId("tile").map((tile) => tile.dataset.metric)).toEqual([SLEEP.id, STEPS.id, WATER.id, WEIGHT.id]);
    expect(screen.queryByRole("region", { name: "Logged today" })).toBeNull();
    fireEvent.click(within(tileIn(waiting, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    await waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]).toMatch(new RegExp(`^POST /api/spaces/${PERSONAL}/metrics/${WATER.id}/entries \\{"key":"[^"]+","day":"2026-12-04","value":1\\}$`));
  });

  it("offers kinds to start with on a first visit, each started with a tap, and Add a metric for any other", async () => {
    const server = start(sessionWith(), firstVisit("2026-12-02"));
    const card = await screen.findByTestId("start-card");
    expect(within(card).getByRole("heading", { level: 2, name: "Start tracking" })).toBeTruthy();
    expect(within(card).getByText("Only you see your numbers, unless you put one on a leaderboard.")).toBeTruthy();
    expect(within(card).getAllByRole("button", { pressed: false }).map((chip) => chip.textContent)).toEqual([
      "Sleep",
      "Steps",
      "Weight",
      "Mood",
      "Workout",
      "Study",
      "Focus",
      "Mindful minutes",
    ]);
    // Nothing tracked: no tiles, and Net worth says what it would show.
    expect(screen.queryByRole("region", { name: "Not logged yet" })).toBeNull();
    expect(within(screen.getByTestId("wealth-card")).getByText("Add your accounts to see your net worth over time.")).toBeTruthy();
    expect(screen.queryByTestId("week-card")).toBeNull();

    fireEvent.click(within(card).getByRole("button", { name: "Sleep" }));
    expect(await screen.findByText("Added Sleep.")).toBeTruthy();
    expect(server.sent).toEqual([`POST /api/spaces/${PERSONAL}/metrics {"kind":"sleep"}`]);
    // Its tile is waiting to be logged, and the card stays for the next pick, Sleep among those tracked.
    const waiting = await region("Not logged yet");
    expect(within(waiting).getByRole("button", { name: "Log Sleep" })).toBeTruthy();
    const sleep = within(screen.getByTestId("start-card")).getByRole("button", { name: "Sleep" });
    expect(sleep.getAttribute("aria-pressed")).toBe("true");
    expect(sleep.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(sleep);
    expect(server.sent).toHaveLength(1);

    // Any other kind, and one's own, from "Add a metric".
    fireEvent.click(within(screen.getByTestId("start-card")).getByRole("button", { name: "Add a metric" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a metric" });
    expect(within(dialog).getByRole("combobox", { name: "What to track" })).toBeTruthy();
  });

  it("makes each kind to start with as tall a touch target on a phone as a button, since one tap starts it", async () => {
    start(sessionWith(), firstVisit("2026-12-02"));
    const card = await screen.findByTestId("start-card");
    const chips = within(card).getAllByRole("button", { pressed: false });
    expect(chips).toHaveLength(8);
    // Nothing is laid out here: what a phone draws is what the classes say below the `md` width.
    for (const chip of chips) {
      const classes = chip.className.split(/\s+/);
      expect(classes).toContain("max-md:min-h-11");
      expect(classes.filter((token) => /^(max-md:)?h-\d+$/.test(token))).toEqual([]);
    }
  });

  it("shows each tile's value, target, streak and last seven days, those not logged yet first", async () => {
    start(sessionWith(), withNumbers());
    const waiting = await region("Not logged yet");
    const logged = await region("Logged today");
    expect(within(waiting).getAllByTestId("tile").map((tile) => tile.dataset.metric)).toEqual([SLEEP.id, WATER.id, WEIGHT.id]);
    expect(within(logged).getAllByTestId("tile").map((tile) => tile.dataset.metric)).toEqual([STEPS.id]);
    // The waiting section comes first on the page.
    expect(waiting.compareDocumentPosition(logged) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const sleep = tileIn(waiting, SLEEP)!;
    expect(within(sleep).getByRole("heading", { level: 3, name: "Sleep" })).toBeTruthy();
    expect(within(sleep).getByText("Nothing logged today")).toBeTruthy();
    expect(within(sleep).getByText("5-day streak")).toBeTruthy();
    expect(within(sleep).getByText("Target 8 h a day")).toBeTruthy();
    expect(within(sleep).getByRole("img", { name: "Sleep from Nov 27, 2026 to Dec 3, 2026" })).toBeTruthy();
    expect(within(sleep).getByRole("link", { name: "Open Sleep" }).getAttribute("href")).toBe(`/trends/${PERSONAL}/${SLEEP.id}`);
    // A count of one's own alone adds one on its tile.
    expect(within(sleep).queryByRole("button", { name: /^Add 1/ })).toBeNull();

    const steps = tileIn(logged, STEPS)!;
    // Today's value; its line's table, for screen readers, holds it too.
    expect(within(steps).getByText("8,432 steps", { selector: "p" })).toBeTruthy();
    expect(within(steps).getByText("2-week streak")).toBeTruthy();
    expect(within(steps).getByText("30,000 steps of 70,000 steps this week")).toBeTruthy();

    // A day that keeps its last value says what was logged last; one that adds up its entries does not.
    expect(within(tileIn(waiting, WEIGHT)!).getByText("Last 70.4 kg")).toBeTruthy();
    expect(within(tileIn(waiting, WATER)!).queryByText(/^Last/)).toBeNull();

    // All trends, and Net worth and This week below.
    expect(screen.getByRole("link", { name: "All trends" }).getAttribute("href")).toBe("/trends");
    const week = screen.getByTestId("week-card");
    expect(within(week).getByRole("heading", { level: 2, name: "This week" })).toBeTruthy();
    expect(within(week).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Sleep: 8.2 h a night, 0.4 h more than last weekOn target 3 of 3 days",
      "Steps: 7,500 steps a day",
    ]);
  });

  it("logs a number in two taps: the first focuses the sheet's field in its own handler, the second sends it for the person's today", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
    const server = start(sessionWith({ timeZone: "Asia/Shanghai" }), withNumbers());
    const waiting = await region("Not logged yet");

    // First tap: the tile, anywhere on it. The field is focused, the last value selected, before the handler returns.
    const { focused, selected } = tap(within(waiting).getByRole("button", { name: "Log Sleep" }));
    const sheet = screen.getByRole("dialog", { name: "Log Sleep" });
    const field = within(sheet).getByLabelText("Hours") as HTMLInputElement;
    expect(focused).toBe(field);
    expect(selected).toBe("8.5");
    expect(within(sheet).getByTestId("sheet-day").textContent).toBe("Last night Dec 3, 2026");
    expect(within(sheet).getByRole("button", { name: "Same as yesterday (8.5 h)" })).toBeTruthy();

    // Typed over the selection; second tap: Log.
    fireEvent.change(field, { target: { value: "8" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatch(new RegExp(`^POST /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/entries \\{"key":"[^"]+","day":"2026-12-03","value":480\\}$`));
    expect(await screen.findByText("Logged.")).toBeTruthy();

    // Read again, the tile has moved among those logged today, and takes the focus with it.
    const logged = await region("Logged today");
    await waitFor(() => expect(tileIn(logged, SLEEP)).toBeTruthy());
    expect(within(tileIn(logged, SLEEP)!).getByText("8 h")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(tileIn(logged, SLEEP)!).getByRole("button", { name: "Log Sleep" })));
  });

  it("adds one to a count of one's own on its tile, and Undo takes it back", async () => {
    const server = start(sessionWith(), withNumbers());
    const waiting = await region("Not logged yet");
    fireEvent.click(within(tileIn(waiting, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    expect(await screen.findByText("Added 1 to Cups of water.")).toBeTruthy();
    expect(server.sent[0]).toMatch(new RegExp(`^POST /api/spaces/${PERSONAL}/metrics/${WATER.id}/entries \\{"key":"[^"]+","day":"2026-12-03","value":1\\}$`));

    // Logged today now, with Undo beside +1, which keeps the focus.
    const logged = await region("Logged today");
    await waitFor(() => expect(tileIn(logged, WATER)).toBeTruthy());
    const water = tileIn(logged, WATER)!;
    expect(within(water).getByText("1 cups")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(tileIn(logged, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" })));

    fireEvent.click(within(water).getByRole("button", { name: "Undo adding 1 to Cups of water" }));
    expect(await screen.findByText("Taken back.")).toBeTruthy();
    expect(server.sent[1]).toBe(`DELETE /api/spaces/${PERSONAL}/entries/e-0000000001`);
    const back = await region("Not logged yet");
    await waitFor(() => expect(tileIn(back, WATER)).toBeTruthy());
    expect(within(tileIn(back, WATER)!).queryByRole("button", { name: /^Undo/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(within(tileIn(back, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" })));
  });

  it("gives the focus back once, where the sheet or a tile's move left it nowhere, and takes it from no one later", async () => {
    const server = start(sessionWith(), withNumbers());
    const waiting = await region("Not logged yet");
    // Sleep's sheet, opened and closed: the focus is back on its tile.
    tap(within(waiting).getByRole("button", { name: "Log Sleep" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Log Sleep" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(within(tileIn(waiting, SLEEP)!).getByRole("button", { name: "Log Sleep" })));

    // The person taps an empty part of the page, then comes back to it after more steps were logged elsewhere.
    (document.activeElement as HTMLElement).blur();
    server.today = { ...server.today, tiles: server.today.tiles.map((tile) => (tile.metric.id === STEPS.id ? { ...tile, value: 9000 } : tile)) };
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    const logged = await region("Logged today");
    await waitFor(() => expect(within(tileIn(logged, STEPS)!).getByText("9,000 steps", { selector: "p" })).toBeTruthy());
    // Nothing they did asks for the focus: Sleep's tile does not take it, and the page does not move to it.
    expect(document.activeElement).toBe(document.body);

    // +1 on the water, whose tile moves among those logged today: its +1 has the focus, not Sleep's tile.
    fireEvent.click(within(tileIn(waiting, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    expect(await screen.findByText("Added 1 to Cups of water.")).toBeTruthy();
    await waitFor(() => expect(tileIn(logged, WATER)).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(within(tileIn(logged, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" })));
  });

  it("says what came of each +1 and each number logged, also in the words it said last, which a live region speaks only when they change", async () => {
    const server = start(sessionWith(), withNumbers());
    const waiting = await region("Not logged yet");
    fireEvent.click(within(tileIn(waiting, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    const status = await screen.findByText("Added 1 to Cups of water.");
    expect(status.getAttribute("role")).toBe("status");
    const logged = await region("Logged today");
    await waitFor(() => expect(tileIn(logged, WATER)).toBeTruthy());

    // Another +1: its words go when it is tapped, and come again once it is done.
    fireEvent.click(within(tileIn(logged, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    expect(status.textContent).toBe("");
    await waitFor(() => expect(status.textContent).toBe("Added 1 to Cups of water."));
    expect(server.sent).toHaveLength(2);

    // A number logged after another: "Logged." each time.
    for (const name of ["Log Sleep", "Log Weight"]) {
      tap(screen.getByRole("button", { name }));
      expect(status.textContent).toBe("");
      fireEvent.click(within(screen.getByRole("dialog", { name })).getByRole("button", { name: "Log" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(status.textContent).toBe("Logged."));
    }
    expect(server.sent).toHaveLength(4);
  });

  it("says a +1 or an Undo turned down each time, also when it is turned down twice in a row", async () => {
    const server = start(sessionWith(), withNumbers());
    const waiting = await region("Not logged yet");
    const addWater = () => within(tileIn(document.body, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" });
    server.failChanges = 2;
    fireEvent.click(within(tileIn(waiting, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    const status = await screen.findByText("That could not be added. Try again.");
    await waitFor(() => expect(addWater().hasAttribute("disabled")).toBe(false));
    fireEvent.click(addWater());
    expect(status.textContent).toBe("");
    await waitFor(() => expect(status.textContent).toBe("That could not be added. Try again."));

    // Added at the third tap; then its Undo is turned down twice.
    await waitFor(() => expect(addWater().hasAttribute("disabled")).toBe(false));
    fireEvent.click(addWater());
    await waitFor(() => expect(status.textContent).toBe("Added 1 to Cups of water."));
    server.failChanges = 2;
    fireEvent.click(screen.getByRole("button", { name: "Undo adding 1 to Cups of water" }));
    await waitFor(() => expect(status.textContent).toBe("That could not be taken back. Try again."));
    const undo = screen.getByRole("button", { name: "Undo adding 1 to Cups of water" });
    await waitFor(() => expect(undo.hasAttribute("disabled")).toBe(false));
    fireEvent.click(undo);
    expect(status.textContent).toBe("");
    await waitFor(() => expect(status.textContent).toBe("That could not be taken back. Try again."));
    expect(server.sent.filter((sent) => sent.startsWith("POST"))).toHaveLength(3);
    expect(server.sent.filter((sent) => sent.startsWith("DELETE"))).toHaveLength(2);
  });

  it("gives +1 only to a count of one's own, whose day adds up its entries: one more would be another day's value of any other", () => {
    expect(countsOne({ kind: "own", daily: "sum" })).toBe(true);
    expect(countsOne({ kind: "own", daily: "last" })).toBe(false);
    expect(countsOne({ kind: "own", daily: "mean" })).toBe(false);
    expect(countsOne({ kind: "steps", daily: "sum" })).toBe(false);
  });

  it("keeps Undo for five seconds after adding one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    start(sessionWith(), withNumbers());
    const waiting = await region("Not logged yet");
    fireEvent.click(within(tileIn(waiting, WATER)!).getByRole("button", { name: "Add 1 to Cups of water" }));
    const undo = await screen.findByRole("button", { name: "Undo adding 1 to Cups of water" });
    expect(undo).toBeTruthy();
    act(() => vi.advanceTimersByTime(UNDO_MS - 100));
    expect(screen.getByRole("button", { name: "Undo adding 1 to Cups of water" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole("button", { name: "Undo adding 1 to Cups of water" })).toBeNull();
    // +1 stays.
    expect(screen.getByRole("button", { name: "Add 1 to Cups of water" })).toBeTruthy();
  });

  it("says when Today could not be read, and reads it again on Try again", async () => {
    const server = start(sessionWith(), withNumbers());
    server.failToday = 1;
    // The first read fails: it is a refusal of the server's, not a dropped connection, so it is not tried again by itself.
    await screen.findByText("Today could not be loaded.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await region("Not logged yet")).toBeTruthy();
  });

  it("shows the person's own net worth from Today's answer, ≈ at their rate, with three months' line as a titled image and a table, opening Wealth", async () => {
    start(sessionWith(), withNumbers());
    const card = await screen.findByTestId("wealth-card");
    expect(within(card).getByRole("heading", { level: 2, name: "Net worth" })).toBeTruthy();
    expect(within(card).getByText("≈ $2,200.00 at 7.2")).toBeTruthy();
    expect(within(card).getByRole("img", { name: "Net worth from Sep 2, 2026 to Dec 2, 2026" })).toBeTruthy();
    const table = within(card).getByRole("table", { name: "Net worth from Sep 2, 2026 to Dec 2, 2026" });
    expect(within(table).getAllByRole("row").map((row) => row.textContent)).toEqual(["DayNet worth", "Sep 2, 2026$2,000.00", "Dec 2, 2026$2,200.00"]);
    expect(within(card).getByRole("link", { name: "Open Wealth" }).getAttribute("href")).toBe("/wealth");
  });

  it("shows GitHub Trending's card at its foot: what it is until the person turns it on, opening its page", async () => {
    start(sessionWith(), withNumbers());
    const github = await screen.findByTestId("github-card");
    expect(within(github).getByRole("heading", { level: 2, name: "GitHub Trending" })).toBeTruthy();
    expect(await within(github).findByText("New repositories on GitHub with the most stars, by day, week and month.")).toBeTruthy();
    expect(within(github).getByRole("link", { name: "Open GitHub Trending" }).getAttribute("href")).toBe("/github");
    // At the foot: after every card of the person's numbers.
    for (const card of [screen.getByTestId("wealth-card"), screen.getByTestId("week-card")]) {
      expect(card.compareDocumentPosition(github) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("shows the first five of the person's own range of GitHub Trending, when they were fetched, and opens its page", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const server = start(sessionWith(), firstVisit("2026-12-02"), SAMS_GITHUB);
    const card = await screen.findByTestId("github-card");
    const list = await within(card).findByRole("list", { name: "Past month" });
    expect(within(list).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["sample-org/repo-1", "https://github.com/sample-org/repo-1"],
      ["sample-org/repo-2", "https://github.com/sample-org/repo-2"],
      ["sample-org/repo-3", "https://github.com/sample-org/repo-3"],
      ["sample-org/repo-4", "https://github.com/sample-org/repo-4"],
      ["sample-org/repo-5", "https://github.com/sample-org/repo-5"],
    ]);
    // Stars in few characters, and whole for screen readers.
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toBe("1sample-org/repo-112K12,000 stars");
    expect(within(card).getByText("Updated 12 min ago")).toBeTruthy();
    // Nothing was due: no run was asked for.
    expect(server.requests.filter((request) => request.startsWith("POST"))).toEqual([]);
  });

  it("asks for a run once when one is due, and says the last one failed, from when the lists are", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const failed: Github = { ...SAMS_GITHUB, run: { ...SAMS_GITHUB.run, startedAt: "2026-12-02T10:30:00.000Z", failedAt: "2026-12-02T10:31:00.000Z", due: true } };
    const server = start(sessionWith(), firstVisit("2026-12-02"), failed);
    const card = await screen.findByTestId("github-card");
    expect(await within(card).findByText("Couldn't reach GitHub at 10:31. Showing results from 11:48.")).toBeTruthy();
    await waitFor(() => expect(server.requests.filter((request) => request.startsWith("POST"))).toEqual([`POST /api/spaces/${PERSONAL}/github/run`]));
    // Read again after asking; still due by what was read, it does not ask a second time.
    await waitFor(() => expect(server.requests.filter((request) => request === `GET /api/spaces/${PERSONAL}/github`).length).toBeGreaterThan(1));
    expect(server.requests.filter((request) => request.startsWith("POST"))).toHaveLength(1);
  });

  it("speaks the reader's language", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
    start(sessionWith({ locale: "zh", timeZone: "Asia/Shanghai" }), withNumbers());
    expect(await screen.findByRole("heading", { level: 1, name: "今天" })).toBeTruthy();
    expect(screen.getByText("12月3日 星期四")).toBeTruthy();
    expect(screen.getByRole("link", { name: "问问" })).toBeTruthy();
    const waiting = await region("还没记录");
    const sleep = tileIn(waiting, SLEEP)!;
    expect(within(sleep).getByRole("button", { name: "记录睡眠" })).toBeTruthy();
    expect(within(sleep).getByText("今天还没记录")).toBeTruthy();
    expect(within(sleep).getByText("连续 5 天")).toBeTruthy();
    expect(within(sleep).getByText("目标每天 8 小时")).toBeTruthy();
    expect(within(tileIn(waiting, WEIGHT)!).getByText("上次 70.4 千克")).toBeTruthy();
    // What the person typed stays as they typed it.
    expect(within(tileIn(waiting, WATER)!).getByRole("button", { name: "给Cups of water加 1" })).toBeTruthy();
    const logged = await region("今天已记录");
    expect(within(tileIn(logged, STEPS)!).getByText("本周 30,000 步，目标 70,000 步")).toBeTruthy();
    expect(within(tileIn(logged, STEPS)!).getByText("连续 2 周")).toBeTruthy();
    expect(screen.getByRole("link", { name: "全部趋势" })).toBeTruthy();
    const week = screen.getByTestId("week-card");
    expect(within(week).getByRole("heading", { level: 2, name: "本周" })).toBeTruthy();
    expect(within(week).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "睡眠：每晚 8.2 小时，比上周多 0.4 小时3 天中有 3 天达标",
      "步数：每天 7,500 步",
    ]);
  });

  it("speaks the reader's language on Net worth and GitHub Trending's card", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    start(sessionWith({ locale: "zh" }), { ...firstVisit("2026-12-02"), wealth: SAMS_WEALTH }, SAMS_GITHUB);
    expect(await screen.findByRole("heading", { level: 2, name: "开始记录" })).toBeTruthy();
    const github = await screen.findByTestId("github-card");
    expect(within(github).getByRole("heading", { level: 2, name: "GitHub 热门" })).toBeTruthy();
    expect(await within(github).findByRole("list", { name: "近 30 天" })).toBeTruthy();
    expect(within(github).getByText("12 分钟前更新")).toBeTruthy();
    expect(within(github).getAllByRole("listitem")[0]?.textContent).toBe("1sample-org/repo-11.2万12,000 星");
    expect(within(github).getByRole("link", { name: "打开 GitHub 热门" })).toBeTruthy();
    const card = await screen.findByTestId("wealth-card");
    expect(within(card).getByRole("heading", { level: 2, name: "净资产" })).toBeTruthy();
    expect(within(card).getByText("≈ US$2,200.00（汇率 7.2）")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "打开财富" })).toBeTruthy();
  });

  it("starts tracking in Chinese", async () => {
    start(sessionWith({ locale: "zh" }), firstVisit("2026-12-02"));
    const card = await screen.findByTestId("start-card");
    expect(within(card).getByRole("heading", { level: 2, name: "开始记录" })).toBeTruthy();
    expect(within(card).getByText("只有你能看到自己的数据，除非你把某项放到排行榜上。")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "睡眠" }));
    expect(await screen.findByText("已添加睡眠。")).toBeTruthy();
  });
});
