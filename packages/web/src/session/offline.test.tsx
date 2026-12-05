/**
 * A cold start with no network (docs/quantified.md, "Offline, a cold start,
 * and signing in"; step 11 is done when an entry logged offline arrives
 * once, and a cold start offline still logs): Hearth starts from the copy
 * this device kept of the last session and its Today's metrics, marked
 * "Offline", logs into the queue on the person's own today, and once the
 * server answers sends the entry once, with the key and the day it was
 * logged on, however late. It does the same when the first answer is long
 * in coming, as on a network that drops what it sends. With no copy, it
 * says it could not load, as before. The whole web app is drawn against a
 * stand-in for the server, which keeps an entry once by its key.
 */
import type { Metric, NewEntryRequest, Session, Today, TodayTile } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";
import { Device } from "./device";
import { memoryStore } from "./device-store";
import { SESSION_QUERY_KEY } from "./session";
import { COPY_WAIT_MS, RECHECK_MS } from "./session-gate";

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
const WATER = metricOf("k-water00001", "own", { name: "Cups of water", unit: "cups", color: "teal", position: 1 });
/** Lin's, who shares the device. */
const STEPS = metricOf("k-steps00001", "steps", { color: "green" });

/** Sam, whose days follow Asia/Shanghai. */
const SAMS_SESSION: Session = {
  user: { id: "u1", email: "sam@example.com", name: "Sam Example", locale: "en", theme: "light", timeZone: "Asia/Shanghai", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
  spaces: [{ id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: "u1", name: "Sam Example", role: "owner" }] }],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "test",
};

/** Lin, who signs in on the same device. */
const LINS_SESSION: Session = {
  user: { id: "u2", email: "lin@example.com", name: "Lin Example", locale: "en", theme: "light", timeZone: "Asia/Shanghai", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
  spaces: [{ id: "space-lin", kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: "u2", name: "Lin Example", role: "owner" }] }],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "test",
};

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** Stands in for the server, and for the network to it: down, it answers nothing. */
class Server {
  /** Whether the network is down: every request fails with no answer. */
  down = true;
  /** How many requests for the session wait for ever, as on a network that drops them, until given up. */
  hangSessions = 0;
  /** Who is signed in on the device: Sam, unless Lin signed in since, or Kim, whom nobody has invited. */
  signedIn: "sam" | "lin" | "kim" = "sam";
  /** What was logged, as "path body", in order. */
  readonly sent: string[] = [];
  /** Entries kept, by key, once each. */
  private readonly entries = new Map<string, { metricId: string; day: string; value: number }>();

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    if (this.down) throw new TypeError("Failed to fetch");
    const path = String(input);
    const method = init.method ?? "GET";
    if (path === "/api/session") {
      if (this.hangSessions > 0) {
        this.hangSessions -= 1;
        return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
      }
    }
    if (this.signedIn === "kim") return json({ error: { code: "not_a_member", message: "Sample" } }, 403);
    if (path === "/api/session") return json(this.signedIn === "sam" ? SAMS_SESSION : LINS_SESSION);
    if (path === "/api/today") return json(this.signedIn === "sam" ? this.today() : this.linsToday());
    if (path === `/api/spaces/${PERSONAL}/github`) return json({ error: { code: "not_found", message: "Sample" } }, 404);
    if (path === "/api/me/rest-days") return json({ restDays: [] });
    const logged = new RegExp(`^/api/spaces/${PERSONAL}/metrics/([^/]+)/entries$`).exec(path);
    if (logged && method === "POST") {
      this.sent.push(`${path} ${String(init.body)}`);
      const body = JSON.parse(String(init.body)) as NewEntryRequest;
      const kept = this.entries.get(body.key);
      if (!kept) this.entries.set(body.key, { metricId: logged[1] ?? "", day: body.day, value: body.value });
      const entry = this.entries.get(body.key)!;
      return json(
        {
          id: `e-${String(this.entries.size).padStart(10, "0")}`,
          metricId: entry.metricId,
          day: entry.day,
          at: null,
          value: entry.value,
          currency: null,
          tag: null,
          note: null,
          source: "hand",
          createdBy: SAMS_SESSION.user.id,
          createdAt: "2026-12-02T20:05:00.000Z",
          updatedAt: "2026-12-02T20:05:00.000Z",
        },
        kept ? 200 : 201,
      );
    }
    return json({ error: { code: "not_found", message: "No such route." } }, 404);
  };

  /** Lin's Today on 3 December: nothing logged. */
  private linsToday(): Today {
    return {
      today: "2026-12-03",
      spaceId: "space-lin",
      tiles: [{ metric: STEPS, value: null, days: [], period: null, last: null, streak: { per: "day", current: 0, best: 0 } }],
      notLogged: [STEPS.id],
      wealth: { accounts: 0, rate: null, worth: null, line: null },
      thisWeek: [],
    };
  }

  /** Sam's Today on 3 December, with what was kept. */
  private today(): Today {
    const tiles: TodayTile[] = [SLEEP, WATER].map((metric) => {
      const values = [...this.entries.values()].filter((entry) => entry.metricId === metric.id && entry.day === "2026-12-03");
      const value = values.length > 0 ? values.reduce((sum, entry) => sum + entry.value, 0) : null;
      return { metric, value, days: [], period: null, last: value, streak: { per: "day", current: 0, best: 0 } };
    });
    return {
      today: "2026-12-03",
      spaceId: PERSONAL,
      tiles,
      notLogged: tiles.filter((tile) => tile.value === null).map((tile) => tile.metric.id),
      wealth: { accounts: 0, rate: null, worth: null, line: null },
      thisWeek: [],
    };
  }
}

