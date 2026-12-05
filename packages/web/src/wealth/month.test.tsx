/**
 * Spending, Income and budgets on Wealth's page (docs/quantified.md,
 * "Wealth", step 7): Lin logs spending in yuan with a category on the
 * sheet's money form, and sees the month against its budget and what was
 * spent outside budgets, in both languages; the sheet starts in her own
 * currency at the category she chose last; budgets are set, changed and
 * taken away by whoever may change the Spending, who also says what the
 * chat's model may do with it; a group's owners add Spending saying who
 * sees and logs it, and its members log as it says; money in both
 * currencies shows each one's own, then ≈ at the rate; a log the connection
 * dropped waits on the device and is sent again with its key, and a first
 * one whose answer is lost is kept once, in one Spending; a closed Spending
 * is listed as closed, to be opened again. The whole web app is drawn
 * against a stand-in for the server, which keeps a log once by its key, as
 * the server does.
 */
import type { Budget, Currency, Entry, Metric, Money, MonthFlow, Session, SpaceRole, Wealth } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-lin";
const FAMILY = "space-family";
const TODAY = "2026-12-15";

type Person = { id: string; name: string };
const LIN: Person = { id: "u2", name: "Lin Example" };
const SAM: Person = { id: "u1", name: "Sam Example" };
const KIM: Person = { id: "u3", name: "Kim Example" };

