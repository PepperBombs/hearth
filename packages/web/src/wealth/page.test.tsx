/**
 * Wealth (docs/quantified.md, "Wealth"): net worth ≈ at the space's rate
 * with its line and table, the accounts by kind, "Update balances", adding
 * and changing an account, the rate, a group's Wealth with who sees and
 * logs it and what each member's own model may do with it, its past
 * balances "by" their writer or "a former member", and the owners' notice
 * of a move. The whole web app is drawn against a stand-in for the server
 * that keeps Sam's own Wealth and Family's.
 */
import type { Currency, Entry, Metric, Session, SpaceRole, Wealth, WealthNotice } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";
const TODAY = "2026-12-02";

type Person = { id: string; name: string };
const SAM: Person = { id: "u1", name: "Sam Example" };
const LIN: Person = { id: "u2", name: "Lin Example" };
const KIM: Person = { id: "u3", name: "Kim Example" };

type Account = { spaceId: string; metric: Metric; entries: Entry[] };

function metric(id: string, name: string, currency: Currency, account: Metric["account"], rest: Partial<Metric> = {}): Metric {
  return {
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
    createdAt: "2026-09-01T08:00:00.000Z",
    updatedAt: "2026-09-01T08:00:00.000Z",
    currency,
    account,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  };
}

let serial = 0;
function entry(metricId: string, day: string, value: number, createdBy: string): Entry {
  serial += 1;
  const at = `${day}T09:00:00.000Z`;
  const currency = metricId === "k-savings001" ? "CNY" : "USD";
  return { id: `e-${String(serial).padStart(10, "0")}`, metricId, day, at: null, value, currency, tag: null, note: null, source: "hand", createdBy, createdAt: at, updatedAt: at };
}

/**
 * Stands in for the server. Sam's own Wealth: checking in dollars, savings
 * in yuan and a credit card, at 7.2 yuan to a dollar. Family's, which Sam
 * owns and Lin and Kim are in: a joint account Lin logged in once, and
 * once a member who has left. Records every change as "METHOD path body".
 */
class FakeServer {
  me: Person = SAM;
  locale: "en" | "zh" = "en";
  familyRole: Record<string, SpaceRole> = { [SAM.id]: "owner", [LIN.id]: "member", [KIM.id]: "member" };
  rates: Record<string, number | null> = { [PERSONAL]: 7.2, [FAMILY]: null };
  notices: Record<string, WealthNotice[]> = { [PERSONAL]: [], [FAMILY]: [] };
  accounts: Account[] = [
    {
      spaceId: PERSONAL,
      metric: metric("k-checking01", "Everyday checking", "USD", "checking"),
      entries: [entry("k-checking01", "2026-09-01", 100000, SAM.id), entry("k-checking01", "2026-11-20", 120000, SAM.id)],
    },
    { spaceId: PERSONAL, metric: metric("k-savings001", "Savings", "CNY", "savings"), entries: [entry("k-savings001", "2026-09-01", 720000, SAM.id)] },
    { spaceId: PERSONAL, metric: metric("k-card000001", "Card", "USD", "credit"), entries: [entry("k-card000001", "2026-11-01", -30000, SAM.id)] },
    {
      spaceId: FAMILY,
      metric: metric("k-joint00001", "Joint account", "USD", "checking"),
      entries: [entry("k-joint00001", "2026-10-01", 500000, "u9"), entry("k-joint00001", "2026-11-01", 520000, LIN.id), entry("k-joint00001", "2026-11-15", 530000, SAM.id)],
    },
  ];
  readonly changes: string[] = [];
  readonly reads: string[] = [];

  members(): { id: string; name: string; role: SpaceRole }[] {
    return [SAM, LIN, KIM].filter((person) => this.familyRole[person.id]).map((person) => ({ ...person, role: this.familyRole[person.id]! }));
  }

