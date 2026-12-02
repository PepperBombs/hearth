/**
 * Home while it is a stub (docs/quantified.md, "What goes"): the date, the
 * chat, Wealth's card with the person's own net worth (step 6, in place of
 * Money's note), and GitHub Trending's card (step 8, in place of the note
 * that it comes back): what it is until the person turns it on, then the
 * first five of their range and when they were fetched, or the failure.
 * The whole web app is drawn against a stand-in for the server that
 * answers the session, the person's own Wealth and GitHub Trending.
 */
import type { Currency, Github, GithubRepo, Metric, Session, Wealth, WealthAccount } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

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

/** A Wealth with no account yet. */
const NO_WEALTH: Wealth = {
  today: "2026-12-02",
  rate: null,
  accounts: [],
  byCurrency: [],
  worth: null,
  line: null,
  notices: [],
  month: { from: "2026-12-01", to: "2026-12-31", flows: [] },
};

/** An account of Sam's own, with its balance today. */
function account(id: string, name: string, currency: Currency, balance: number): WealthAccount {
  const metric: Metric = {
    id,
    kind: "balance",
    name,
    unit: null,
    daily: "last",
    better: "higher",
    target: null,
    targetPer: "day",
    color: "green",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2026-09-02T08:00:00.000Z",
    updatedAt: "2026-09-02T08:00:00.000Z",
    currency,
    account: currency === "USD" ? "checking" : "savings",
    seenBy: "members",
    loggers: "members",
    people: [],
  };
  return { metric, balance, day: "2026-12-02" };
}