function flowMetric(id: string, kind: "spending" | "income", rest: Partial<Metric> = {}): Metric {
  return {
    id,
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: kind === "income" ? "higher" : "lower",
    target: null,
    targetPer: "day",
    color: "teal",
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

type Kept = { spaceId: string; metric: Metric; entries: Entry[]; budgets: Budget[] };

/**
 * Stands in for the server: Lin's own space and Family, which Sam owns and
 * Lin and Kim are in. Works out each month as the server does, for one
 * currency, or both at the space's rate. Records every change as
 * "METHOD path body".
 */
class FakeServer {
  me: Person = LIN;
  locale: "en" | "zh" = "en";
  currency: Currency | null = null;
  rates: Record<string, number | null> = { [PERSONAL]: null, [FAMILY]: null };
  role: Record<string, SpaceRole> = { [SAM.id]: "owner", [LIN.id]: "member", [KIM.id]: "member" };
  metrics: Kept[] = [];
  /** How many more POSTs of entries fail as a dropped connection would. */
  dropEntries = 0;
  /** How many more POSTs of entries are kept, and then their answer is lost on a dropped connection. */
  loseEntryAnswers = 0;
  /** How many more POSTs of metrics define one, and then their answer is lost on a dropped connection. */
  loseMetricAnswers = 0;
  /** The entries logged by hand, by their metric and key: the same key again is the same entry, as on the server. */
  private readonly keyed = new Map<string, Entry>();
  readonly changes: string[] = [];
  private serial = 0;

  session(): Session {
    const members = [SAM, LIN, KIM].map((person) => ({ ...person, role: this.role[person.id]! }));
    return {
      user: { ...this.me, email: "lin@example.com", locale: this.locale, theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: this.currency, leaderboardsHidden: false },
      spaces: [
        { id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ ...this.me, role: "owner" }] },
        { id: FAMILY, kind: "group", name: "Family", role: this.role[this.me.id]!, assistant: "none", members },
      ],
      canCreateGroups: true,
      canInvitePeople: true,
      version: "test",
    };
  }

  owner(spaceId: string): boolean {
    return spaceId === PERSONAL || this.role[this.me.id] === "owner";
  }

  seen(spaceId: string): Kept[] {
    return this.metrics.filter(
      (kept) =>
        kept.spaceId === spaceId &&
        (this.owner(spaceId) || kept.metric.seenBy === "members" || (kept.metric.seenBy === "listed" && kept.metric.people.some((p) => p.userId === this.me.id))),
    );
  }

  money(parts: { currency: Currency; amount: number }[], rate: number | null, into?: Currency): Money {
    const byCurrency = (["USD", "CNY"] as const)
      .filter((currency) => parts.some((part) => part.currency === currency))
      .map((currency) => ({ currency, amount: parts.filter((part) => part.currency === currency).reduce((sum, part) => sum + part.amount, 0) }));
    const own = this.currency ?? (this.locale === "zh" ? "CNY" : "USD");
    const target = into ?? (byCurrency.length === 1 ? byCurrency[0]!.currency : own);
    if (byCurrency.every((part) => part.currency === target)) {
      return { byCurrency, sum: { currency: target, amount: byCurrency[0]?.amount ?? 0, approximate: false } };
    }
    if (rate === null) return { byCurrency, sum: null };
    const amount = byCurrency.reduce((sum, part) => sum + (part.currency === target ? part.amount : target === "USD" ? part.amount / rate : part.amount * rate), 0);
    return { byCurrency, sum: { currency: target, amount: Math.round(amount), approximate: true } };
  }

  wealth(spaceId: string): Wealth {
    const rate = this.rates[spaceId] ?? null;
    const flows: MonthFlow[] = this.seen(spaceId)
      .filter((kept) => kept.metric.archivedAt === null)
      .map(({ metric, entries, budgets }) => {
        const month = entries.filter((entry) => entry.day >= "2026-12-01" && entry.day <= "2026-12-31");
        const part = (entry: Entry) => ({ currency: entry.currency ?? "USD", amount: entry.value });
        const keys = [...new Set<string | null>([...month.map((entry) => entry.tag), ...budgets.map((budget) => budget.category)])];
        const categories = keys.map((category) => {
          const budget = budgets.find((candidate) => candidate.category === category) ?? null;
          return { category, spent: this.money(month.filter((entry) => entry.tag === category).map(part), rate, budget?.currency), budget };
        });
        const budgeted = new Set(budgets.map((budget) => budget.category));
        const within = month.filter((entry) => entry.tag !== null && budgeted.has(entry.tag));
        return {
          metric,
          total: this.money(month.map(part), rate),
          categories,
          budgets: budgets.length === 0 ? null : { limit: this.money(budgets, rate), spent: this.money(within.map(part), rate, budgets[0]?.currency) },
          outside: budgets.length === 0 ? null : this.money(month.filter((entry) => entry.tag === null || !budgeted.has(entry.tag)).map(part), rate),
        };
      });
    return {
      today: TODAY,
      rate,
      accounts: [],
      byCurrency: [],
      worth: null,
      line: null,
      notices: [],
      month: { from: "2026-12-01", to: "2026-12-31", flows },
    };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = String(input);
    const method = init.method ?? "GET";
    const body = (typeof init.body === "string" ? JSON.parse(init.body) : undefined) as Record<string, unknown> | undefined;
    if (method !== "GET") this.changes.push(`${method} ${path} ${JSON.stringify(body ?? null)}`);
    const json = (status: number, value: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const refuse = (status: number, code: string) => json(status, { error: { code, message: "Sample failure" } });

    if (path === "/api/session") return json(200, this.session());
    const match = /^\/api\/spaces\/([^/]+)\/([^?]+)(?:\?(.*))?$/.exec(path);
    if (!match) return refuse(404, "not_found");
    const [, spaceId = "", rest = "", query = ""] = match;
    const params = new URLSearchParams(query);
    const owner = this.owner(spaceId);

    if (rest === "wealth" && method === "GET") return owner || this.seen(spaceId).length > 0 ? json(200, this.wealth(spaceId)) : refuse(404, "not_found");
    if (rest === "metrics" && method === "GET") return json(200, { metrics: this.seen(spaceId).map((kept) => kept.metric) });
    if (rest === "metrics" && method === "POST") {
      if (!owner) return refuse(403, "forbidden");
      const id = `k-new${String((this.serial += 1)).padStart(7, "0")}`;
      const { kind, ...fields } = body as Partial<Metric> & { kind: "spending" | "income" };
      this.metrics.push({ spaceId, metric: flowMetric(id, kind, fields), entries: [], budgets: [] });
      if (this.loseMetricAnswers > 0) {
        this.loseMetricAnswers -= 1;
        throw new TypeError("Failed to fetch");
      }
      return json(201, { id });
    }
    const one = /^metrics\/([^/]+)(?:\/(entries|budgets)(?:\/(.+))?)?$/.exec(rest);
    const kept = this.metrics.find((candidate) => candidate.spaceId === spaceId && candidate.metric.id === one?.[1]);
    if (one && kept && one[2] === "entries" && method === "GET") {
      const from = params.get("from") ?? "0000-01-01";
      const to = params.get("to") ?? "9999-12-31";
      // The newest first, as the server lists them: by day, then as written.
      const listed = kept.entries
        .filter((entry) => entry.day >= from && entry.day <= to)
        .sort((a, b) => b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      return json(200, { entries: listed });
    }
    if (one && kept && one[2] === "entries" && method === "POST") {
      if (this.dropEntries > 0) {
        this.dropEntries -= 1;
        throw new TypeError("Failed to fetch");
      }
      const keyed = this.keyed.get(`${kept.metric.id} ${String(body?.key)}`);
      if (keyed) return json(200, keyed);
      const at = `${String(body?.day)}T09:00:00.000Z`;
      const entry: Entry = {
        id: `e-${String((this.serial += 1)).padStart(10, "0")}`,
        metricId: kept.metric.id,
        day: String(body?.day),
        at: null,
        value: Number(body?.value),
        currency: (body?.currency as Currency | undefined) ?? "USD",
        tag: (body?.tag as string | undefined) ?? null,
        note: (body?.note as string | undefined) ?? null,
        source: "hand",
        createdBy: this.me.id,
        createdAt: at,
        updatedAt: at,
      };
      kept.entries.push(entry);
      this.keyed.set(`${kept.metric.id} ${String(body?.key)}`, entry);
      if (this.loseEntryAnswers > 0) {
        this.loseEntryAnswers -= 1;
        throw new TypeError("Failed to fetch");
      }
      return json(201, entry);
    }
    if (one && kept && one[2] === "budgets" && one[3]) {
      if (!owner) return refuse(403, "forbidden");
      const category = decodeURIComponent(one[3]);
      kept.budgets = kept.budgets.filter((budget) => budget.category !== category);
      if (method === "PUT") kept.budgets.push({ category, amount: Number(body?.amount), currency: body?.currency as Currency });
      return json(204, null);
    }
    if (one && kept && !one[2] && method === "PATCH") {
      const { archived, ...patch } = body as Partial<Metric> & { archived?: boolean };
      kept.metric = { ...kept.metric, ...patch, archivedAt: archived ? "2026-12-15T10:00:00.000Z" : null };
      return json(200, kept.metric);
    }
    const gone = /^entries\/(.+)$/.exec(rest);
    if (gone && method === "DELETE") {
      for (const candidate of this.metrics) candidate.entries = candidate.entries.filter((entry) => entry.id !== gone[1]);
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

/** What was sent, its key made the same for comparing. */
const sent = (server: FakeServer) => server.changes.map((change) => change.replace(/"key":"[0-9a-f]{32}"/, '"key":"…"'));

async function logOnSheet(button: string, sheet: string, fill: { amount: string; currency?: string; category?: string; note?: string }) {
  fireEvent.click(await screen.findByRole("button", { name: button }));
  const form = await screen.findByRole("dialog", { name: sheet });
  fireEvent.change(within(form).getByLabelText(/Amount|金额/), { target: { value: fill.amount } });
  if (fill.currency) fireEvent.click(within(form).getByRole("button", { name: fill.currency }));
  if (fill.category) fireEvent.change(within(form).getByLabelText(/Category|分类/), { target: { value: fill.category } });
  if (fill.note) fireEvent.change(within(form).getByLabelText(/Note|备注/), { target: { value: fill.note } });
  fireEvent.click(within(form).getByRole("button", { name: /^(Log|记录)$/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("spending, income and budgets", () => {
  it("lets Lin log spending in yuan with a category, and shows the month against its budget and what was spent outside budgets", async () => {
    const server = new FakeServer();
    start(server);
    const month = await screen.findByTestId("month");
    expect(within(month).getByRole("heading", { level: 2, name: "December 2026" })).toBeTruthy();
    expect(within(month).getByText("Nothing spent or earned is logged here yet.")).toBeTruthy();

    // Her first log defines her Spending, then keeps the entry, in yuan, with its category and note.
    await logOnSheet("Log spending", "Log spending", { amount: "35", currency: "Chinese yuan", category: "food", note: "Noodles" });
    expect(sent(server)).toEqual([
      `POST /api/spaces/${PERSONAL}/metrics {"kind":"spending"}`,
      `POST /api/spaces/${PERSONAL}/metrics/k-new0000001/entries {"key":"…","day":"${TODAY}","value":3500,"currency":"CNY","tag":"food","note":"Noodles"}`,
    ]);
    expect(await screen.findByText("Logged.")).toBeTruthy();

    // A budget for food, and spending outside it.
    const spending = await screen.findByRole("region", { name: "Spending" });
    fireEvent.click(within(spending).getByRole("button", { name: "Add a budget" }));
    const budget = await screen.findByRole("dialog", { name: "New budget" });
    expect((within(budget).getByLabelText("Category") as HTMLSelectElement).value).toBe("food");
    fireEvent.change(within(budget).getByLabelText("Each month"), { target: { value: "1,000" } });
    fireEvent.click(within(budget).getByRole("button", { name: "Chinese yuan" }));
    fireEvent.click(within(budget).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await logOnSheet("Log spending", "Log spending", { amount: "120", currency: "Chinese yuan", category: "shopping" });
    expect(sent(server).slice(2)).toEqual([
      `PUT /api/spaces/${PERSONAL}/metrics/k-new0000001/budgets/food {"amount":100000,"currency":"CNY"}`,
      `POST /api/spaces/${PERSONAL}/metrics/k-new0000001/entries {"key":"…","day":"${TODAY}","value":12000,"currency":"CNY","tag":"shopping"}`,
    ]);

    await waitFor(() => expect(within(spending).getByText("CN¥155.00")).toBeTruthy());
    expect(within(spending).getByText("Spent this month")).toBeTruthy();
    const rows = within(within(spending).getByTestId("budgets")).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "All budgetsCN¥35.00 of CN¥1,000.00 · CN¥965.00 left",
      "Food & diningCN¥35.00 of CN¥1,000.00 · CN¥965.00 left",
    ]);
    expect(within(spending).getByTestId("outside-budgets").textContent).toBe("Spent outside budgets: CN¥120.00");
    // The month's entries, the newest first, each named by its category.
    expect(within(spending).getByText("Logged this month")).toBeTruthy();
    expect(within(spending).getAllByRole("listitem").filter((row) => row.hasAttribute("data-entry")).map((row) => row.textContent)).toEqual([
      "Dec 15 · ShoppingCN¥120.00",
      "Dec 15 · Food & diningNoodlesCN¥35.00",
    ]);
  });

  it("says the same in Chinese, where the sheet starts in yuan at the category she chose last", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    const spending = flowMetric("k-spending01", "spending");
    server.metrics.push({
      spaceId: PERSONAL,
      metric: spending,
      entries: [
        { id: "e-0000000001", metricId: spending.id, day: "2026-12-02", at: null, value: 12000, currency: "CNY", tag: "shopping", note: null, source: "hand", createdBy: LIN.id, createdAt: "2026-12-02T09:00:00.000Z", updatedAt: "2026-12-02T09:00:00.000Z" },
      ],
      budgets: [{ category: "food", amount: 100000, currency: "CNY" }],
    });
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "记支出" }));
    const form = await screen.findByRole("dialog", { name: "记支出" });
    expect(within(form).getByRole("button", { name: "人民币" }).getAttribute("aria-pressed")).toBe("true");
    expect((within(form).getByLabelText("分类") as HTMLSelectElement).value).toBe("shopping");
    expect(within(form).getByRole("option", { name: "餐饮" })).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("金额"), { target: { value: "３５" } });
    fireEvent.change(within(form).getByLabelText("分类"), { target: { value: "food" } });
    fireEvent.click(within(form).getByRole("button", { name: "记录" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("已记录。")).toBeTruthy();

    const section = screen.getByRole("region", { name: "支出" });
    expect(screen.getByRole("heading", { level: 2, name: "2026年12月" })).toBeTruthy();
    await waitFor(() => expect(within(section).getByText("¥155.00")).toBeTruthy());
    expect(within(section).getByText("本月支出")).toBeTruthy();
    expect(within(within(section).getByTestId("budgets")).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "全部预算已花 ¥35.00，预算 ¥1,000.00 · 还剩 ¥965.00",
      "餐饮已花 ¥35.00，预算 ¥1,000.00 · 还剩 ¥965.00",
    ]);
    expect(within(section).getByTestId("outside-budgets").textContent).toBe("预算外支出：¥120.00");
  });

  it("starts the sheet in the person's own currency, wants an amount above 0 and a day up to tomorrow, and keeps a log the connection dropped, to send it again with its key", async () => {
    const server = new FakeServer();
    server.metrics.push({ spaceId: PERSONAL, metric: flowMetric("k-income0001", "income"), entries: [], budgets: [] });
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Log income" }));
    const form = await screen.findByRole("dialog", { name: "Log income" });
    // In English, with no currency chosen: dollars; income starts at salary.
    expect(within(form).getByRole("button", { name: "US dollar" }).getAttribute("aria-pressed")).toBe("true");
    expect((within(form).getByLabelText("Category") as HTMLSelectElement).value).toBe("salary");
    expect(within(form).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Salary",
      "Bonus",
      "Investment income",
      "Interest",
      "Gift received",
      "Refund",
      "Other income",
    ]);
    const log = within(form).getByRole("button", { name: "Log" });
    fireEvent.click(log);
    expect(await within(form).findByText("Enter an amount above 0, such as 12.50.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "0" } });
    fireEvent.click(log);
    expect(await within(form).findByText("Enter an amount above 0, such as 12.50.")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "2,500.5" } });
    fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-12-17" } });
    fireEvent.click(log);
    expect(await within(form).findByText("A day can be logged up to tomorrow.")).toBeTruthy();
    expect(server.changes).toEqual([]);

    // Tomorrow is fine. The connection drops once: the log is kept on the device, and sent again once it is
    // back online, the same log with the same key.
    fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-12-16" } });
    server.dropEntries = 1;
    fireEvent.click(log);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Saved on this device. It is sent once Hearth reaches the server.")).toBeTruthy();
    expect(within(screen.getByTestId("queue-waiting")).getByText("Waiting to send")).toBeTruthy();
    const posts = () => server.changes.filter((change) => change.includes("/entries"));
    expect(posts()).toHaveLength(1);
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[0]).toBe(posts()[1]);
    expect(sent(server).at(-1)).toBe(`POST /api/spaces/${PERSONAL}/metrics/k-income0001/entries {"key":"…","day":"2026-12-16","value":250050,"currency":"USD","tag":"salary"}`);
    expect(server.metrics.map((kept) => kept.entries.length)).toEqual([1]);
    await waitFor(() => expect(screen.queryByTestId("queue-waiting")).toBeNull());
  });

  it("keeps Lin's first log once, and her Spending once, when the answer to it is lost and the device sends it again", async () => {
    const server = new FakeServer();
    // Her Spending is defined and the entry kept, but the connection drops before the answer comes.
    server.loseEntryAnswers = 1;
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Log spending" }));
    const form = await screen.findByRole("dialog", { name: "Log spending" });
    fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "35" } });
    fireEvent.click(within(form).getByRole("button", { name: "Chinese yuan" }));
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    // The log waits on the device; the page has loaded her new Spending meanwhile.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Saved on this device. It is sent once Hearth reaches the server.")).toBeTruthy();
    await screen.findByRole("region", { name: "Spending" });
    // Back online, the device sends it again, with its key: the server answers with the entry it kept.
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(server.changes).toHaveLength(3));
    await waitFor(() => expect(screen.queryByTestId("queue-waiting")).toBeNull());
    const posts = sent(server);
    expect(posts).toEqual([
      `POST /api/spaces/${PERSONAL}/metrics {"kind":"spending"}`,
      `POST /api/spaces/${PERSONAL}/metrics/k-new0000001/entries {"key":"…","day":"${TODAY}","value":3500,"currency":"CNY","tag":"food"}`,
      `POST /api/spaces/${PERSONAL}/metrics/k-new0000001/entries {"key":"…","day":"${TODAY}","value":3500,"currency":"CNY","tag":"food"}`,
    ]);
    expect(server.changes[1]).toBe(server.changes[2]);
    expect(server.metrics.map((kept) => kept.entries.length)).toEqual([1]);
  });

  it("logs to the Spending Lin's first log defined, not to a second, when the answer to defining it is lost", async () => {
    const server = new FakeServer();
    server.loseMetricAnswers = 1;
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Log spending" }));
    const form = await screen.findByRole("dialog", { name: "Log spending" });
    fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "35" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(await screen.findByText("That could not be logged. Try again.")).toBeTruthy();
    await screen.findByRole("region", { name: "Spending" });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Log spending" })).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(server)).toEqual([
      `POST /api/spaces/${PERSONAL}/metrics {"kind":"spending"}`,
      `POST /api/spaces/${PERSONAL}/metrics/k-new0000001/entries {"key":"…","day":"${TODAY}","value":3500,"currency":"USD","tag":"food"}`,
    ]);
    expect(server.metrics.map((kept) => kept.entries.length)).toEqual([1]);
  });

  it("offers a group's Spending its owners log to a member only when they are named on it", async () => {
    const server = new FakeServer();
    const household = flowMetric("k-household1", "spending", { name: "Household", loggers: "owners", people: [{ userId: LIN.id, mayLog: true }] });
    server.metrics.push({ spaceId: FAMILY, metric: household, entries: [], budgets: [] });
    // Kim sees it, as everyone in Family does, but is not named to log it.
    server.me = KIM;
    start(server, `/wealth/${FAMILY}`);
    expect(await screen.findByRole("region", { name: "Household" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log spending" })).toBeNull();
    cleanup();

    server.me = LIN;
    start(server, `/wealth/${FAMILY}`);
    expect(await screen.findByRole("button", { name: "Log spending" })).toBeTruthy();
  });

  it("keeps a closed Spending within reach, listed as closed, to be opened again", async () => {
    const server = new FakeServer();
    server.metrics.push({ spaceId: PERSONAL, metric: flowMetric("k-spending01", "spending"), entries: [], budgets: [] });
    start(server);
    const section = await screen.findByRole("region", { name: "Spending" });
    fireEvent.click(within(section).getByRole("button", { name: "Change Spending" }));
    const form = await screen.findByRole("dialog", { name: "Change Spending" });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Closed (kept for its history)" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("region", { name: "Spending" })).toBeNull());

    // Out of the month, it is listed as closed, and opened again from there.
    const closed = await screen.findByRole("region", { name: "Closed" });
    fireEvent.click(within(closed).getByRole("button", { name: "Change Spending" }));
    const again = await screen.findByRole("dialog", { name: "Change Spending" });
    fireEvent.click(within(again).getByRole("checkbox", { name: "Closed (kept for its history)" }));
    fireEvent.click(within(again).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("region", { name: "Spending" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Closed" })).toBeNull());
    // Its level goes with each change, as it is saved.
    expect(server.changes).toEqual([
      `PATCH /api/spaces/${PERSONAL}/metrics/k-spending01 {"name":null,"archived":true,"model":"log"}`,
      `PATCH /api/spaces/${PERSONAL}/metrics/k-spending01 {"name":null,"archived":false,"model":"log"}`,
    ]);
  });

  it("sets what Lin's own model may do with her Spending once it is there", async () => {
    const server = new FakeServer();
    server.metrics.push({ spaceId: PERSONAL, metric: flowMetric("k-spending01", "spending"), entries: [], budgets: [] });
    start(server);
    fireEvent.click(within(await screen.findByRole("region", { name: "Spending" })).getByRole("button", { name: "Change Spending" }));
    let form = await screen.findByRole("dialog", { name: "Change Spending" });
    const level = within(form).getByLabelText("Your model") as HTMLSelectElement;
    // Every metric starts at "Log only": her model may log it, and reads none of it.
    expect(level.value).toBe("log");
    expect([...level.options].map((option) => option.textContent)).toEqual(["Hidden", "Log only", "Log and read"]);
    expect(level.getAttribute("aria-describedby")).toBe(within(form).getByText("What your own model may do with it in the chat.").id);
    expect(within(form).getByText(/^A conversation keeps what was said in it\. Its numbers are sent to the model's service again with each later message there/)).toBeTruthy();
    fireEvent.change(level, { target: { value: "read" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.changes).toEqual([`PATCH /api/spaces/${PERSONAL}/metrics/k-spending01 {"name":null,"archived":false,"model":"read"}`]);

    // Opened again, it starts from what is saved.
    fireEvent.click(within(await screen.findByRole("region", { name: "Spending" })).getByRole("button", { name: "Change Spending" }));
    form = await screen.findByRole("dialog", { name: "Change Spending" });
    await waitFor(() => expect((within(form).getByLabelText("Your model") as HTMLSelectElement).value).toBe("read"));
  });

  it("starts the sheet at the category Lin chose last, not at the one of the latest day", async () => {
    const server = new FakeServer();
    const spending = flowMetric("k-spending01", "spending");
    const entry = (id: string, day: string, tag: string, createdAt: string, createdBy = LIN.id): Entry => ({
      id,
      metricId: spending.id,
      day,
      at: null,
      value: 1000,
      currency: "USD",
      tag,
      note: null,
      source: "hand",
      createdBy,
      createdAt,
      updatedAt: createdAt,
    });
    server.metrics.push({
      spaceId: PERSONAL,
      metric: spending,
      entries: [
        entry("e-0000000001", "2026-12-10", "food", "2026-12-10T12:00:00.000Z"),
        // Logged two days later for a day before: the category she chose last.
        entry("e-0000000002", "2026-12-05", "transport", "2026-12-12T08:00:00.000Z"),
      ],
      budgets: [],
    });
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Log spending" }));
    const form = await screen.findByRole("dialog", { name: "Log spending" });
    expect((within(form).getByLabelText("Category") as HTMLSelectElement).value).toBe("transport");
  });

  it("focuses the amount inside the tap's own handler, where a phone raises its keypad", async () => {
    const server = new FakeServer();
    const spending = flowMetric("k-spending01", "spending");
    const at = "2026-12-10T12:00:00.000Z";
    const entry: Entry = { id: "e-0000000001", metricId: spending.id, day: "2026-12-10", at: null, value: 1000, currency: "USD", tag: "food", note: null, source: "hand", createdBy: LIN.id, createdAt: at, updatedAt: at };
    server.metrics.push({ spaceId: PERSONAL, metric: spending, entries: [entry], budgets: [] });
    start(server);
    const region = await screen.findByRole("region", { name: "Spending" });
    await within(region).findByText("Logged this month");
    const button = screen.getByRole("button", { name: "Log spending" });

    // Tapped as a browser taps, outside React's test scheduling: what has the focus once the handler returns,
    // before any microtask, timer or later effect could move it.
    const focused = (() => {
      const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const before = scope.IS_REACT_ACT_ENVIRONMENT;
      scope.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        button.click();
        return document.activeElement;
      } finally {
        scope.IS_REACT_ACT_ENVIRONMENT = before;
      }
    })();
    const form = screen.getByRole("dialog", { name: "Log spending" });
    const amount = within(form).getByLabelText("Amount");
    expect(focused).toBe(amount);
    expect(amount.getAttribute("inputmode")).toBe("decimal");
    expect((within(form).getByLabelText("Category") as HTMLSelectElement).value).toBe("food");
  });

  it("changes and takes away a budget, and deletes an entry", async () => {
    const server = new FakeServer();
    const spending = flowMetric("k-spending01", "spending");
    server.metrics.push({
      spaceId: PERSONAL,
      metric: spending,
      entries: [{ id: "e-0000000001", metricId: spending.id, day: "2026-12-03", at: null, value: 4000, currency: "USD", tag: "food", note: null, source: "hand", createdBy: LIN.id, createdAt: "2026-12-03T09:00:00.000Z", updatedAt: "2026-12-03T09:00:00.000Z" }],
      budgets: [{ category: "food", amount: 30000, currency: "USD" }],
    });
    start(server);
    const section = await screen.findByRole("region", { name: "Spending" });
    fireEvent.click(within(section).getByRole("button", { name: "Change the budget for Food & dining" }));
    const form = await screen.findByRole("dialog", { name: "Change budget" });
    expect((within(form).getByLabelText("Each month") as HTMLInputElement).value).toBe("300");
    fireEvent.change(within(form).getByLabelText("Each month"), { target: { value: "35" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const budgetRows = () => within(section).queryAllByRole("listitem").filter((row) => row.hasAttribute("data-budget")).map((row) => row.textContent);
    await waitFor(() => expect(budgetRows()).toEqual(["All budgets$40.00 of $35.00 · $5.00 over", "Food & dining$40.00 of $35.00 · $5.00 over"]));

    fireEvent.click(within(section).getByRole("button", { name: "Delete the budget for Food & dining" }));
    await waitFor(() => expect(within(section).getByText("No budgets yet. Set the most to spend on a category each month.")).toBeTruthy());
    fireEvent.click(within(section).getByRole("button", { name: "Delete the entry of Dec 3" }));
    await waitFor(() => expect(within(section).getByText("$0.00")).toBeTruthy());
    expect(server.changes).toEqual([
      `PUT /api/spaces/${PERSONAL}/metrics/k-spending01/budgets/food {"amount":3500,"currency":"USD"}`,
      `DELETE /api/spaces/${PERSONAL}/metrics/k-spending01/budgets/food null`,
      `DELETE /api/spaces/${PERSONAL}/entries/e-0000000001 null`,
    ]);
  });

  it("shows money in both currencies as each one's own, then ≈ in the person's own at the space's rate", async () => {
    const server = new FakeServer();
    server.rates[PERSONAL] = 7.2;
    const spending = flowMetric("k-spending01", "spending");
    const entry = (id: string, value: number, currency: Currency): Entry => ({
      id,
      metricId: spending.id,
      day: "2026-12-10",
      at: null,
      value,
      currency,
      tag: "travel",
      note: null,
      source: "hand",
      createdBy: LIN.id,
      createdAt: "2026-12-10T09:00:00.000Z",
      updatedAt: "2026-12-10T09:00:00.000Z",
    });
    server.metrics.push({ spaceId: PERSONAL, metric: spending, entries: [entry("e-0000000001", 1000, "USD"), entry("e-0000000002", 7200, "CNY")], budgets: [] });
    start(server);
    const section = await screen.findByRole("region", { name: "Spending" });
    expect(await within(section).findByText("$10.00 + CN¥72.00 ≈ $20.00 at 7.2")).toBeTruthy();
  });

  it("lets a group's owners add Spending saying who sees and logs it, and its members log as it says", async () => {
    const server = new FakeServer();
    server.me = SAM;
    start(server, `/wealth/${FAMILY}`);
    const month = await screen.findByTestId("month");
    expect(within(month).getByText("Its owners add the spending and income the group keeps together.")).toBeTruthy();
    expect(within(month).queryByRole("button", { name: "Log spending" })).toBeNull();
    fireEvent.click(within(month).getByRole("button", { name: "Add spending" }));
    const form = await screen.findByRole("dialog", { name: "Add spending" });
    // What its members' models may do with it is chosen once it is there: it starts at "Log only".
    expect(within(form).queryByLabelText("Members' models")).toBeNull();
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Household" } });
    fireEvent.click(within(form).getByRole("button", { name: "Owners and chosen people" }));
    fireEvent.click(within(form).getByRole("checkbox", { name: "Lin Example" }));
    fireEvent.click(within(form).getByRole("button", { name: "Owners" }));
    fireEvent.click(within(form).getByRole("checkbox", { name: "Lin Example may log" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.changes).toEqual([
      `POST /api/spaces/${FAMILY}/metrics {"kind":"spending","name":"Household","seenBy":"listed","loggers":"owners","people":[{"userId":"u2","mayLog":true}]}`,
    ]);
    expect(await within(month).findByRole("region", { name: "Household" })).toBeTruthy();

    // Its owners also say what each member's own model may do with it in the group's chat.
    fireEvent.click(within(within(month).getByRole("region", { name: "Household" })).getByRole("button", { name: "Change Household" }));
    const change = await screen.findByRole("dialog", { name: "Change Household" });
    expect(within(change).queryByLabelText("Your model")).toBeNull();
    const level = within(change).getByLabelText("Members' models") as HTMLSelectElement;
    expect(level.value).toBe("log");
    expect(level.getAttribute("aria-describedby")).toBe(within(change).getByText("What each member's own model may do with it in this group's chat.").id);
    fireEvent.change(level, { target: { value: "hidden" } });
    fireEvent.click(within(change).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.changes[1]).toBe(
      `PATCH /api/spaces/${FAMILY}/metrics/k-new0000001 {"name":"Household","archived":false,"model":"hidden","seenBy":"listed","loggers":"owners","people":[{"userId":"u2","mayLog":true}]}`,
    );
    cleanup();

    // Lin, named, logs to it by hand whatever the models may; what she logged shows by her name.
    server.me = LIN;
    start(server, `/wealth/${FAMILY}`);
    const household = await screen.findByRole("region", { name: "Household" });
    expect(within(household).queryByRole("button", { name: "Add a budget" })).toBeNull();
    expect(within(household).queryByRole("button", { name: "Change Household" })).toBeNull();
    await logOnSheet("Log spending", "Log spending", { amount: "18", currency: "Chinese yuan", category: "groceries" });
    // Its total, and the entry.
    await waitFor(() => expect(within(household).getAllByText("CN¥18.00").length).toBe(2));
    expect(within(household).getByText("by Lin Example")).toBeTruthy();
    cleanup();

    // Kim, not chosen, does not see it, and has nothing to log to.
    server.me = KIM;
    start(server, `/wealth/${FAMILY}`);
    expect(await screen.findByText("Wealth could not be loaded.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log spending" })).toBeNull();
  });
});
