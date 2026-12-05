/**
 * "Rest days" on Me (docs/quantified.md, "Pages", step 10), drawn whole on
 * `/settings` against a stand-in for the server: the person's runs of rest
 * days, the latest first, with what each is for and why; one taken away;
 * "Add rest days" for every metric or one of their own open ones, with a
 * reason or none; and what cannot be kept refused before it is sent. In
 * English and in Chinese.
 */
import { MAX_REST_RUNS, type Metric, type RestDay, type Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";
import { restProblem } from "./rest-days";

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

const SLEEP = metricOf("k-sleep00001", "sleep");
const STEPS = metricOf("k-steps00001", "steps", { position: 1 });
const WEIGHT = metricOf("k-weight0001", "weight", { daily: "last", position: 2, archivedAt: "2026-11-20T08:00:00.000Z" });
const SPENDING = metricOf("k-spend00001", "spending", { position: 3 });

const restOf = (id: string, from: string, to: string, rest: Partial<RestDay> = {}): RestDay => ({
  id,
  from,
  to,
  metricId: null,
  reason: null,
  createdAt: "2026-11-01T08:00:00.000Z",
  ...rest,
});

/** A trip over the new year for every metric, and a day ill, kept for Sleep. */
const TRIP = restOf("r-trip000001", "2026-12-24", "2027-01-02", { reason: "travel" });
const ILL = restOf("r-ill0000001", "2026-11-10", "2026-11-10", { metricId: SLEEP.id, reason: "ill" });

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

/** Answers the session, the person's rest days and their metrics; keeps rest days added and taken away. */
class Server {
  readonly requests: string[] = [];
  readonly sent: string[] = [];
  /** The status a new run is refused with, or null. */
  refuse: number | null = null;
  /** Whether the person's metrics cannot be read. */
  failMetrics = false;

  constructor(
    readonly session: Session,
    public rest: RestDay[],
  ) {}

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? "GET";
    const path = String(input);
    this.requests.push(`${method} ${path}`);
    if (method !== "GET") this.sent.push(`${method} ${path}${init.body ? ` ${String(init.body)}` : ""}`);
    if (path === "/api/session") return json(this.session);
    if (path === "/api/me/model") return json(null);
    if (path === `/api/spaces/${PERSONAL}/metrics`) {
      if (this.failMetrics) return json({ error: { code: "internal", message: "Sample failure" } }, 500);
      return json({ metrics: [SLEEP, STEPS, WEIGHT, SPENDING] });
    }
    if (path === "/api/me/rest-days" && method === "GET") return json({ restDays: this.rest });
    if (path === "/api/me/rest-days" && method === "POST") {
      if (this.refuse !== null) return json({ error: { code: this.refuse === 409 ? "conflict" : "invalid_request", message: "Sample refusal" } }, this.refuse);
      const body = JSON.parse(String(init.body)) as { from: string; to: string; metricId?: string; reason?: RestDay["reason"] };
      const kept = restOf(`r-new${String(this.rest.length).padStart(7, "0")}`, body.from, body.to, { metricId: body.metricId ?? null, reason: body.reason ?? null });
      this.rest = [...this.rest, kept].sort((a, b) => (a.from < b.from ? 1 : -1));
      return json(kept, 201);
    }
    const gone = /^\/api\/me\/rest-days\/([^/]+)$/.exec(path);
    if (gone && method === "DELETE") {
      this.rest = this.rest.filter((run) => run.id !== gone[1]);
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: "not_found", message: "No such route." } }, 404);
  };
}

function start(rest: RestDay[], session: Session = sessionWith()): Server {
  const server = new Server(session, rest);
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/settings"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
  return server;
}

/** Each run listed, as its dates and what it is for. */
const listed = (card: HTMLElement) =>
  within(card)
    .queryAllByRole("listitem")
    .map((row) => [...row.querySelectorAll("span")].slice(0, 2).map((span) => span.textContent));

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

describe("restProblem", () => {
  it("wants both days, in order, and at most 366 of them", () => {
    expect(restProblem("", "2026-12-02")).toBe("rest.needDates");
    expect(restProblem("2026-12-02", "")).toBe("rest.needDates");
    expect(restProblem("2026-12-03", "2026-12-02")).toBe("rest.order");
    expect(restProblem("2026-12-02", "2026-12-02")).toBeNull();
    // 2028 is a leap year: 366 days from 1 January to 31 December.
    expect(restProblem("2028-01-01", "2028-12-31")).toBeNull();
    expect(restProblem("2026-01-01", "2027-01-02")).toBe("rest.tooLong");
  });
});

