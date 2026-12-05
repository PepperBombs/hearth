/**
 * Trends (`/trends`, docs/quantified.md, "Pages", step 10), drawn whole
 * against a stand-in for the server: every open metric of the person's own
 * space with a line of its last 30 days and its latest value, each opening
 * its page; Spending and Income, which open theirs, without a line;
 * archived ones under "Archived"; no account, which is Wealth's; "Add a
 * metric"; and what it says with nothing tracked. In English and in
 * Chinese.
 */
import type { DayValues, Metric, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";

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
const STEPS = metricOf("k-steps00001", "steps", { color: "green", position: 1 });
const WEIGHT = metricOf("k-weight0001", "weight", { daily: "last", better: "neither", position: 2, archivedAt: "2026-11-20T08:00:00.000Z" });
const SPENDING = metricOf("k-spend00001", "spending", { better: "lower", position: 3 });
const CHECKING = metricOf("k-check00001", "balance", { name: "Everyday checking", daily: "last", currency: "USD", account: "checking", position: 4 });

/** The last 30 days to Sam's today, 2 December: sleep on four nights, no steps. */
const FROM = "2026-11-03";
const TODAY = "2026-12-02";

function daysOf(periods: DayValues["periods"]): DayValues {
  return {
    by: "day",
    from: FROM,
    to: TODAY,
    periods,
    summary: { average: null, days: periods.length, daysMet: null },
    streak: { per: "day", current: 0, best: 0 },
  };
}

const LINES: Record<string, DayValues> = {
  [SLEEP.id]: daysOf([
    { start: "2026-11-28", value: 450, mean: 450, days: 1, met: false, daysMet: 0 },
    { start: "2026-11-29", value: 500, mean: 500, days: 1, met: true, daysMet: 1 },
    { start: "2026-12-01", value: 470, mean: 470, days: 1, met: false, daysMet: 0 },
    { start: "2026-12-02", value: 480, mean: 480, days: 1, met: true, daysMet: 1 },
  ]),
  [STEPS.id]: daysOf([]),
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
    spaces: [{ id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: me.id, name: me.name, role: "owner" }] }],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "test",
  };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** Answers the session, the space's metrics and each metric's days; keeps a metric added. */
function start(session: Session, metrics: Metric[]) {
  const requests: string[] = [];
  const sent: string[] = [];
  let kept = [...metrics];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = String(input);
    requests.push(`${method} ${path}`);
    if (method !== "GET") sent.push(`${method} ${path} ${String(init.body)}`);
    if (path === "/api/session") return json(session);
    if (path === `/api/spaces/${PERSONAL}/metrics` && method === "GET") return json({ metrics: kept });
    if (path === `/api/spaces/${PERSONAL}/metrics` && method === "POST") {
      const body = JSON.parse(String(init.body)) as { kind: Metric["kind"] };
      kept = [...kept, metricOf("k-mood000001", body.kind, { position: kept.length })];
      return json({ id: "k-mood000001" }, 201);
    }
    const days = new RegExp(`^/api/spaces/${PERSONAL}/metrics/([^/]+)/days\\?from=${FROM}&to=${TODAY}&by=day$`).exec(path);
    if (days && method === "GET") return json(LINES[days[1] ?? ""] ?? daysOf([]));
    return json({ error: { code: "not_found", message: "No such route." } }, 404);
  });
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/trends"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
  return { requests, sent };
}

