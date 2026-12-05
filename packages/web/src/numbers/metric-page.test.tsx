/**
 * A metric's page (`/trends/:spaceId/:metricId`, docs/quantified.md,
 * "Pages", step 10), drawn whole against a stand-in for the server: Week,
 * Month, Year and All, each reading its span; the chart with its target's
 * band; Average, On target, Current streak and Best streak; a year of dots;
 * the span's entries with Change and Delete; "Ask about this", which opens
 * the chat with a question in its box; its settings, archiving and
 * deleting it with its history. Spending's page: a month by category
 * against its budgets, earlier months too, and its entries, whose amount
 * and currency change together; a group's, for a member who is not its
 * owner; an account's, which is Wealth's. In English and in Chinese.
 */
import type { DayValues, Entry, Metric, MonthFlow, Session, Wealth } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";
import { ALL_FROM, periodStarts, spanAsked } from "./metric-page";

const PERSONAL = "space-personal";
const FAMILY = "space-family";
const SAM = { id: "u1", name: "Sam Example" };
const LIN = { id: "u2", name: "Lin Example" };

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

const SLEEP = metricOf("k-sleep00001", "sleep", { target: 480, color: "purple" });
const STEPS = metricOf("k-steps00001", "steps", { target: 70_000, targetPer: "week", color: "green", position: 1 });
const SPENDING = metricOf("k-spend00001", "spending", { better: "lower", position: 2 });
const CHECKING = metricOf("k-check00001", "balance", { name: "Everyday checking", daily: "last", currency: "USD", account: "checking", position: 3 });
const GROCERIES = metricOf("k-groce00001", "spending", { name: "Family groceries", better: "lower" });
const INCOME = metricOf("k-incom00001", "income", { better: "higher", position: 4 });

/** What a metric's settings say under its level: a conversation keeps what was said in it. */
const KEPT =
  "A conversation keeps what was said in it. Its numbers are sent to the model's service again with each later message there, even after this is changed or the metric deleted, until that conversation is deleted in the chat.";

/** Sam's today: 2 December 2026, a Wednesday, in UTC. */
const TODAY = "2026-12-02";

const period = (start: string, value: number, met: boolean | null) => ({ start, value, mean: value, days: 1, met, daysMet: met === null ? null : met ? 1 : 0 });

function days(by: DayValues["by"], from: string, to: string, periods: DayValues["periods"], rest: Partial<DayValues> = {}): DayValues {
  return { by, from, to, periods, summary: { average: null, days: 0, daysMet: null }, streak: { per: "day", current: 0, best: 0 }, ...rest };
}

/** Sleep over the month: three nights of four on target, two running; five at best. */
const SLEEP_MONTH = days(
  "day",
  "2026-11-03",
  TODAY,
  [period("2026-11-29", 500, true), period("2026-11-30", 470, false), period("2026-12-01", 490, true), period("2026-12-02", 485, true)],
  { summary: { average: 486.25, days: 4, daysMet: 3 }, streak: { per: "day", current: 2, best: 5 } },
);

function entryOf(id: string, metric: Metric, day: string, value: number, rest: Partial<Entry> = {}): Entry {
  return {
    id,
    metricId: metric.id,
    day,
    at: null,
    value,
    currency: null,
    tag: null,
    note: null,
    source: "hand",
    createdBy: SAM.id,
    createdAt: `${day}T08:00:00.000Z`,
    updatedAt: `${day}T08:00:00.000Z`,
    ...rest,
  };
}

const usd = (amount: number) => ({ byCurrency: [{ currency: "USD" as const, amount }], sum: { currency: "USD" as const, amount, approximate: false } });

/** Spending's month: food against its budget of $300, transport with none. */
function spendingFlow(metric: Metric): MonthFlow {
  return {
    metric,
    total: usd(12000),
    categories: [
      { category: "food", spent: usd(8000), budget: { category: "food", amount: 30000, currency: "USD" } },
      { category: "transport", spent: usd(4000), budget: null },
    ],
    budgets: { limit: usd(30000), spent: usd(8000) },
    outside: usd(4000),
  };
}

function wealthOf(month: { from: string; to: string }, flows: MonthFlow[]): Wealth {
  return { today: TODAY, rate: 7.2, accounts: [], byCurrency: [], worth: null, line: null, notices: [], month: { ...month, flows } };
}

const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };
const NOVEMBER = { from: "2026-11-01", to: "2026-11-30" };