/** Sam's own Wealth: a checking account in dollars and savings in yuan, at 7.2 yuan to a dollar. */
const SAMS_WEALTH: Wealth = {
  today: "2026-12-02",
  rate: 7.2,
  accounts: [account("k-checking01", "Everyday checking", "USD", 120000), account("k-savings001", "Savings", "CNY", 720000)],
  byCurrency: [
    { currency: "USD", assets: 120000, debts: 0, total: 120000 },
    { currency: "CNY", assets: 720000, debts: 0, total: 720000 },
  ],
  worth: { currency: "USD", assets: 220000, debts: 0, total: 220000, approximate: true },
  line: {
    range: "3m",
    currency: "USD",
    points: [
      { day: "2026-09-02", value: 200000 },
      { day: "2026-12-02", value: 220000 },
    ],
  },
  notices: [],
  month: { from: "2026-12-01", to: "2026-12-31", flows: [] },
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
    ...user,
  };
  return {
    user: me,
    spaces: [
      {
        id: PERSONAL,
        kind: "personal",
        name: "",
        role: "owner",
        assistant: "none",
        members: [{ id: me.id, name: me.name, role: "owner" }],
      },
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

/** Answers the session, the person's own Wealth and GitHub Trending, and a run asked for; nothing else is asked of it. */
function start(session: Session, wealth: Wealth = NO_WEALTH, github: Github = GITHUB_OFF) {
  const requests: string[] = [];
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    requests.push(`${method} ${String(input)}`);
    if (String(input) === "/api/session") return json(session);
    if (String(input) === `/api/spaces/${PERSONAL}/wealth?range=3m`) return json(wealth);
    if (String(input) === `/api/spaces/${PERSONAL}/github` && method === "GET") return json(github);
    if (String(input) === `/api/spaces/${PERSONAL}/github/run` && method === "POST") return json({ started: true }, 202);
    return new Response(JSON.stringify({ error: { code: "not_found", message: "No such route." } }), { status: 404 });
  });
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
  return requests;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the dashboard, a stub", () => {
  it("says the person's numbers will show here, and leads to the chat", async () => {
    const requests = start(sessionWith());
    expect(await screen.findByRole("heading", { level: 1, name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Nothing here yet" })).toBeTruthy();
    expect(screen.getByText("Your numbers will show here. Until then, you can talk with your model in the chat.")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Chat" }).some((link) => link.getAttribute("href") === "/chat")).toBe(true);
    // No app, and no way to add one.
    expect(screen.queryByRole("link", { name: /Apps/ })).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    // Money's and GitHub Trending's notes are gone: their cards take their place.
    expect(screen.queryByText(/Money comes back/)).toBeNull();
    expect(screen.queryByText(/GitHub Trending comes back/)).toBeNull();
    expect(document.querySelector("[data-held-note]")).toBeNull();
    expect(await screen.findByText("Add your accounts to see your net worth over time.")).toBeTruthy();
    // GitHub Trending says what it is until the person turns it on, and opens its page.
    const github = await screen.findByTestId("github-card");
    expect(within(github).getByRole("heading", { level: 2, name: "GitHub Trending" })).toBeTruthy();
    expect(await within(github).findByText("New repositories on GitHub with the most stars, by day, week and month.")).toBeTruthy();
    expect(within(github).getByRole("link", { name: "Open GitHub Trending" }).getAttribute("href")).toBe("/github");
    // The shell asked for nothing but the session, the person's own Wealth and GitHub Trending, never a group's; and started no run.
    expect([...requests].sort()).toEqual(["GET /api/session", `GET /api/spaces/${PERSONAL}/github`, `GET /api/spaces/${PERSONAL}/wealth?range=3m`]);
  });

  it("shows the person's own net worth, ≈ at their rate, with three months' line as a titled image and a table, opening Wealth", async () => {
    start(sessionWith(), SAMS_WEALTH);
    const card = await screen.findByTestId("wealth-card");
    expect(within(card).getByRole("heading", { level: 2, name: "Net worth" })).toBeTruthy();
    expect(await within(card).findByText("≈ $2,200.00 at 7.2")).toBeTruthy();
    expect(within(card).getByRole("img", { name: "Net worth from Sep 2, 2026 to Dec 2, 2026" })).toBeTruthy();
    const table = within(card).getByRole("table", { name: "Net worth from Sep 2, 2026 to Dec 2, 2026" });
    expect(within(table).getAllByRole("row").map((row) => row.textContent)).toEqual(["DayNet worth", "Sep 2, 2026$2,000.00", "Dec 2, 2026$2,200.00"]);
    expect(within(card).getByRole("link", { name: "Open Wealth" }).getAttribute("href")).toBe("/wealth");
  });

  it("shows the first five of the person's own range of GitHub Trending, when they were fetched, and opens its page", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const requests = start(sessionWith(), NO_WEALTH, SAMS_GITHUB);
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
    expect(requests.filter((request) => request.startsWith("POST"))).toEqual([]);
  });

  it("asks for a run once when one is due, and says the last one failed, from when the lists are", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const failed: Github = { ...SAMS_GITHUB, run: { ...SAMS_GITHUB.run, startedAt: "2026-12-02T10:30:00.000Z", failedAt: "2026-12-02T10:31:00.000Z", due: true } };
    const requests = start(sessionWith(), NO_WEALTH, failed);
    const card = await screen.findByTestId("github-card");
    expect(await within(card).findByText("Couldn't reach GitHub at 10:31. Showing results from 11:48.")).toBeTruthy();
    await waitFor(() => expect(requests.filter((request) => request.startsWith("POST"))).toEqual([`POST /api/spaces/${PERSONAL}/github/run`]));
    // Read again after asking; still due by what was read, it does not ask a second time.
    await waitFor(() => expect(requests.filter((request) => request === `GET /api/spaces/${PERSONAL}/github`).length).toBeGreaterThan(1));
    expect(requests.filter((request) => request.startsWith("POST"))).toHaveLength(1);
  });

  it("speaks the reader's language", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    start(sessionWith({ locale: "zh" }), SAMS_WEALTH, SAMS_GITHUB);
    expect(await screen.findByRole("heading", { level: 2, name: "这里还没有内容" })).toBeTruthy();
    const github = await screen.findByTestId("github-card");
    expect(within(github).getByRole("heading", { level: 2, name: "GitHub 热门" })).toBeTruthy();
    expect(await within(github).findByRole("list", { name: "近 30 天" })).toBeTruthy();
    expect(within(github).getByText("12 分钟前更新")).toBeTruthy();
    expect(within(github).getAllByRole("listitem")[0]?.textContent).toBe("1sample-org/repo-11.2万12,000 星");
    expect(within(github).getByRole("link", { name: "打开 GitHub 热门" })).toBeTruthy();
    const card = await screen.findByTestId("wealth-card");
    expect(within(card).getByRole("heading", { level: 2, name: "净资产" })).toBeTruthy();
    expect(await within(card).findByText("≈ US$2,200.00（汇率 7.2）")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "打开财富" })).toBeTruthy();
  });
});