let online = false;

/** A device that kept Sam's last session and his Today's metrics. */
async function samsDevice(): Promise<Device> {
  const device = new Device(memoryStore());
  await device.store.keep({ userId: SAMS_SESSION.user.id, session: SAMS_SESSION, metrics: [SLEEP, WATER] });
  return device;
}

function start(server: Server, device: Device, at = "/") {
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={[at]}>
      <App queryClient={new QueryClient()} device={device} />
    </MemoryRouter>,
  );
}

/** Logs a night's sleep on the sheet, in two taps and a number. */
async function logSleep(hours: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Log Sleep" }));
  const sheet = await screen.findByRole("dialog", { name: "Log Sleep" });
  fireEvent.change(within(sheet).getByLabelText("Hours"), { target: { value: hours } });
  fireEvent.click(within(sheet).getByRole("button", { name: "Log" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

const devices: Device[] = [];

beforeEach(() => {
  online = false;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
});

afterEach(() => {
  cleanup();
  for (const device of devices.splice(0)) device.queue.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "onLine");
});

describe("a cold start with no network", () => {
  it("starts from the device's copy, marked Offline, logs into the queue, and sends the entry once when back online, on the day it was logged", async () => {
    // 04:00 on 3 December in Sam's zone, Asia/Shanghai; still the 2nd in UTC, the device's.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
    const server = new Server();
    const device = await samsDevice();
    devices.push(device);
    start(server, device);

    expect(await screen.findByText("Offline")).toBeTruthy();
    expect(screen.getByTestId("offline-card").textContent).toContain("Hearth cannot reach the server");
    const mine = await screen.findByRole("region", { name: "Your metrics" });
    expect(within(mine).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Sleep", "Cups of water"]);

    await logSleep("7.5");
    expect(await screen.findByText("Saved on this device. It is sent once Hearth reaches the server.")).toBeTruthy();
    expect(screen.getByTestId("queue-waiting").textContent).toBe("Waiting to send: 1 entry is kept on this device.");
    expect(within(mine).getByText("Waiting to send: 7.5 h")).toBeTruthy();
    expect(server.sent).toEqual([]);

    // Back online an hour later: the session is answered, then the entry is sent, once, on the day it was logged.
    vi.setSystemTime(new Date("2026-12-02T21:00:00.000Z"));
    server.down = false;
    online = true;
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]).toMatch(new RegExp(`^/api/spaces/${PERSONAL}/metrics/${SLEEP.id}/entries \\{"key":"[0-9a-f]{32}","day":"2026-12-03","value":450\\}$`));
    const logged = await screen.findByRole("region", { name: "Logged today" });
    expect(within(logged).getByText("7.5 h")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Offline")).toBeNull());
    expect(screen.queryByTestId("queue-waiting")).toBeNull();
    expect(device.queue.getState().waiting).toEqual([]);
    expect(server.sent).toHaveLength(1);
  });

  it("adds one to a count of one's own on its tile into the queue, with no Undo until the server has it", async () => {
    const server = new Server();
    const device = await samsDevice();
    devices.push(device);
    start(server, device);
    const mine = await screen.findByRole("region", { name: "Your metrics" });
    fireEvent.click(within(mine).getByRole("button", { name: "Add 1 to Cups of water" }));
    expect(await screen.findByText("Added 1 to Cups of water on this device. It is sent once Hearth reaches the server.")).toBeTruthy();
    expect(within(mine).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(within(mine).getByText("Waiting to send: 1 cups")).toBeTruthy();

    server.down = false;
    online = true;
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]).toMatch(/"value":1\}$/);
  });

  it("says Hearth could not load when the device kept no copy", async () => {
    const server = new Server();
    const device = new Device(memoryStore());
    devices.push(device);
    start(server, device);
    expect(await screen.findByText("Hearth could not load", { selector: "h1" })).toBeTruthy();
    expect(screen.queryByText("Offline")).toBeNull();
  });
});

describe("a start whose first answer is long in coming", () => {
  it("starts from the device's copy after a few seconds, logs into the queue, and sends once a later request is answered", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
    const server = new Server();
    // The network takes what Hearth sends and drops it: nothing comes back, and the request never ends.
    server.down = false;
    online = true;
    server.hangSessions = 1;
    const device = await samsDevice();
    devices.push(device);
    start(server, device);
    expect(screen.queryByText("Offline")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(COPY_WAIT_MS));
    expect(await screen.findByText("Offline")).toBeTruthy();

    await logSleep("8");
    expect(await screen.findByText("Saved on this device. It is sent once Hearth reaches the server.")).toBeTruthy();
    expect(server.sent).toEqual([]);

    // Asked again half a minute on, the session is answered: the entry is sent, once.
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
    await waitFor(() => expect(server.sent).toHaveLength(1));
    expect(server.sent[0]).toMatch(/"day":"2026-12-03","value":480\}$/);
    await waitFor(() => expect(screen.queryByText("Offline")).toBeNull());
    expect(server.sent).toHaveLength(1);
  });
});

