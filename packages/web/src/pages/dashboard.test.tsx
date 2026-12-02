/**
 * Home while it is a stub (docs/quantified.md, "What goes"): the date, the
 * chat, Wealth's card with the person's own net worth (step 6, in place of
 * Money's note), and a note where the person's own space holds GitHub
 * Trending's data, which a page to come brings back. The whole web app is
 * drawn against a stand-in for the server that answers the session and the
 * person's own Wealth.
 */
import type { Currency, Held, Metric, Session, Wealth, WealthAccount } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

const TRENDING_BACK = "GitHub Trending comes back as a page of its own, in your personal space. What it held there is kept until then.";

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

function sessionWith(held: { personal?: Held[]; family?: Held[] } = {}, user: Partial<Session["user"]> = {}): Session {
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
        ...(held.personal ? { held: held.personal } : {}),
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
        ...(held.family ? { held: held.family } : {}),
      },
    ],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "test",
  };
}

/** Answers the session and the person's own Wealth; nothing else is asked of it. */
function start(session: Session, wealth: Wealth = NO_WEALTH) {
  const requests: string[] = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    requests.push(`${init.method ?? "GET"} ${String(input)}`);
    if (String(input) === "/api/session") return json(session);
    if (String(input) === `/api/spaces/${PERSONAL}/wealth?range=3m`) return json(wealth);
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
    expect(screen.queryByText(TRENDING_BACK)).toBeNull();
    // Money's note is gone: Wealth's card takes its place.
    expect(screen.queryByText(/Money comes back/)).toBeNull();
    expect(await screen.findByText("Add your accounts to see your net worth over time.")).toBeTruthy();
    // The shell asked for nothing but the session and the person's own Wealth, never a group's.
    expect(requests).toEqual(["GET /api/session", `GET /api/spaces/${PERSONAL}/wealth?range=3m`]);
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

  it("says GitHub Trending comes back to whoever's own space holds it, and says the note once", async () => {
    start(sessionWith({ personal: ["trending"] }));
    expect(await screen.findByText(TRENDING_BACK)).toBeTruthy();
    expect(screen.getAllByText(TRENDING_BACK)).toHaveLength(1);
  });

  it("never says GitHub Trending comes back for a group's, which does not", async () => {
    start(sessionWith({ family: ["trending"] }));
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing here yet" })).toBeTruthy();
    expect(screen.queryByText(TRENDING_BACK)).toBeNull();
  });

  it("speaks the reader's language", async () => {
    start(sessionWith({ personal: ["trending"] }, { locale: "zh" }), SAMS_WEALTH);
    expect(await screen.findByRole("heading", { level: 2, name: "这里还没有内容" })).toBeTruthy();
    expect(screen.getByText("GitHub 热门会以单独页面的形式回到你的个人空间。在那之前，它在那里的数据都保留着。")).toBeTruthy();
    const card = await screen.findByTestId("wealth-card");
    expect(within(card).getByRole("heading", { level: 2, name: "净资产" })).toBeTruthy();
    expect(await within(card).findByText("≈ US$2,200.00（汇率 7.2）")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "打开财富" })).toBeTruthy();
  });
});