function sessionWith(user: Partial<Session["user"]> = {}): Session {
  const me: Session["user"] = {
    id: SAM.id,
    email: "sam@example.com",
    name: SAM.name,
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
      { id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ ...SAM, role: "owner" }] },
      {
        id: FAMILY,
        kind: "group",
        name: "Family",
        role: "member",
        assistant: "none",
        members: [
          { ...LIN, role: "owner" },
          { ...SAM, role: "member" },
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
 * Stands in for the server: answers what each test sets for a path, keeps
 * the entries and metrics it changes and deletes, and says what was sent.
 */
class Server {
  readonly requests: string[] = [];
  readonly sent: string[] = [];
  /** Answers to reads, by path with its query. */
  readonly answers = new Map<string, unknown>();
  metrics: Record<string, Metric[]> = { [PERSONAL]: [SLEEP, STEPS, SPENDING, CHECKING], [FAMILY]: [GROCERIES] };
  entries: Entry[] = [];
  /** How many changes to a metric are turned down before one is made. */
  refuseMetrics = 0;

  constructor(readonly session: Session) {}

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? "GET";
    const path = String(input);
    this.requests.push(`${method} ${path}`);
    if (method !== "GET") this.sent.push(`${method} ${path}${init.body ? ` ${String(init.body)}` : ""}`);
    if (path === "/api/session") return json(this.session);
    const space = /^\/api\/spaces\/([^/]+)\/(.*)$/.exec(path);
    if (!space) return json({ error: { code: "not_found", message: "No such route." } }, 404);
    const [, spaceId = "", rest = ""] = space;
    if (method === "GET" && rest === "metrics") return json({ metrics: this.metrics[spaceId] ?? [] });
    const listed = /^metrics\/([^/]+)\/entries\?from=([^&]+)&to=(.+)$/.exec(rest);
    if (method === "GET" && listed) {
      const [, metricId, from = "", to = ""] = listed;
      const entries = this.entries.filter((entry) => entry.metricId === metricId && entry.day >= from && entry.day <= to);
      return json({ entries: entries.sort((a, b) => (a.day < b.day ? 1 : -1)) });
    }
    if (method === "GET") {
      const answer = this.answers.get(path);
      return answer === undefined ? json({ error: { code: "not_found", message: "No such route." } }, 404) : json(answer);
    }
    const entry = /^entries\/([^/]+)$/.exec(rest);
    if (entry && method === "PATCH") {
      const patch = JSON.parse(String(init.body)) as Partial<Entry>;
      this.entries = this.entries.map((kept) => (kept.id === entry[1] ? { ...kept, ...patch } : kept));
      return json(this.entries.find((kept) => kept.id === entry[1]));
    }
    if (entry && method === "DELETE") {
      this.entries = this.entries.filter((kept) => kept.id !== entry[1]);
      return new Response(null, { status: 204 });
    }
    const metric = /^metrics\/([^/]+)$/.exec(rest);
    if (metric && method === "PATCH" && this.refuseMetrics > 0) {
      this.refuseMetrics -= 1;
      return json({ error: { code: "internal", message: "Sample failure" } }, 500);
    }
    if (metric && method === "PATCH") {
      const patch = JSON.parse(String(init.body)) as { archived?: boolean; model?: Metric["model"] };
      this.metrics[spaceId] = (this.metrics[spaceId] ?? []).map((kept) =>
        kept.id !== metric[1]
          ? kept
          : {
              ...kept,
              model: patch.model ?? kept.model,
              archivedAt: patch.archived === undefined ? kept.archivedAt : patch.archived ? "2026-12-02T12:00:00.000Z" : null,
            },
      );
      return json(this.metrics[spaceId]?.find((kept) => kept.id === metric[1]));
    }
    if (metric && method === "DELETE") {
      this.metrics[spaceId] = (this.metrics[spaceId] ?? []).filter((kept) => kept.id !== metric[1]);
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: "not_found", message: "No such route." } }, 404);
  };

  /** Answers a metric's days over a span. */
  days(spaceId: string, metric: Metric, answer: DayValues) {
    this.answers.set(`/api/spaces/${spaceId}/metrics/${metric.id}/days?from=${answer.from === "1900-01-01" ? ALL_FROM : answer.from}&to=${TODAY}&by=${answer.by}`, answer);
  }
}