describe("the server answering after a start from the copy", () => {
  it("reads anew what a page asked while the server could not be reached, without the person asking again", async () => {
    // The device is online, but the server cannot be reached: Hearth starts on Me from the copy, and its rest days cannot load.
    online = true;
    const server = new Server();
    const device = await samsDevice();
    devices.push(device);
    start(server, device, "/settings");
    expect(await screen.findByText("Rest days could not be loaded.", undefined, { timeout: 8000 })).toBeTruthy();

    // The session, asked again, is answered: the rest days are read anew.
    server.down = false;
    act(() => void window.dispatchEvent(new Event("online")));
    expect(await screen.findByText("No rest days yet.", undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText("Rest days could not be loaded.")).toBeNull();
  }, 20_000);
});

describe("a device two people use", () => {
  it("leaves the copy once the server says whoever is signed in is no member: Kim, whom nobody invited, is not shown Sam's Today", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
    const server = new Server();
    server.down = false;
    online = true;
    // Kim signs in on Sam's device, and the first answer is long in coming: Hearth starts from Sam's copy.
    server.signedIn = "kim";
    server.hangSessions = 1;
    const device = await samsDevice();
    devices.push(device);
    start(server, device);
    await act(() => vi.advanceTimersByTimeAsync(COPY_WAIT_MS));
    expect(await screen.findByRole("button", { name: "Log Sleep" })).toBeTruthy();

    // Asked again, the server answers that she is no member: Sam's copy is not hers to see or log into.
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
    expect(await screen.findByRole("heading", { name: "You are not a member yet" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log Sleep" })).toBeNull();
    expect(screen.queryByText("Offline")).toBeNull();
    // It stays on the device for Sam.
    expect((await device.store.kept())?.userId).toBe(SAMS_SESSION.user.id);
  });

  it("keeps the metrics of the person drawn alone: a Today answered for someone who signed in since, in another tab, is not kept as theirs", async () => {
    const server = new Server();
    server.down = false;
    online = true;
    const store = memoryStore();
    const device = new Device(store);
    devices.push(device);
    const client = new QueryClient();
    vi.stubGlobal("fetch", server.fetch);
    render(
      <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/"]}>
        <App queryClient={client} device={device} />
      </MemoryRouter>,
    );
    // Sam's page keeps his session and his Today's metrics for a start offline.
    await waitFor(async () => expect((await store.kept())?.metrics.map((metric) => metric.id)).toEqual([SLEEP.id, WATER.id]));

    // His sign-in ends, and Lin signs in on the device in another tab, which keeps her copy.
    server.signedIn = "lin";
    await store.keep({ userId: LINS_SESSION.user.id, session: LINS_SESSION, metrics: [STEPS] });
    // Sam's page, still open, reads Today again, and the server answers as Lin.
    await act(() => client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== SESSION_QUERY_KEY[0] }));
    await screen.findByRole("button", { name: "Log Steps" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    // Her copy is as her tab kept it: her metrics are not kept as Sam's, nor his session in place of hers.
    expect(await store.kept()).toEqual({ userId: LINS_SESSION.user.id, session: LINS_SESSION, metrics: [STEPS] });
  });
});