  session(): Session {
    const me = this.me;
    return {
      user: { ...me, email: "sam@example.com", locale: this.locale, theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
      spaces: [
        { id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: me.id, name: me.name, role: "owner" }] },
        { id: FAMILY, kind: "group", name: "Family", role: this.familyRole[me.id]!, assistant: "none", members: this.members() },
      ],
      canCreateGroups: true,
      canInvitePeople: true,
      version: "test",
    };
  }

  /** The accounts of a space the person sees: an owner every one, a member those seen by everyone or naming them. */
  seen(spaceId: string): Account[] {
    const owner = spaceId === PERSONAL || this.familyRole[this.me.id] === "owner";
    return this.accounts.filter(
      (account) =>
        account.spaceId === spaceId &&
        (owner || account.metric.seenBy === "members" || (account.metric.seenBy === "listed" && account.metric.people.some((p) => p.userId === this.me.id))),
    );
  }

  balanceOn(account: Account, day: string): Entry | undefined {
    return account.entries.filter((e) => e.day <= day).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).at(-1);
  }

  wealth(spaceId: string): Wealth {
    const rate = this.rates[spaceId] ?? null;
    const accounts = this.seen(spaceId).map((account) => {
      const last = this.balanceOn(account, TODAY);
      return { metric: account.metric, balance: last?.value ?? null, day: last?.day ?? null };
    });
    const currencies = [...new Set(accounts.map((account) => account.metric.currency ?? "USD"))];
    const toUsd = (cents: number, currency: Currency) => (currency === "CNY" ? Math.round(cents / (rate ?? 1)) : cents);
    const byCurrency = currencies.map((currency) => {
      const values = accounts.filter((a) => a.metric.currency === currency).map((a) => a.balance ?? 0);
      const assets = values.filter((v) => v > 0).reduce((a, b) => a + b, 0);
      const debts = values.filter((v) => v < 0).reduce((a, b) => a + b, 0);
      return { currency, assets, debts, total: assets + debts };
    });
    const both = currencies.length > 1;
    const month = { from: "2026-12-01", to: "2026-12-31", flows: [] };
    if (both && rate === null) return { today: TODAY, rate, accounts, byCurrency, worth: null, line: null, notices: this.notices[spaceId] ?? [], month };
    const assets = byCurrency.reduce((sum, total) => sum + toUsd(total.assets, total.currency), 0);
    const debts = byCurrency.reduce((sum, total) => sum + toUsd(total.debts, total.currency), 0);
    const days = [...new Set(this.seen(spaceId).flatMap((account) => account.entries.map((e) => e.day)))].filter((d) => d <= TODAY).sort();
    if (!days.includes(TODAY)) days.push(TODAY);
    const points = days.map((day) => ({
      day,
      value: this.seen(spaceId).reduce((sum, account) => sum + toUsd(this.balanceOn(account, day)?.value ?? 0, account.metric.currency ?? "USD"), 0),
    }));
    return {
      today: TODAY,
      rate,
      accounts,
      byCurrency,
      worth: { currency: "USD", assets, debts, total: assets + debts, approximate: both },
      line: accounts.length > 0 ? { range: "1y", currency: "USD", points } : null,
      notices: this.notices[spaceId] ?? [],
      month,
    };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = String(input);
    const method = init.method ?? "GET";
    const body = (typeof init.body === "string" ? JSON.parse(init.body) : undefined) as Record<string, unknown> | undefined;
    if (method === "GET") this.reads.push(path);
    else this.changes.push(`${method} ${path} ${JSON.stringify(body ?? null)}`);
    const json = (status: number, value: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const refuse = (status: number, code: string) => json(status, { error: { code, message: "Sample failure" } });

    if (path === "/api/session") return json(200, this.session());
    const match = /^\/api\/spaces\/([^/]+)\/([^?]+)(?:\?(.*))?$/.exec(path);
    if (!match) return refuse(404, "not_found");
    const [, spaceId = "", rest = "", query = ""] = match;
    const owner = spaceId === PERSONAL || this.familyRole[this.me.id] === "owner";
    const params = new URLSearchParams(query);

    if (rest === "wealth" && method === "GET") return owner || this.seen(spaceId).length > 0 ? json(200, this.wealth(spaceId)) : refuse(404, "not_found");
    if (rest === "metrics" && method === "GET") return json(200, { metrics: this.seen(spaceId).map((account) => account.metric) });
    if (rest === "balances" && method === "GET") {
      const day = params.get("day") ?? TODAY;
      return json(200, { day, balances: this.seen(spaceId).map((account) => ({ metricId: account.metric.id, value: this.balanceOn(account, day)?.value ?? null })) });
    }
    if (rest === "balances" && method === "POST") {
      const balances = body?.balances as { metricId: string; value: number }[];
      for (const balance of balances) {
        const account = this.accounts.find((candidate) => candidate.metric.id === balance.metricId)!;
        account.entries.push(entry(balance.metricId, String(body?.day), balance.value, this.me.id));
      }
      return json(201, { entries: [] });
    }
    if (rest === "rate" && method === "PUT") {
      if (!owner) return refuse(403, "forbidden");
      this.rates[spaceId] = body?.cnyPerUsd as number | null;
      return json(204, null);
    }
    if (rest === "wealth/notices" && method === "DELETE") {
      this.notices[spaceId] = [];
      return json(204, null);
    }
    if (rest === "metrics" && method === "POST") {
      const id = `k-new${String(this.accounts.length).padStart(7, "0")}`;
      const fields = body as Partial<Metric>;
      this.accounts.push({ spaceId, metric: metric(id, String(fields.name), fields.currency ?? "USD", fields.account ?? "other", { ...fields, kind: "balance" }), entries: [] });
      return json(201, { id });
    }
    const one = /^metrics\/([^/]+)(\/entries)?$/.exec(rest);
    const account = this.accounts.find((candidate) => candidate.metric.id === one?.[1]);
    if (one && account && one[2] && method === "GET") return json(200, { entries: [...account.entries].reverse() });
    if (one && account && method === "PATCH") {
      const { archived, ...patch } = body as Partial<Metric> & { archived?: boolean };
      account.metric = { ...account.metric, ...patch, archivedAt: archived ? "2026-12-02T10:00:00.000Z" : null };
      return json(200, account.metric);
    }
    if (one && account && method === "DELETE") {
      if (body?.confirm !== account.metric.name) return refuse(409, "confirm_required");
      this.accounts = this.accounts.filter((candidate) => candidate !== account);
      return json(204, null);
    }
    const gone = /^entries\/(.+)$/.exec(rest);
    if (gone && method === "DELETE") {
      for (const candidate of this.accounts) candidate.entries = candidate.entries.filter((e) => e.id !== gone[1]);
      return json(204, null);
    }
    return refuse(404, "not_found");
  };
}