const rowOf = (metric: Metric) => document.querySelector<HTMLElement>(`li[data-metric="${metric.id}"]`);

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Trends", () => {
  it("lists every open metric with a line of its last 30 days and its latest value, each opening its page", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const { requests } = start(sessionWith(), [SLEEP, STEPS, WEIGHT, SPENDING, CHECKING]);
    expect(await screen.findByRole("heading", { level: 1, name: "Trends" })).toBeTruthy();
    const list = await screen.findByTestId("trends");
    expect(within(list).getAllByRole("listitem").map((item) => item.dataset.metric)).toEqual([SLEEP.id, STEPS.id]);

    const sleep = await waitFor(() => {
      const row = rowOf(SLEEP);
      if (!row || !within(row).queryByRole("img")) throw new Error("Not drawn yet");
      return row;
    });
    expect(within(sleep).getByRole("link", { name: "Sleep" }).getAttribute("href")).toBe(`/trends/${PERSONAL}/${SLEEP.id}`);
    expect(within(sleep).getByText("8 h · Dec 2")).toBeTruthy();
    expect(within(sleep).getByRole("img", { name: "Sleep from Nov 3, 2026 to Dec 2, 2026" })).toBeTruthy();
    // The line's values, for screen readers, as a table captioned as the image is titled.
    const table = within(sleep).getByRole("table", { name: "Sleep from Nov 3, 2026 to Dec 2, 2026" });
    expect(within(table).getAllByRole("row").map((row) => row.textContent)).toEqual([
      "DaySleepOn target",
      "Nov 287.5 hNo",
      "Nov 298.33 hYes",
      "Dec 17.83 hNo",
      "Dec 28 hYes",
    ]);

    const steps = rowOf(STEPS)!;
    await waitFor(() => expect(within(steps).getByText("No values yet.")).toBeTruthy());

    // Spending opens its page, with no line; the archived ones are under "Archived"; an account is Wealth's.
    const money = screen.getByRole("region", { name: "Spending and income" });
    expect(within(money).getByRole("link", { name: "Spending" }).getAttribute("href")).toBe(`/trends/${PERSONAL}/${SPENDING.id}`);
    expect(within(money).queryByRole("img")).toBeNull();
    const archived = screen.getByRole("region", { name: "Archived" });
    expect(within(archived).getByRole("link", { name: "Weight" }).getAttribute("href")).toBe(`/trends/${PERSONAL}/${WEIGHT.id}`);
    expect(screen.queryByText("Everyday checking")).toBeNull();

    // Each open metric's last 30 days by day, and nothing of the archived, the money or the account.
    const asked = requests.filter((request) => request.includes("/days?"));
    expect([...asked].sort()).toEqual(
      [SLEEP.id, STEPS.id].map((id) => `GET /api/spaces/${PERSONAL}/metrics/${id}/days?from=${FROM}&to=${TODAY}&by=day`).sort(),
    );
  });

  it("adds a metric", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const { sent } = start(sessionWith(), [SLEEP]);
    await screen.findByTestId("trends");
    fireEvent.click(screen.getByRole("button", { name: "Add a metric" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a metric" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "What to track" }), { target: { value: "mood" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Added Mood.")).toBeTruthy();
    expect(sent).toEqual([`POST /api/spaces/${PERSONAL}/metrics {"kind":"mood","better":"higher","targetPer":"day"}`]);
    await waitFor(() => expect(rowOf(metricOf("k-mood000001", "mood"))).toBeTruthy());
  });

  it("says what to do with nothing tracked", async () => {
    start(sessionWith(), [CHECKING]);
    expect(await screen.findByRole("heading", { name: "Nothing tracked yet" })).toBeTruthy();
    expect(screen.getByText("Add a metric to see how it goes over time.")).toBeTruthy();
    // One in the top bar, one in the empty state.
    expect(screen.getAllByRole("button", { name: "Add a metric" })).toHaveLength(2);
  });

  it("speaks the reader's language", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    start(sessionWith({ locale: "zh" }), [SLEEP, WEIGHT, SPENDING]);
    expect(await screen.findByRole("heading", { level: 1, name: "趋势" })).toBeTruthy();
    const sleep = await waitFor(() => {
      const row = rowOf(SLEEP);
      if (!row || !within(row).queryByRole("img")) throw new Error("Not drawn yet");
      return row;
    });
    expect(within(sleep).getByRole("link", { name: "睡眠" })).toBeTruthy();
    expect(within(sleep).getByText("8 小时 · 12月2日")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "支出和收入" })).getByRole("link", { name: "支出" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "已归档" })).getByRole("link", { name: "体重" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "添加指标" })).toBeTruthy();
  });
});