describe("Rest days on Me", () => {
  it("lists the person's rest days, the latest first, with what each is for and why, and takes one away", async () => {
    const server = start([TRIP, ILL]);
    const card = await screen.findByTestId("rest-days");
    expect(within(card).getByRole("heading", { level: 2, name: "Rest days" })).toBeTruthy();
    expect(within(card).getByText("Streaks skip these days.")).toBeTruthy();
    await waitFor(() =>
      expect(listed(card)).toEqual([
        ["Dec 24, 2026 to Jan 2, 2027", "Every metric · Travelling"],
        ["Nov 10, 2026", "Sleep · Ill"],
      ]),
    );

    fireEvent.click(within(card).getByRole("button", { name: "Remove the rest days Nov 10, 2026" }));
    expect(await within(card).findByText("Rest days removed.")).toBeTruthy();
    expect(server.sent).toEqual([`DELETE /api/me/rest-days/${ILL.id}`]);
    await waitFor(() => expect(listed(card)).toEqual([["Dec 24, 2026 to Jan 2, 2027", "Every metric · Travelling"]]));
    // Its button is gone: the focus is on the card's heading.
    expect(document.activeElement).toBe(within(card).getByRole("heading", { level: 2, name: "Rest days" }));
  });

  it("says each run taken away, also the second in a row, which a live region speaks only when its words change", async () => {
    const server = start([TRIP, ILL]);
    const card = await screen.findByTestId("rest-days");
    await waitFor(() => expect(listed(card)).toHaveLength(2));
    const status = within(card).getByRole("status");
    fireEvent.click(within(card).getByRole("button", { name: "Remove the rest days Nov 10, 2026" }));
    await waitFor(() => expect(status.textContent).toBe("Rest days removed."));
    await waitFor(() => expect(listed(card)).toHaveLength(1));
    const next = within(card).getByRole("button", { name: "Remove the rest days Dec 24, 2026 to Jan 2, 2027" });
    await waitFor(() => expect(next.hasAttribute("disabled")).toBe(false));
    fireEvent.click(next);
    expect(status.textContent).toBe("");
    await waitFor(() => expect(status.textContent).toBe("Rest days removed."));
    expect(server.sent).toEqual([`DELETE /api/me/rest-days/${ILL.id}`, `DELETE /api/me/rest-days/${TRIP.id}`]);
  });

  it("reads the person's own numbers again once a run is added or taken away, since their streaks skip rest days", async () => {
    const server = start([TRIP, ILL]);
    const card = await screen.findByTestId("rest-days");
    await waitFor(() => expect(listed(card)).toHaveLength(2));
    const numbersRead = () => server.requests.filter((request) => request === `GET /api/spaces/${PERSONAL}/metrics`).length;
    await waitFor(() => expect(numbersRead()).toBeGreaterThan(0));
    const before = numbersRead();
    fireEvent.click(within(card).getByRole("button", { name: "Remove the rest days Nov 10, 2026" }));
    expect(await within(card).findByText("Rest days removed.")).toBeTruthy();
    expect(numbersRead()).toBe(before + 1);
    fireEvent.click(within(card).getByRole("button", { name: "Add rest days" }));
    expect(await within(card).findByText("Rest days added.")).toBeTruthy();
    expect(numbersRead()).toBe(before + 2);
  });

  it("never says a run kept for one metric is for every metric, also while its metric cannot be read", async () => {
    const server = start([TRIP, ILL]);
    server.failMetrics = true;
    const card = await screen.findByTestId("rest-days");
    await waitFor(() => expect(listed(card)).toHaveLength(2));
    await waitFor(() => expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/metrics`));
    // The day ill is Sleep's alone: unnamed while Sleep is unknown, it is still not every metric's.
    await waitFor(() =>
      expect(listed(card)).toEqual([
        ["Dec 24, 2026 to Jan 2, 2027", "Every metric · Travelling"],
        ["Nov 10, 2026", "Ill"],
      ]),
    );
  });

  it("adds rest days for one open metric of the person's own, or every one, with a reason or none", async () => {
    const server = start([]);
    const card = await screen.findByTestId("rest-days");
    expect(await within(card).findByText("No rest days yet.")).toBeTruthy();
    const form = within(card).getByRole("form", { name: "Add rest days" });
    const first = within(form).getByLabelText("First day") as HTMLInputElement;
    const last = within(form).getByLabelText("Last day") as HTMLInputElement;
    // Today, the person's own, to start with.
    expect([first.value, last.value]).toEqual(["2026-12-02", "2026-12-02"]);
    const forWhat = within(form).getByRole("combobox", { name: "For" });
    await waitFor(() => expect(within(forWhat).getAllByRole("option").map((option) => option.textContent)).toEqual(["Every metric", "Sleep", "Steps"]));
    expect(within(within(form).getByRole("combobox", { name: "Reason" })).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "None",
      "Ill",
      "Travelling",
    ]);

    fireEvent.change(first, { target: { value: "2026-12-24" } });
    fireEvent.change(last, { target: { value: "2027-01-02" } });
    fireEvent.change(forWhat, { target: { value: SLEEP.id } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Reason" }), { target: { value: "travel" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add rest days" }));
    expect(await within(card).findByText("Rest days added.")).toBeTruthy();
    expect(server.sent).toEqual([`POST /api/me/rest-days {"from":"2026-12-24","to":"2027-01-02","metricId":"${SLEEP.id}","reason":"travel"}`]);
    await waitFor(() => expect(listed(card)).toEqual([["Dec 24, 2026 to Jan 2, 2027", "Sleep · Travelling"]]));

    fireEvent.change(forWhat, { target: { value: "" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Reason" }), { target: { value: "" } });
    fireEvent.change(first, { target: { value: "2026-12-05" } });
    fireEvent.change(last, { target: { value: "2026-12-05" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add rest days" }));
    await waitFor(() => expect(server.sent).toHaveLength(2));
    expect(server.sent[1]).toBe('POST /api/me/rest-days {"from":"2026-12-05","to":"2026-12-05"}');
    await waitFor(() =>
      expect(listed(card)).toEqual([
        ["Dec 24, 2026 to Jan 2, 2027", "Sleep · Travelling"],
        ["Dec 5, 2026", "Every metric"],
      ]),
    );
  });

  it("refuses what cannot be kept before it is sent, and says why the server did", async () => {
    const server = start([TRIP]);
    const card = await screen.findByTestId("rest-days");
    const form = within(card).getByRole("form", { name: "Add rest days" });
    const first = within(form).getByLabelText("First day") as HTMLInputElement;
    const last = within(form).getByLabelText("Last day") as HTMLInputElement;
    const add = within(form).getByRole("button", { name: "Add rest days" });

    fireEvent.change(first, { target: { value: "2026-12-10" } });
    fireEvent.change(last, { target: { value: "2026-12-09" } });
    fireEvent.click(add);
    expect(await within(card).findByText("The last day cannot come before the first.")).toBeTruthy();
    expect(first.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(last, { target: { value: "2027-12-11" } });
    fireEvent.click(add);
    expect(await within(card).findByText("One run of rest days holds 366 days at the most.")).toBeTruthy();

    fireEvent.change(last, { target: { value: "" } });
    fireEvent.click(add);
    expect(await within(card).findByText("Choose the first day and the last.")).toBeTruthy();
    expect(server.sent).toEqual([]);

    // The server keeps 50 runs at most: a 409 says so.
    server.refuse = 409;
    fireEvent.change(last, { target: { value: "2026-12-11" } });
    fireEvent.click(add);
    expect(await within(card).findByText("You keep 50 runs of rest days, the most there can be. Remove one first.")).toBeTruthy();
    expect(server.sent).toHaveLength(1);
    expect(first.getAttribute("aria-invalid")).toBeNull();
  });

  it("says a person keeps 50 runs at the most without asking the server", async () => {
    const runs = Array.from({ length: MAX_REST_RUNS }, (_, index) => {
      const day = `2026-${String(1 + Math.floor(index / 28)).padStart(2, "0")}-${String(1 + (index % 28)).padStart(2, "0")}`;
      return restOf(`r-${String(index).padStart(10, "0")}`, day, day);
    });
    const server = start(runs);
    const card = await screen.findByTestId("rest-days");
    await waitFor(() => expect(listed(card)).toHaveLength(MAX_REST_RUNS));
    fireEvent.click(within(card).getByRole("button", { name: "Add rest days" }));
    expect(await within(card).findByText("You keep 50 runs of rest days, the most there can be. Remove one first.")).toBeTruthy();
    expect(server.sent).toEqual([]);
  });

  it("speaks the reader's language", async () => {
    start([TRIP, ILL], sessionWith({ locale: "zh" }));
    const card = await screen.findByTestId("rest-days");
    expect(within(card).getByRole("heading", { level: 2, name: "休息日" })).toBeTruthy();
    expect(within(card).getByText("连续天数会跳过这些天。")).toBeTruthy();
    await waitFor(() =>
      expect(listed(card)).toEqual([
        ["2026年12月24日 至 2027年1月2日", "所有指标 · 出行"],
        ["2026年11月10日", "睡眠 · 生病"],
      ]),
    );
    expect(within(card).getByRole("button", { name: "删除休息日 2026年11月10日" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "添加休息日" })).toBeTruthy();
  });
});