function start(path: string, session: Session = sessionWith(), prepare: (server: Server) => void = () => {}): Server {
  const server = new Server(session);
  prepare(server);
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={[path]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
  return server;
}

/** Sleep's answers: the month, the year of dots, and its two latest entries. */
function sleepServer(server: Server) {
  server.days(PERSONAL, SLEEP, SLEEP_MONTH);
  server.days(PERSONAL, SLEEP, days("day", "2025-12-03", TODAY, SLEEP_MONTH.periods));
  server.entries = [entryOf("e-0000000001", SLEEP, "2026-12-02", 480), entryOf("e-0000000002", SLEEP, "2026-12-01", 490, { note: "Late dinner" })];
}

/** The stats as a list of their names and values. */
async function stats(): Promise<string[]> {
  const list = await screen.findByTestId("metric-stats");
  return within(list)
    .getAllByRole("term")
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
});

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the spans of a metric's page", () => {
  it("read a week and a month by day, a year by week and all of it by month, to the person's today", () => {
    expect(spanAsked("week", TODAY)).toEqual({ from: "2026-11-26", to: TODAY, by: "day" });
    expect(spanAsked("month", TODAY)).toEqual({ from: "2026-11-03", to: TODAY, by: "day" });
    expect(spanAsked("year", TODAY)).toEqual({ from: "2025-12-03", to: TODAY, by: "week" });
    expect(spanAsked("all", TODAY)).toEqual({ from: ALL_FROM, to: TODAY, by: "month" });
  });

  it("count every period's first day, with or without a value", () => {
    expect(periodStarts("2026-11-29", "2026-12-02", "day")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(periodStarts("2026-11-16", "2026-12-06", "week")).toEqual(["2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(periodStarts("2026-10-01", "2026-12-31", "month")).toEqual(["2026-10-01", "2026-11-01", "2026-12-01"]);
    // Across a year's end, and from a day inside the first month.
    expect(periodStarts("2025-11-15", "2026-01-31", "month")).toEqual(["2025-11-01", "2025-12-01", "2026-01-01"]);
  });
});

describe("a metric's page", () => {
  it("shows a month first: bars by day with the target's band, the stats, a year of dots and the month's entries", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    expect(await screen.findByRole("heading", { level: 1, name: "Sleep" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Trends" }).getAttribute("href")).toBe("/trends");
    const spans = screen.getByRole("group", { name: "Period" });
    expect(within(spans).getAllByRole("button").map((button) => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([
      ["Week", "false"],
      ["Month", "true"],
      ["Year", "false"],
      ["All", "false"],
    ]);

    const chart = await screen.findByTestId("metric-chart");
    const image = await within(chart).findByRole("img", { name: "Sleep from Nov 3, 2026 to Dec 2, 2026" });
    expect(image.closest("figure")?.dataset.chart).toBe("bars");
    // The band of 8 hours a night or more.
    expect(image.querySelector("[data-target]")).toBeTruthy();
    expect(await stats()).toEqual(["Average: 8.1 h", "On target: 3 of 4 days", "Current streak: 2 days", "Best streak: 5 days"]);

    const year = screen.getByTestId("metric-year");
    expect(await within(year).findByRole("img", { name: "Days of Sleep from Dec 3, 2025 to Dec 2, 2026" })).toBeTruthy();

    const entries = screen.getByTestId("metric-entries");
    expect((await within(entries).findByRole("heading", { level: 2, name: /^Entries/ })).textContent).toBe("Entries (2)");
    expect(within(entries).getByRole("button", { name: "Change the entry of Dec 2, 2026" })).toBeTruthy();
    expect(within(entries).getByRole("button", { name: "Delete the entry of Dec 1, 2026" })).toBeTruthy();
    expect(within(entries).getByText("Late dinner")).toBeTruthy();

    // The month by day, a year of days, and the month's entries to tomorrow, the latest day an entry may be on.
    expect(server.requests.filter((request) => request.includes(SLEEP.id)).sort()).toEqual(
      [
        `GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/days?from=2025-12-03&to=${TODAY}&by=day`,
        `GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/days?from=2026-11-03&to=${TODAY}&by=day`,
        `GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/entries?from=2026-11-03&to=2026-12-03`,
      ].sort(),
    );
    // No "Show on a leaderboard…" (step 14).
    expect(screen.queryByText(/leaderboard…/)).toBeNull();
  });

  it("reads a week, a year by week and all of it by month", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), (server) => {
      sleepServer(server);
      server.days(PERSONAL, SLEEP, days("day", "2026-11-26", TODAY, SLEEP_MONTH.periods, { summary: { average: 486.25, days: 4, daysMet: 3 } }));
      // Grown to whole weeks, Monday to Sunday.
      server.days(PERSONAL, SLEEP, {
        ...days("week", "2025-12-01", "2026-12-06", [period("2026-11-23", 3390, null), period("2026-11-30", 1445, null)]),
        from: "2025-12-03",
      });
      server.days(PERSONAL, SLEEP, {
        ...days("month", "1900-01-01", "2026-12-31", [period("2026-10-01", 14000, null), period("2026-12-01", 975, null)]),
        from: ALL_FROM,
      });
    });
    await screen.findByRole("img", { name: "Sleep from Nov 3, 2026 to Dec 2, 2026" });

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(await screen.findByRole("img", { name: "Sleep from Nov 26, 2026 to Dec 2, 2026" })).toBeTruthy();
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/entries?from=2026-11-26&to=2026-12-03`);

    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    expect(await screen.findByRole("img", { name: "Sleep by week from Dec 3, 2025 to Dec 6, 2026" })).toBeTruthy();
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/days?from=2025-12-03&to=${TODAY}&by=week`);

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    // From the first month with a value, every month to this one, a bar or none.
    const all = await screen.findByRole("img", { name: "Sleep by month from Oct 1, 2026 to Dec 31, 2026" });
    const table = within(all.closest("figure") as HTMLElement).getByRole("table");
    expect(within(table).getAllByRole("row").map((row) => row.textContent)).toEqual(["MonthSleep", "October 2026233.33 h", "December 202616.25 h"]);
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/days?from=${ALL_FROM}&to=${TODAY}&by=month`);
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics/${SLEEP.id}/entries?from=${ALL_FROM}&to=2026-12-03`);
  });

  it("ends a line of weeks at the last week's first day, which its label names", async () => {
    const WEIGHT = metricOf("k-weight0001", "weight", { daily: "last", better: "neither", position: 4 });
    start(`/trends/${PERSONAL}/${WEIGHT.id}`, sessionWith(), (server) => {
      server.metrics[PERSONAL] = [...(server.metrics[PERSONAL] ?? []), WEIGHT];
      server.days(PERSONAL, WEIGHT, days("day", "2026-11-03", TODAY, [period("2026-11-20", 71.2, null), period("2026-12-01", 70.6, null)]));
      // Asked from a Thursday, grown to whole weeks, Monday to Sunday, as the server does.
      server.answers.set(
        `/api/spaces/${PERSONAL}/metrics/${WEIGHT.id}/days?from=2025-12-03&to=${TODAY}&by=week`,
        days("week", "2025-12-01", "2026-12-06", [period("2025-12-01", 72, null), period("2026-11-23", 71.2, null), period("2026-11-30", 70.6, null)]),
      );
    });
    await screen.findByRole("img", { name: "Weight from Nov 3, 2026 to Dec 2, 2026" });

    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    const image = await screen.findByRole("img", { name: "Weight by week from Dec 1, 2025 to Dec 6, 2026" });
    // Under the line, the first week and the last, by the days they start on: no week starts on Sunday, December 6.
    const ends = (image.closest("figure") as HTMLElement).querySelector("div[aria-hidden='true']");
    expect([...(ends?.children ?? [])].map((end) => end.textContent)).toEqual(["Week of Dec 1", "Week of Nov 30"]);
    // The line runs from one edge to the other: its last point, the week of November 30, is at the right edge.
    const line = image.querySelector("[data-color] path:not([data-dots])");
    expect(line?.getAttribute("d")).toMatch(/^M0\.0 [\d.]+ .* L600\.0 [\d.]+$/);
  });

  it("counts the weeks on target of a target per week, and its streak in weeks", async () => {
    const server = start(`/trends/${PERSONAL}/${STEPS.id}`, sessionWith(), (server) => {
      server.days(PERSONAL, STEPS, days("day", "2026-11-03", TODAY, [period("2026-12-01", 9000, null)], { summary: { average: 9000, days: 1, daysMet: null }, streak: { per: "week", current: 2, best: 3 } }));
      // This week, to Sunday, has not met its target yet, as the server says of it (`met` false): it is not missed till it ends.
      server.days(PERSONAL, STEPS, {
        ...days("week", "2026-11-02", "2026-12-06", [period("2026-11-09", 72000, true), period("2026-11-16", 50000, false), period("2026-11-23", 71000, true), period("2026-11-30", 9000, false)]),
        from: "2026-11-03",
      });
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Steps" })).toBeTruthy();
    // The bars are by day, and the target is per week: no band.
    const image = await screen.findByRole("img", { name: "Steps from Nov 3, 2026 to Dec 2, 2026" });
    expect(image.querySelector("[data-target]")).toBeNull();
    await waitFor(async () => expect(await stats()).toEqual(["Average: 9,000 steps", "On target: 2 of 3 weeks", "Current streak: 2 weeks", "Best streak: 3 weeks"]));
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics/${STEPS.id}/days?from=2026-11-03&to=${TODAY}&by=week`);
  });

  it("counts the month it is in once it has met its target, and not as missed before", async () => {
    const STUDY = metricOf("k-study00001", "study", { target: 1200, targetPer: "month", position: 4 });
    const month = (met: boolean) => ({
      ...days("month", "2026-11-01", "2026-12-31", [period("2026-11-01", 1000, false), period("2026-12-01", met ? 1300 : 300, met)]),
      from: "2026-11-03",
    });
    const server = start(`/trends/${PERSONAL}/${STUDY.id}`, sessionWith(), (server) => {
      server.metrics[PERSONAL] = [...(server.metrics[PERSONAL] ?? []), STUDY];
      server.days(PERSONAL, STUDY, days("day", "2026-11-03", TODAY, [period("2026-11-20", 1000, null), period("2026-12-01", 300, null)], { summary: { average: 650, days: 2, daysMet: null }, streak: { per: "month", current: 0, best: 0 } }));
      server.days(PERSONAL, STUDY, month(false));
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Study" })).toBeTruthy();
    // December, still going on, has not met its target yet: November alone is counted.
    await waitFor(async () => expect((await stats())[1]).toBe("On target: 0 of 1 month"));
    // Met, it counts.
    server.days(PERSONAL, STUDY, month(true));
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    await waitFor(async () => expect((await stats())[1]).toBe("On target: 1 of 2 months"));
  });

  it("does not say a target set where neither way is better is none", async () => {
    const WEIGHT = metricOf("k-weight0001", "weight", { daily: "last", better: "neither", target: 70, position: 4 });
    start(`/trends/${PERSONAL}/${WEIGHT.id}`, sessionWith(), (server) => {
      server.metrics[PERSONAL] = [...(server.metrics[PERSONAL] ?? []), WEIGHT];
      server.days(PERSONAL, WEIGHT, days("day", "2026-11-03", TODAY, [period("2026-11-20", 71.2, null), period("2026-12-01", 70.6, null)], { summary: { average: 70.9, days: 2, daysMet: null } }));
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Weight" })).toBeTruthy();
    // Its dashed line is on the chart, and Today's tile says "Target 70 kg a day": it has one, which nothing meets or misses.
    await waitFor(async () => expect((await stats())[1]).toBe("On target: Neither way is better"));
  });

  it("says None yet of a span that holds nothing, not none of none", async () => {
    start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), (server) => {
      // A target per day: the server counts the days met of no days, 0.
      server.days(PERSONAL, SLEEP, days("day", "2026-11-03", TODAY, [], { summary: { average: null, days: 0, daysMet: 0 } }));
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Sleep" })).toBeTruthy();
    await waitFor(async () => expect(await stats()).toEqual(["Average: None yet", "On target: None yet", "Current streak: 0 days", "Best streak: 0 days"]));
  });

  it("changes an entry's value and its day, and deletes one", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    const entries = await screen.findByTestId("metric-entries");

    fireEvent.click(await within(entries).findByRole("button", { name: "Change the entry of Dec 2, 2026" }));
    let dialog = await screen.findByRole("dialog", { name: "Change the entry" });
    const hours = within(dialog).getByLabelText("Hours") as HTMLInputElement;
    expect(hours.value).toBe("8");
    fireEvent.change(hours, { target: { value: "7.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual([`PATCH /api/spaces/${PERSONAL}/entries/e-0000000001 {"value":450}`]);
    expect(await within(entries).findByText("Saved.")).toBeTruthy();
    expect(await within(entries).findByText("7.5 h")).toBeTruthy();

    // A day no later than tomorrow, as a log's.
    fireEvent.click(within(entries).getByRole("button", { name: "Change the entry of Dec 1, 2026" }));
    dialog = await screen.findByRole("dialog", { name: "Change the entry" });
    const date = within(dialog).getByLabelText("Date") as HTMLInputElement;
    fireEvent.change(date, { target: { value: "2026-12-04" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText("A day can be logged up to tomorrow.")).toBeTruthy();
    expect(server.sent).toHaveLength(1);
    fireEvent.change(date, { target: { value: "2026-11-30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(server.sent).toHaveLength(2));
    expect(server.sent[1]).toBe(`PATCH /api/spaces/${PERSONAL}/entries/e-0000000002 {"day":"2026-11-30"}`);

    fireEvent.click(await within(entries).findByRole("button", { name: "Delete the entry of Dec 2, 2026" }));
    expect(await within(entries).findByText("Deleted.")).toBeTruthy();
    expect(server.sent[2]).toBe(`DELETE /api/spaces/${PERSONAL}/entries/e-0000000001`);
    // Its row is gone, and the focus is on the list's heading.
    const heading = within(entries).getByRole("heading", { level: 2, name: /^Entries/ });
    await waitFor(() => expect(heading.textContent).toBe("Entries (1)"));
    expect(document.activeElement).toBe(heading);
  });

  it("says what came of each change to an entry, also the same words twice, which a live region speaks only when they change", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    const entries = await screen.findByTestId("metric-entries");
    await within(entries).findByRole("button", { name: "Change the entry of Dec 2, 2026" });
    const status = within(entries).getByRole("status");
    for (const date of ["Dec 2, 2026", "Dec 1, 2026"]) {
      fireEvent.click(within(entries).getByRole("button", { name: `Change the entry of ${date}` }));
      const dialog = await screen.findByRole("dialog", { name: "Change the entry" });
      expect(status.textContent).toBe("");
      fireEvent.change(within(dialog).getByLabelText("Hours"), { target: { value: "7.5" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(status.textContent).toBe("Saved."));
    }
    for (const date of ["Dec 2, 2026", "Dec 1, 2026"]) {
      const remove = within(entries).getByRole("button", { name: `Delete the entry of ${date}` });
      await waitFor(() => expect(remove.hasAttribute("disabled")).toBe(false));
      fireEvent.click(remove);
      expect(status.textContent).toBe("");
      await waitFor(() => expect(status.textContent).toBe("Deleted."));
    }
    expect(server.sent).toEqual([
      `PATCH /api/spaces/${PERSONAL}/entries/e-0000000001 {"value":450}`,
      `PATCH /api/spaces/${PERSONAL}/entries/e-0000000002 {"value":450}`,
      `DELETE /api/spaces/${PERSONAL}/entries/e-0000000001`,
      `DELETE /api/spaces/${PERSONAL}/entries/e-0000000002`,
    ]);
  });

  it("archives a metric, and deletes it with its history, back to Trends", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    const settings = await screen.findByTestId("metric-settings");
    fireEvent.click(within(settings).getByRole("button", { name: "Archive" }));
    expect(await within(settings).findByText("Archived.")).toBeTruthy();
    expect(server.sent).toEqual([`PATCH /api/spaces/${PERSONAL}/metrics/${SLEEP.id} {"archived":true}`]);
    expect(await within(settings).findByRole("button", { name: "Unarchive" })).toBeTruthy();
    expect(screen.getAllByText("Archived: it is off Today, and its history is kept.").length).toBeGreaterThan(0);

    fireEvent.click(within(settings).getByRole("button", { name: "Delete with its history" }));
    expect(within(settings).getByText("Delete Sleep and everything logged in it? This cannot be undone.")).toBeTruthy();
    fireEvent.click(within(settings).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Trends" })).toBeTruthy();
    expect(server.sent[1]).toBe(`DELETE /api/spaces/${PERSONAL}/metrics/${SLEEP.id} {"confirm":"sleep"}`);
  });

  it("says an archiving turned down each time, also twice in a row", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    server.refuseMetrics = 2;
    const settings = await screen.findByTestId("metric-settings");
    const archive = within(settings).getByRole("button", { name: "Archive" });
    fireEvent.click(archive);
    const status = await within(settings).findByText("That change was not made. The page now shows what is saved.");
    await waitFor(() => expect(archive.hasAttribute("disabled")).toBe(false));
    fireEvent.click(archive);
    expect(status.textContent).toBe("");
    await waitFor(() => expect(status.textContent).toBe("That change was not made. The page now shows what is saved."));
    expect(server.sent).toEqual([
      `PATCH /api/spaces/${PERSONAL}/metrics/${SLEEP.id} {"archived":true}`,
      `PATCH /api/spaces/${PERSONAL}/metrics/${SLEEP.id} {"archived":true}`,
    ]);
  });

  it("sets what the person's own model may do with a metric, and says what a conversation keeps", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    const settings = await screen.findByTestId("metric-settings");
    const level = within(settings).getByLabelText("Your model") as HTMLSelectElement;
    // Every metric starts at "Log only": its person's model may log it, and reads none of it.
    expect(level.value).toBe("log");
    expect([...level.options].map((option) => option.textContent)).toEqual(["Hidden", "Log only", "Log and read"]);
    expect(level.getAttribute("aria-describedby")).toBe(within(settings).getByText("What your own model may do with it in the chat.").id);
    expect(within(settings).getByText(KEPT)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ask about this" })).toBeTruthy();

    fireEvent.change(level, { target: { value: "read" } });
    fireEvent.click(within(settings).getByRole("button", { name: "Save changes" }));
    expect(await within(settings).findByText("Saved.")).toBeTruthy();
    expect(server.sent).toEqual([
      `PATCH /api/spaces/${PERSONAL}/metrics/${SLEEP.id} {"name":null,"target":480,"targetPer":"day","better":"higher","color":"purple","model":"read"}`,
    ]);
    expect(level.value).toBe("read");
    expect(screen.getByRole("link", { name: "Ask about this" })).toBeTruthy();

    // Hidden from the model, there is nothing to ask it about.
    fireEvent.change(level, { target: { value: "hidden" } });
    fireEvent.click(within(settings).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Ask about this" })).toBeNull());
    expect(server.sent[1]).toBe(
      `PATCH /api/spaces/${PERSONAL}/metrics/${SLEEP.id} {"name":null,"target":480,"targetPer":"day","better":"higher","color":"purple","model":"hidden"}`,
    );
    expect(level.value).toBe("hidden");
  });

  it("shows the level a metric was saved at", async () => {
    start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), (server) => {
      sleepServer(server);
      server.metrics[PERSONAL] = [{ ...SLEEP, model: "read" }];
    });
    const settings = await screen.findByTestId("metric-settings");
    expect((within(settings).getByLabelText("Your model") as HTMLSelectElement).value).toBe("read");
  });

  it("says a metric is gone when it is not there", async () => {
    start(`/trends/${PERSONAL}/k-missing0001`);
    expect(await screen.findByText("This metric is gone, or you cannot see it.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Trends" }).getAttribute("href")).toBe("/trends");
  });

  it("sends an account to Wealth", async () => {
    start(`/trends/${PERSONAL}/${CHECKING.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Everyday checking" })).toBeTruthy();
    expect(screen.getByText("An account's balances are kept on Wealth.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Wealth" }).getAttribute("href")).toBe("/wealth");
  });
});

describe("\"Ask about this\"", () => {
  /** Whether `later` comes after `earlier` on the page. */
  const follows = (earlier: Element, later: Element) => (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const chatBox = async () => (await screen.findByRole("textbox", { name: "Message your model" })) as HTMLTextAreaElement;

  it("opens the chat in the metric's space with a question about it in the box, unsent", async () => {
    const server = start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), sleepServer);
    const ask = await screen.findByRole("link", { name: "Ask about this" });
    // The space is in the address; the question is not: it is handed over beside it.
    expect(ask.getAttribute("href")).toBe(`/chat?space=${PERSONAL}`);
    // After the entries and before the settings.
    expect(follows(screen.getByTestId("metric-entries"), ask)).toBe(true);
    expect(follows(ask, screen.getByTestId("metric-settings"))).toBe(true);

    fireEvent.click(ask);
    const box = await chatBox();
    await waitFor(() => expect(box.value).toBe("How was my Sleep this week?"));
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/chats`);
    // Nothing is said to anyone's model until the person sends it.
    expect(server.sent).toEqual([]);
  });

  it("asks in the reader's language, of a metric by the name its person gave it", async () => {
    const water = metricOf("k-water00001", "own", { name: "Water", unit: "glasses", model: "read" });
    start(`/trends/${PERSONAL}/${water.id}`, sessionWith({ locale: "zh" }), (server) => {
      server.metrics[PERSONAL] = [water];
    });
    fireEvent.click(await screen.findByRole("link", { name: "问问这个" }));
    const box = (await screen.findByRole("textbox", { name: "给你的模型发消息" })) as HTMLTextAreaElement;
    // What the person typed is never translated.
    await waitFor(() => expect(box.value).toBe("我这一周的Water怎么样？"));
    cleanup();

    start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith({ locale: "zh" }), sleepServer);
    fireEvent.click(await screen.findByRole("link", { name: "问问这个" }));
    const next = (await screen.findByRole("textbox", { name: "给你的模型发消息" })) as HTMLTextAreaElement;
    await waitFor(() => expect(next.value).toBe("我这一周的睡眠怎么样？"));
  });

  it("is on Spending's page too, and on a group's for a member, in the group's chat", async () => {
    const server = start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), (server) => {
      server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m`, wealthOf(DECEMBER, [spendingFlow(SPENDING)]));
    });
    const ask = await screen.findByRole("link", { name: "Ask about this" });
    expect(follows(await screen.findByTestId("metric-entries"), ask)).toBe(true);
    expect(follows(ask, screen.getByTestId("metric-settings"))).toBe(true);
    fireEvent.click(ask);
    const box = await chatBox();
    await waitFor(() => expect(box.value).toBe("How was my Spending this week?"));
    expect(server.sent).toEqual([]);
    cleanup();

    const family = start(`/trends/${FAMILY}/${GROCERIES.id}`, sessionWith(), (server) => {
      server.answers.set(`/api/spaces/${FAMILY}/wealth?range=3m`, wealthOf(DECEMBER, [spendingFlow(GROCERIES)]));
    });
    const asks = await screen.findByRole("link", { name: "Ask about this" });
    expect(asks.getAttribute("href")).toBe(`/chat?space=${FAMILY}`);
    fireEvent.click(asks);
    const theirs = await chatBox();
    await waitFor(() => expect(theirs.value).toBe("How was my Family groceries this week?"));
    expect(family.requests).toContain(`GET /api/spaces/${FAMILY}/chats`);
  });

  it("is not offered for a metric its person hid from their model, an archived one or an account", async () => {
    start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), (server) => {
      sleepServer(server);
      server.metrics[PERSONAL] = [{ ...SLEEP, model: "hidden" }];
    });
    await screen.findByTestId("metric-settings");
    expect(screen.queryByRole("link", { name: "Ask about this" })).toBeNull();
    cleanup();

    start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith(), (server) => {
      sleepServer(server);
      server.metrics[PERSONAL] = [{ ...SLEEP, archivedAt: "2026-12-01T08:00:00.000Z" }];
    });
    expect((await screen.findAllByText("Archived: it is off Today, and its history is kept.")).length).toBeGreaterThan(0);
    await screen.findByTestId("metric-settings");
    expect(screen.queryByRole("link", { name: "Ask about this" })).toBeNull();
    cleanup();

    start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), (server) => {
      server.metrics[PERSONAL] = [{ ...SPENDING, model: "hidden" }];
      server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m`, wealthOf(DECEMBER, [spendingFlow(SPENDING)]));
    });
    await screen.findByTestId("metric-settings");
    expect(screen.queryByRole("link", { name: "Ask about this" })).toBeNull();
    cleanup();

    start(`/trends/${PERSONAL}/${CHECKING.id}`);
    expect(await screen.findByText("An account's balances are kept on Wealth.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ask about this" })).toBeNull();
  });
});

describe("Spending's page", () => {
  function spendingServer(server: Server) {
    server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m`, wealthOf(DECEMBER, [spendingFlow(SPENDING)]));
    server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m&month=2026-11`, wealthOf(NOVEMBER, [{ ...spendingFlow(SPENDING), total: usd(4000) }]));
    server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m&month=2026-12`, wealthOf(DECEMBER, [spendingFlow(SPENDING)]));
    server.entries = [
      entryOf("e-0000000011", SPENDING, "2026-12-01", 5000, { currency: "USD", tag: "food" }),
      entryOf("e-0000000012", SPENDING, "2026-11-20", 4000, { currency: "USD", tag: "transport" }),
    ];
  }

  it("shows the month by category against its budgets, and earlier months as budgets are now", async () => {
    const server = start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), spendingServer);
    expect(await screen.findByRole("heading", { level: 1, name: "Spending" })).toBeTruthy();
    const month = screen.getByTestId("metric-month");
    expect(await within(month).findByRole("heading", { level: 2, name: "December 2026" })).toBeTruthy();
    expect(within(month).getByText("$120.00")).toBeTruthy();
    const categories = within(month).getByRole("region", { name: "By category" });
    expect(within(categories).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Budget$80.00 of $300.00 · $220.00 left",
      "Food & dining$80.00 of $300.00 · $220.00 left",
      "TransportNo budget$40.00",
    ]);
    expect(within(month).queryByText("Budgets are shown as they are now: they keep no history.")).toBeNull();
    expect(within(month).getByRole("button", { name: "Next month" }).hasAttribute("disabled")).toBe(true);
    const entries = screen.getByTestId("metric-entries");
    const listed = await within(entries).findByRole("heading", { level: 2, name: /^Logged in/ });
    await waitFor(() => expect(listed.textContent).toBe("Logged in December 2026 (1)"));

    fireEvent.click(within(month).getByRole("button", { name: "Previous month" }));
    expect(await within(month).findByRole("heading", { level: 2, name: "November 2026" })).toBeTruthy();
    expect(within(month).getByText("Budgets are shown as they are now: they keep no history.")).toBeTruthy();
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/wealth?range=3m&month=2026-11`);
    await waitFor(() => expect(within(entries).getByRole("heading", { level: 2, name: /^Logged in/ }).textContent).toBe("Logged in November 2026 (1)"));
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics/${SPENDING.id}/entries?from=2026-11-01&to=2026-11-30`);

    fireEvent.click(within(month).getByRole("button", { name: "Next month" }));
    expect(await within(month).findByRole("heading", { level: 2, name: "December 2026" })).toBeTruthy();
    // Its settings are Wealth's own dialog.
    fireEvent.click(within(screen.getByTestId("metric-settings")).getByRole("button", { name: "Change Spending" }));
    expect(await screen.findByRole("dialog", { name: "Change Spending" })).toBeTruthy();
  });

  it("changes an entry's amount and its currency together", async () => {
    const server = start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), spendingServer);
    const entries = await screen.findByTestId("metric-entries");
    fireEvent.click(await within(entries).findByRole("button", { name: "Change the entry of Dec 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the entry" });
    expect((within(dialog).getByLabelText("Amount") as HTMLInputElement).value).toBe("50");
    expect((within(dialog).getByLabelText("Category") as HTMLSelectElement).value).toBe("food");
    // The currency alone: the amount goes with it.
    fireEvent.click(within(dialog).getByRole("button", { name: "Chinese yuan" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual([`PATCH /api/spaces/${PERSONAL}/entries/e-0000000011 {"value":5000,"currency":"CNY"}`]);
    expect(await within(entries).findByText("Saved.")).toBeTruthy();
    expect(await within(entries).findByText("CN¥50.00")).toBeTruthy();
  });

  it("sets what the person's own model may do with Spending, in its dialog", async () => {
    const server = start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), spendingServer);
    expect(await screen.findByRole("link", { name: "Ask about this" })).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("metric-settings")).getByRole("button", { name: "Change Spending" }));
    const dialog = await screen.findByRole("dialog", { name: "Change Spending" });
    const level = within(dialog).getByLabelText("Your model") as HTMLSelectElement;
    expect(level.value).toBe("log");
    expect([...level.options].map((option) => option.textContent)).toEqual(["Hidden", "Log only", "Log and read"]);
    expect(level.getAttribute("aria-describedby")).toBe(within(dialog).getByText("What your own model may do with it in the chat.").id);
    expect(within(dialog).getByText(KEPT)).toBeTruthy();

    fireEvent.change(level, { target: { value: "hidden" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual([`PATCH /api/spaces/${PERSONAL}/metrics/${SPENDING.id} {"name":null,"archived":false,"model":"hidden"}`]);
    // Hidden from the model, there is nothing to ask it about.
    await waitFor(() => expect(screen.queryByRole("link", { name: "Ask about this" })).toBeNull());
  });

  it("says what came of each change to a month's entry, also the same words twice", async () => {
    const server = start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), (kept) => {
      spendingServer(kept);
      kept.entries.push(entryOf("e-0000000013", SPENDING, "2026-12-02", 3000, { currency: "USD", tag: "food" }));
    });
    const entries = await screen.findByTestId("metric-entries");
    await within(entries).findByRole("button", { name: "Change the entry of Dec 2" });
    const status = within(entries).getByRole("status");
    for (const date of ["Dec 2", "Dec 1"]) {
      fireEvent.click(within(entries).getByRole("button", { name: `Change the entry of ${date}` }));
      const dialog = await screen.findByRole("dialog", { name: "Change the entry" });
      expect(status.textContent).toBe("");
      fireEvent.click(within(dialog).getByRole("button", { name: "Chinese yuan" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(status.textContent).toBe("Saved."));
    }
    for (const date of ["Dec 2", "Dec 1"]) {
      const remove = within(entries).getByRole("button", { name: `Delete the entry of ${date}` });
      await waitFor(() => expect(remove.hasAttribute("disabled")).toBe(false));
      fireEvent.click(remove);
      expect(status.textContent).toBe("");
      await waitFor(() => expect(status.textContent).toBe("Deleted."));
    }
    expect(server.sent).toHaveLength(4);

    // Its settings, saved twice, say so under the entries each time.
    for (const time of [1, 2]) {
      fireEvent.click(within(screen.getByTestId("metric-settings")).getByRole("button", { name: "Change Spending" }));
      const dialog = await screen.findByRole("dialog", { name: "Change Spending" });
      expect(status.textContent).toBe("");
      fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(status.textContent).toBe("Saved."));
      expect(server.sent).toHaveLength(4 + time);
    }
  });

  it("reads the month again once one of its entries is deleted, as Wealth does", async () => {
    const server = start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith(), spendingServer);
    const month = await screen.findByTestId("metric-month");
    expect(await within(month).findByText("$120.00")).toBeTruthy();
    // What the server says of December once its entry of Dec 1 is gone.
    server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m`, wealthOf(DECEMBER, [{ ...spendingFlow(SPENDING), total: usd(7000) }]));
    fireEvent.click(await within(screen.getByTestId("metric-entries")).findByRole("button", { name: "Delete the entry of Dec 1" }));
    expect(await within(month).findByText("$70.00")).toBeTruthy();
  });

  it.each([
    ["en", "Earned", "Salary"],
    ["zh", "收入", "工资"],
  ] as const)("says what an Income brought in over the month (%s)", async (locale, earned, salary) => {
    start(`/trends/${PERSONAL}/${INCOME.id}`, sessionWith({ locale }), (server) => {
      server.metrics[PERSONAL] = [...(server.metrics[PERSONAL] ?? []), INCOME];
      const flow: MonthFlow = { metric: INCOME, total: usd(500000), categories: [{ category: "salary", spent: usd(500000), budget: null }], budgets: null, outside: null };
      server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m`, wealthOf(DECEMBER, [flow]));
    });
    const month = await screen.findByTestId("metric-month");
    const term = await within(month).findByRole("term");
    expect(term.textContent).toBe(earned);
    expect(term.nextElementSibling?.textContent).toContain("5,000.00");
    expect(within(within(month).getByRole("region", { name: locale === "en" ? "By category" : "按类别" })).getByRole("listitem").textContent).toContain(salary);
  });

  it("lets a member of a group change only what they logged, and leads back to the group's Wealth", async () => {
    start(`/trends/${FAMILY}/${GROCERIES.id}`, sessionWith(), (server) => {
      server.answers.set(`/api/spaces/${FAMILY}/wealth?range=3m`, wealthOf(DECEMBER, [spendingFlow(GROCERIES)]));
      server.entries = [
        entryOf("e-0000000021", GROCERIES, "2026-12-02", 3000, { currency: "USD", tag: "groceries", createdBy: LIN.id }),
        entryOf("e-0000000022", GROCERIES, "2026-12-01", 2000, { currency: "USD", tag: "groceries" }),
      ];
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Family groceries" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Wealth" }).getAttribute("href")).toBe(`/wealth/${FAMILY}`);
    const entries = await screen.findByTestId("metric-entries");
    const lins = await waitFor(() => {
      const row = entries.querySelector<HTMLElement>('[data-entry="e-0000000021"]');
      if (!row) throw new Error("Not drawn yet");
      return row;
    });
    expect(within(lins).getByText("by Lin Example")).toBeTruthy();
    expect(within(lins).queryByRole("button")).toBeNull();
    const sams = entries.querySelector<HTMLElement>('[data-entry="e-0000000022"]')!;
    expect(within(sams).getByRole("button", { name: "Change the entry of Dec 1" })).toBeTruthy();
    // Its settings are its owners'.
    expect(screen.queryByTestId("metric-settings")).toBeNull();
  });
});