function start(server: FakeServer, at = "/wealth") {
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={[at]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
}

async function dialog(name: string): Promise<HTMLElement> {
  return screen.findByRole("dialog", { name });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Wealth", () => {
  it("shows the person's own net worth ≈ at the rate, its line with a table, and the accounts by kind", async () => {
    const server = new FakeServer();
    start(server);
    expect(await screen.findByRole("heading", { level: 1, name: "Wealth" })).toBeTruthy();
    const worth = await screen.findByTestId("net-worth");
    // $1,200 + ¥7,200 at 7.2 − $300 owed on the card.
    expect(within(worth).getByTestId("worth-total").textContent).toBe("≈ $1,900.00 at 7.2");
    expect(within(worth).getByText("$2,200.00")).toBeTruthy();
    expect(within(worth).getByText("−$300.00")).toBeTruthy();
    expect(within(worth).getByTestId("by-currency").textContent).toBe("$900.00CN¥7,200.00");

    expect(screen.getByTestId("worth-since").textContent).toBe("−$100.00 since Sep 1, 2026");
    const image = screen.getByRole("img", { name: "Net worth from Sep 1, 2026 to Dec 2, 2026" });
    expect(image).toBeTruthy();
    const table = screen.getByRole("table", { name: "Net worth from Sep 1, 2026 to Dec 2, 2026" });
    expect(within(table).getAllByRole("row").map((row) => row.textContent)).toEqual([
      "DayNet worth",
      "Sep 1, 2026$2,000.00",
      "Nov 1, 2026$1,700.00",
      "Nov 20, 2026$1,900.00",
      "Dec 2, 2026$1,900.00",
    ]);

    const assets = screen.getByRole("region", { name: "Assets" });
    expect(within(assets).getAllByRole("listitem").map((row) => row.getAttribute("data-account"))).toEqual(["Everyday checking", "Savings"]);
    expect(within(assets).getByText("≈ $1,000.00")).toBeTruthy();
    const debts = screen.getByRole("region", { name: "Credit cards and loans" });
    expect(within(debts).getByText("Card")).toBeTruthy();
    expect(within(debts).getByText("Credit card")).toBeTruthy();

    // Its own and the group Sam owns, switched between at the top.
    const whose = screen.getByRole("navigation", { name: "Whose Wealth" });
    expect(within(whose).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      ["Yours", "/wealth", "page"],
      ["Family", `/wealth/${FAMILY}`, null],
    ]);
  });

  it("updates balances on one form, sending only what changed, a card's as what is owed", async () => {
    const server = new FakeServer();
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Update balances" }));
    const form = await dialog("Update balances");
    const box = (name: string) => within(form).getByLabelText(name) as HTMLInputElement;
    await waitFor(() => expect(box("Everyday checking").value).toBe("1200"));
    expect(box("Savings").value).toBe("7200");
    expect(box("Card (owed)").value).toBe("300");
    expect((within(form).getByLabelText("On") as HTMLInputElement).value).toBe(TODAY);
    expect((within(form).getByLabelText("On") as HTMLInputElement).max).toBe("2026-12-03");

    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Nothing changed: type a new balance first.")).toBeTruthy();
    fireEvent.change(box("Everyday checking"), { target: { value: "1,250.50" } });
    fireEvent.change(box("Card (owed)"), { target: { value: "350" } });
    fireEvent.change(box("Savings"), { target: { value: "lots" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Enter what Savings holds, such as 1200.")).toBeTruthy();
    fireEvent.change(box("Savings"), { target: { value: "7200" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("2 balances saved.")).toBeTruthy();
    const sent = server.changes.find((change) => change.startsWith(`POST /api/spaces/${PERSONAL}/balances`));
    const body = JSON.parse(sent?.slice(sent.indexOf("{")) ?? "{}") as { day: string; balances: { metricId: string; value: number; key: string }[] };
    expect(body.day).toBe(TODAY);
    expect(body.balances.map(({ metricId, value }) => [metricId, value])).toEqual([
      ["k-checking01", 125050],
      ["k-card000001", -35000],
    ]);
    expect(body.balances.every((balance) => /^[0-9a-f]{32}$/.test(balance.key))).toBe(true);
    await waitFor(() => expect(screen.getByTestId("worth-total").textContent).toBe("≈ $1,900.50 at 7.2"));
  });

  it("refuses a balance written for after tomorrow", async () => {
    const server = new FakeServer();
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Update balances" }));
    const form = await dialog("Update balances");
    fireEvent.change(within(form).getByLabelText("On"), { target: { value: "2026-12-04" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("A balance can be written for tomorrow at the latest.")).toBeTruthy();
    expect(server.changes).toEqual([]);
  });

  it("adds an account with what it holds, and deletes one with its history", async () => {
    const server = new FakeServer();
    start(server);
    const accounts = (await screen.findByRole("heading", { level: 2, name: "Accounts" })).closest("section")!;
    fireEvent.click(within(accounts).getByRole("button", { name: "Add an account" }));
    const form = await dialog("New account");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Give the account a name.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Brokerage" } });
    fireEvent.change(within(form).getByLabelText("Type"), { target: { value: "investment" } });
    fireEvent.click(within(form).getByRole("button", { name: "Chinese yuan" }));
    fireEvent.change(within(form).getByLabelText("Balance"), { target: { value: "3600" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.changes.slice(0, 2).map((change) => change.replace(/"key":"[0-9a-f]+"/, '"key":"…"'))).toEqual([
      `POST /api/spaces/${PERSONAL}/metrics {"kind":"balance","name":"Brokerage","currency":"CNY","account":"investment"}`,
      `POST /api/spaces/${PERSONAL}/balances {"day":"${TODAY}","balances":[{"metricId":"k-new0000004","value":360000,"key":"…"}]}`,
    ]);
    await waitFor(() => expect(screen.getByTestId("worth-total").textContent).toBe("≈ $2,400.00 at 7.2"));

    fireEvent.click(screen.getByRole("button", { name: "Change Brokerage" }));
    const change = await dialog("Change account");
    expect(await within(change).findByText("CN¥3,600.00")).toBeTruthy();
    fireEvent.click(within(change).getByRole("button", { name: "Delete account" }));
    expect(within(change).getByText("Delete Brokerage and its past balances? This cannot be undone.")).toBeTruthy();
    fireEvent.click(within(change).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.changes.at(-1)).toBe(`DELETE /api/spaces/${PERSONAL}/metrics/k-new0000004 {"confirm":"Brokerage"}`);
  });

  it("sets the space's rate, refuses one out of range, and says when none adds dollars and yuan together", async () => {
    const server = new FakeServer();
    server.rates[PERSONAL] = null;
    start(server);
    const worth = await screen.findByTestId("net-worth");
    expect(within(worth).getByText("Set a rate to add dollars and yuan together.")).toBeTruthy();
    expect(within(worth).getByTestId("by-currency").textContent).toBe("$900.00CN¥7,200.00");
    const rate = screen.getByLabelText("Yuan per US dollar");
    fireEvent.change(rate, { target: { value: "0" } });
    fireEvent.submit(rate.closest("form")!);
    expect(await screen.findByText("Enter a rate from 0.01 to 1000.")).toBeTruthy();
    fireEvent.change(rate, { target: { value: "7.2" } });
    fireEvent.submit(rate.closest("form")!);
    await waitFor(() => expect(screen.getByTestId("worth-total").textContent).toBe("≈ $1,900.00 at 7.2"));
    expect(server.changes).toEqual([`PUT /api/spaces/${PERSONAL}/rate {"cnyPerUsd":7.2}`]);
  });

  it("shows one notice for each Money moved into a group, though migration 15 moved them at one moment", async () => {
    const server = new FakeServer();
    const counts = { accounts: 1, entries: 2, upcoming: 0, notes: 0, later: 0, after: "2026-12-02", unread: 0, shortened: 0, dates: 0, rateDropped: false };
    // Family's two Moneys, moved in the same migration: one only its owners and Lin could open, one every member could.
    server.notices[FAMILY] = [
      { movedAt: "2026-12-01T03:00:00.000Z", ...counts, seenBy: "listed", listed: [LIN.id] },
      { movedAt: "2026-12-01T03:00:00.000Z", ...counts, accounts: 3, seenBy: "members", listed: [] },
    ];
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      start(server, `/wealth/${FAMILY}`);
      await waitFor(() => expect(screen.getAllByTestId("move-notice").length).toBe(2));
      expect(screen.getAllByTestId("move-notice").map((notice) => within(notice).getAllByRole("listitem")[0]?.textContent)).toEqual([
        "Moved from Money on Dec 1, 2026: 1 accounts, 2 entries.",
        "Moved from Money on Dec 1, 2026: 3 accounts, 2 entries.",
      ]);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("shows a group's owners what moving Money did until one closes it, and lets them choose who sees and logs an account", async () => {
    const server = new FakeServer();
    server.notices[FAMILY] = [
      {
        movedAt: "2026-12-01T03:00:00.000Z",
        accounts: 1,
        entries: 3,
        upcoming: 2,
        notes: 0,
        later: 1,
        after: "2026-12-02",
        unread: 0,
        shortened: 0,
        dates: 1,
        rateDropped: true,
        seenBy: "listed",
        listed: [LIN.id],
      },
    ];
    start(server, `/wealth/${FAMILY}`);
    const notice = await screen.findByTestId("move-notice");
    expect(within(notice).getAllByRole("listitem").map((line) => line.textContent)).toEqual([
      "Moved from Money on Dec 1, 2026: 1 accounts, 3 entries.",
      "Kept on their own days: 2 upcoming entries.",
      "Not carried over: 1 balances, transfers and balance updates dated after Dec 2, 2026.",
      "Dates that do not exist, such as 30 February, moved to a real day: 1.",
      "The rate was not carried over: it was not between 0.01 and 1000.",
      "Only the owners of Family and Lin Example see these, as only they could open Money.",
      "Change it under “Who sees it”.",
    ]);
    fireEvent.click(within(notice).getByRole("button", { name: "Close this note" }));
    await waitFor(() => expect(screen.queryByTestId("move-notice")).toBeNull());
    expect(server.changes).toEqual([`DELETE /api/spaces/${FAMILY}/wealth/notices null`]);

    fireEvent.click(screen.getByRole("button", { name: "Change Joint account" }));
    const change = await dialog("Change account");
    // Each balance says who wrote it; one by someone who has left the group, "a former member".
    await waitFor(() => expect(within(change).getAllByRole("listitem").length).toBe(3));
    expect(within(change).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Nov 15, 2026by Sam Example$5,300.00",
      "Nov 1, 2026by Lin Example$5,200.00",
      "Oct 1, 2026a former member$5,000.00",
    ]);
    fireEvent.click(within(change).getByRole("button", { name: "Owners and chosen people" }));
    fireEvent.click(within(change).getByRole("checkbox", { name: "Lin Example" }));
    fireEvent.click(within(change).getByRole("button", { name: "Owners" }));
    fireEvent.click(within(change).getByRole("checkbox", { name: "Lin Example may update balances" }));
    // What each member's own model may do with it in the group's chat is the owners' to set too.
    expect(within(change).queryByLabelText("Your model")).toBeNull();
    const level = within(change).getByLabelText("Members' models") as HTMLSelectElement;
    expect(level.value).toBe("log");
    expect(level.getAttribute("aria-describedby")).toBe(within(change).getByText("What each member's own model may do with it in this group's chat.").id);
    fireEvent.change(level, { target: { value: "read" } });
    fireEvent.click(within(change).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(server.changes.length).toBe(2));
    expect(server.changes[1]).toBe(
      `PATCH /api/spaces/${FAMILY}/metrics/k-joint00001 {"name":"Joint account","account":"checking","archived":false,"model":"read","seenBy":"listed","loggers":"owners","people":[{"userId":"${LIN.id}","mayLog":true}]}`,
    );
  });

  it("sets what the person's own model may do with an account once it is there, not while adding it", async () => {
    const server = new FakeServer();
    start(server);
    const accounts = (await screen.findByRole("heading", { level: 2, name: "Accounts" })).closest("section")!;
    fireEvent.click(within(accounts).getByRole("button", { name: "Add an account" }));
    const form = await dialog("New account");
    // A new account starts at "Log only", as every metric does.
    expect(within(form).getByLabelText("Name")).toBeTruthy();
    expect(within(form).queryByLabelText("Your model")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Change Savings" }));
    let change = await dialog("Change account");
    let level = within(change).getByLabelText("Your model") as HTMLSelectElement;
    expect(level.value).toBe("log");
    expect([...level.options].map((option) => option.textContent)).toEqual(["Hidden", "Log only", "Log and read"]);
    expect(level.getAttribute("aria-describedby")).toBe(within(change).getByText("What your own model may do with it in the chat.").id);
    expect(within(change).getByText(/^A conversation keeps what was said in it\. Its numbers are sent to the model's service again with each later message there/)).toBeTruthy();
    fireEvent.change(level, { target: { value: "hidden" } });
    fireEvent.click(within(change).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(server.changes).toEqual([`PATCH /api/spaces/${PERSONAL}/metrics/k-savings001 {"name":"Savings","account":"savings","archived":false,"model":"hidden"}`]),
    );

    // Opened again, it starts from what is saved.
    fireEvent.click(within(change).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Change Savings" }));
    change = await dialog("Change account");
    level = within(change).getByLabelText("Your model") as HTMLSelectElement;
    expect(level.value).toBe("hidden");
  });

  it("lets a member open a group's Wealth they see an account of, update it, and delete only their own balances", async () => {
    const server = new FakeServer();
    server.me = LIN;
    server.rates[FAMILY] = 7.1;
    start(server);
    const whose = await screen.findByRole("navigation", { name: "Whose Wealth" });
    fireEvent.click(await within(whose).findByRole("link", { name: "Family" }));
    expect(await screen.findByText("$5,300.00", { selector: "[data-testid=worth-total]" })).toBeTruthy();
    // Its owners add accounts and set the rate.
    expect(screen.queryByRole("button", { name: "Add an account" })).toBeNull();
    expect(screen.queryByLabelText("Yuan per US dollar")).toBeNull();
    expect(screen.getByText("Set by the group's owners.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update balances" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Past balances" }));
    const history = await dialog("Past balances");
    await waitFor(() => expect(within(history).getAllByRole("listitem").length).toBe(3));
    expect(within(history).getAllByRole("button", { name: /^Delete the balance of/ }).map((button) => button.getAttribute("aria-label"))).toEqual([
      "Delete the balance of Nov 1, 2026",
    ]);
    expect(within(history).queryByLabelText("Name")).toBeNull();
    expect(within(history).queryByLabelText("Members' models")).toBeNull();
    expect(within(history).queryByRole("button", { name: "Delete account" })).toBeNull();
  });

  it("does not offer a member's group whose accounts they do not see", async () => {
    const server = new FakeServer();
    server.me = KIM;
    server.accounts = server.accounts.map((account) => (account.spaceId === FAMILY ? { ...account, metric: { ...account.metric, seenBy: "owners" } } : account));
    start(server);
    expect(await screen.findByTestId("net-worth")).toBeTruthy();
    await waitFor(() => expect(server.reads).toContain(`/api/spaces/${FAMILY}/metrics`));
    expect(screen.queryByRole("navigation", { name: "Whose Wealth" })).toBeNull();
  });

  it("speaks Chinese", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    start(server);
    expect(await screen.findByRole("heading", { level: 1, name: "财富" })).toBeTruthy();
    expect((await screen.findByTestId("worth-total")).textContent).toBe("≈ US$1,900.00（汇率 7.2）");
    expect(screen.getByRole("heading", { level: 2, name: "净资产" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "更新余额" })).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "查看谁的财富" })).getByRole("link", { name: "你的" })).toBeTruthy();
  });
});