describe("a metric's page in Chinese", () => {
  it("speaks the reader's language", async () => {
    start(`/trends/${PERSONAL}/${SLEEP.id}`, sessionWith({ locale: "zh" }), sleepServer);
    expect(await screen.findByRole("heading", { level: 1, name: "睡眠" })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "时段" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["周", "月", "年", "全部"]);
    await waitFor(async () => expect(await stats()).toEqual(["平均: 8.1 小时", "达标: 4 天中 3 天", "当前连续: 2 天", "最长连续: 5 天"]));
    const entries = screen.getByTestId("metric-entries");
    expect(await within(entries).findByRole("button", { name: "修改 2026年12月2日 的记录" })).toBeTruthy();
    expect(within(entries).getAllByRole("button", { name: /^删除/ })).toHaveLength(2);
    expect(within(screen.getByTestId("metric-settings")).getByRole("button", { name: "归档" })).toBeTruthy();
    expect(within(screen.getByTestId("metric-settings")).getByRole("button", { name: "连同历史删除" })).toBeTruthy();
    const level = within(screen.getByTestId("metric-settings")).getByLabelText("你的模型") as HTMLSelectElement;
    expect([...level.options].map((option) => option.textContent)).toEqual(["隐藏", "仅记录", "记录和读取"]);
    expect(within(screen.getByTestId("metric-settings")).getByText("你自己的模型在对话中可以对它做什么。")).toBeTruthy();
    expect(within(screen.getByTestId("metric-settings")).getByText(/^对话会保留其中说过的内容。.*直到在对话中删除那个对话。$/)).toBeTruthy();
  });

  it("names Spending's categories and budget", async () => {
    start(`/trends/${PERSONAL}/${SPENDING.id}`, sessionWith({ locale: "zh" }), (server) => {
      server.answers.set(`/api/spaces/${PERSONAL}/wealth?range=3m`, wealthOf(DECEMBER, [spendingFlow(SPENDING)]));
    });
    const categories = await screen.findByRole("region", { name: "按类别" });
    expect(within(categories).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "预算已花 US$80.00，预算 US$300.00 · 还剩 US$220.00",
      "餐饮已花 US$80.00，预算 US$300.00 · 还剩 US$220.00",
      "交通无预算US$40.00",
    ]);
  });
});
