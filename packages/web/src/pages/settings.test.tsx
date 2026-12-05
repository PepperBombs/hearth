/**
 * The Appearance card in Settings: besides the theme and the language, each
 * person's units, jin, currency for totals and time zone
 * (docs/quantified.md, "Days, weeks and units"), saved with them on the
 * server. And signing out (docs/quantified.md, "Offline, a cold start, and
 * signing in"): asked first when entries wait on the device, then the
 * device forgets the person and Cloudflare Access signs them out. The whole
 * web app is drawn against a stand-in for the server; the device's zone is
 * `TZ`'s, UTC unless a test moves it.
 */
import type { PreferencesPatch, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { leaveFor } from "../lib/reload";
import { ROUTER_OPTIONS } from "../lib/router";
import { ApiRequestError } from "../session/api";
import { Device } from "../session/device";
import { memoryStore, type Waiting } from "../session/device-store";

vi.mock("../lib/reload", async (original) => ({ ...(await original<typeof import("../lib/reload")>()), leaveFor: vi.fn() }));

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

class FakeServer {
  user: Session["user"] = {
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
  };
  /** Every change saved with PATCH /api/me, in order. */
  saved: PreferencesPatch[] = [];
  /** How many changes were asked for, refused ones included. */
  asked = 0;
  /** Answer every change with a server error. */
  refuse = false;
  /** While set, a change is answered only once it settles. */
  held: Promise<void> | null = null;

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const path = String(input);
    if (path === "/api/session") {
      const me = { id: this.user.id, name: this.user.name, role: "owner" as const };
      const session: Session = {
        user: this.user,
        spaces: [{ id: "space-personal", kind: "personal", name: "", role: "owner", assistant: "none", members: [me] }],
        canCreateGroups: false,
        canInvitePeople: false,
        version: "test",
      };
      return json(200, session);
    }
    if (path === "/api/me" && init.method === "PATCH") {
      this.asked += 1;
      await this.held;
      if (this.refuse) return json(500, { error: { code: "internal", message: "Sample failure" } });
      const patch = JSON.parse(String(init.body)) as PreferencesPatch;
      this.saved.push(patch);
      this.user = { ...this.user, ...patch };
      return json(200, this.user);
    }
    if (path === "/api/me/model") return json(200, null);
    return json(404, { error: { code: "not_found", message: "No such route." } });
  };
}

function startSettings(server: FakeServer, device?: Device) {
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/settings"]}>
      <App queryClient={new QueryClient()} device={device} />
    </MemoryRouter>,
  );
}

async function appearance(server: FakeServer): Promise<HTMLElement> {
  startSettings(server);
  const heading = await screen.findByRole("heading", { level: 2, name: /^(Appearance|外观)$/ });
  return heading.closest("section")!;
}

/** The label of the pressed choice in a row of choices. */
const pressed = (card: HTMLElement, group: string) =>
  within(within(card).getByRole("group", { name: group }))
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(leaveFor).mockClear();
});

describe("the Appearance card", () => {
  it("saves the person's units, jin and currency, each as it is chosen", async () => {
    const server = new FakeServer();
    const card = await appearance(server);
    expect(pressed(card, "Units")).toEqual(["Metric (kg, km)"]);
    expect(pressed(card, "Currency for totals")).toEqual(["US dollar"]);

    fireEvent.click(within(card).getByRole("button", { name: "US (lb, mi)" }));
    // Shown at once, while it is sent.
    expect(pressed(card, "Units")).toEqual(["US (lb, mi)"]);
    fireEvent.click(within(card).getByRole("checkbox", { name: "Body weight in jin (斤)" }));
    fireEvent.click(within(card).getByRole("button", { name: "Chinese yuan" }));
    await waitFor(() => expect(server.saved).toEqual([{ units: "us" }, { jin: true }, { currency: "CNY" }]));
    await waitFor(() => expect(pressed(card, "Currency for totals")).toEqual(["Chinese yuan"]));
    expect(pressed(card, "Units")).toEqual(["US (lb, mi)"]);
    expect((within(card).getByRole("checkbox", { name: "Body weight in jin (斤)" }) as HTMLInputElement).checked).toBe(true);
    expect(within(card).getByRole("checkbox", { name: "Body weight in jin (斤)" }).getAttribute("aria-describedby")).toBeTruthy();
    expect(within(card).getByText("A jin is half a kilogram.")).toBeTruthy();
    expect(server.user).toMatchObject({ units: "us", jin: true, currency: "CNY" });
  });

  it("shows totals in yuan to a person reading Chinese, until they choose a currency", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, locale: "zh" };
    const card = await appearance(server);
    expect(pressed(card, "合计用的币种")).toEqual(["人民币"]);
    expect(pressed(card, "单位")).toEqual(["公制（千克、千米）"]);
    expect(within(card).getByRole("checkbox", { name: "体重用斤" })).toBeTruthy();
    expect(within(card).getByText("UTC，来自这台设备")).toBeTruthy();
    expect(server.saved).toEqual([]);
  });

  it("puts back a choice the server refused, and says so", async () => {
    const server = new FakeServer();
    server.refuse = true;
    const card = await appearance(server);
    fireEvent.click(within(card).getByRole("button", { name: "US (lb, mi)" }));
    expect(await within(card).findByText("That change could not be saved. Try again.")).toBeTruthy();
    expect(pressed(card, "Units")).toEqual(["Metric (kg, km)"]);

    // A choice that goes through clears it.
    server.refuse = false;
    fireEvent.click(within(card).getByRole("button", { name: "Chinese yuan" }));
    await waitFor(() => expect(within(card).queryByText("That change could not be saved. Try again.")).toBeNull());
    await waitFor(() => expect(server.saved).toEqual([{ currency: "CNY" }]));
  });

  it("shows the time zone the person's days follow, from this device", async () => {
    const server = new FakeServer();
    const card = await appearance(server);
    expect(within(card).getByText("Time zone")).toBeTruthy();
    expect(within(card).getByText("UTC, from this device")).toBeTruthy();
    expect(within(card).getByText("Your days follow it, so that “today” is the same on every device.")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Follow this device" })).toBeNull();
  });

  it("follows this device when asked, from a zone another device set", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, timeZone: "Asia/Shanghai" };
    env.TZ = "America/Los_Angeles";
    const card = await appearance(server);
    const zone = within(card).getByTestId("time-zone");
    expect(within(zone).getByText("Asia/Shanghai")).toBeTruthy();
    expect(within(zone).getByText("This device is in America/Los_Angeles. Your days follow Asia/Shanghai.")).toBeTruthy();
    fireEvent.click(within(zone).getByRole("button", { name: "Follow this device" }));
    expect(await within(zone).findByText("America/Los_Angeles, from this device")).toBeTruthy();
    expect(server.saved).toEqual([{ timeZone: "America/Los_Angeles" }]);
  });

  it("says the days follow UTC while no zone is set, and offers this device's", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, timeZone: null };
    // The zone the web app sends at once is refused, as by a server that does not know it.
    server.refuse = true;
    const card = await appearance(server);
    await waitFor(() => expect(server.asked).toBe(1));
    const zone = within(card).getByTestId("time-zone");
    expect(within(zone).getByText("Not set yet. Until it is, your days follow UTC.")).toBeTruthy();
    server.refuse = false;
    fireEvent.click(within(zone).getByRole("button", { name: "Follow this device" }));
    expect(await within(zone).findByText("UTC, from this device")).toBeTruthy();
    expect(server.saved).toEqual([{ timeZone: "UTC" }]);
  });
});

describe("signing out", () => {
  /** An entry Sam logged on this device that the server has not taken. */
  const waiting = (key: string): Waiting => ({
    id: key,
    userId: "u1",
    spaceId: "space-personal",
    at: 1,
    send: { kind: "entry", metricId: "k-sleep00001", body: { key, day: "2026-12-03", value: 450 } },
  });

  const devices: Device[] = [];
  afterEach(() => {
    for (const device of devices.splice(0)) device.queue.stop();
  });

  /** A device whose sends get no answer, holding Sam's entries and one of Lin's, who shares it. */
  async function deviceHolding(keys: string[]): Promise<Device> {
    const device = new Device(memoryStore(), () => Promise.reject(new ApiRequestError("network", 0, "The server could not be reached.")));
    devices.push(device);
    for (const key of keys) await device.store.putWaiting(waiting(key));
    await device.store.putWaiting({ ...waiting("key-lin"), userId: "u2", spaceId: "space-lin" });
    return device;
  }

  const signOutButton = () => screen.findByRole("button", { name: /^(Sign out|Signing out…)$/ });

  it("asks first when entries wait on the device, then forgets Sam's and signs him out of Cloudflare Access", async () => {
    const device = await deviceHolding(["key-1", "key-2"]);
    startSettings(new FakeServer(), device);
    await screen.findByTestId("queue-waiting");
    const button = await signOutButton();
    // No link: one opened in a new tab would sign Sam out of Cloudflare Access with nothing on the device forgotten.
    expect(screen.queryByRole("link", { name: "Sign out" })).toBeNull();
    expect(document.querySelector('a[href="/cdn-cgi/access/logout"]')).toBeNull();

    fireEvent.click(button);
    const asked = await screen.findByRole("dialog", { name: "2 entries have not been sent. Sign out anyway?" });
    expect(within(asked).getByText("Signing out clears what waits on this device, with everything else Hearth keeps here.")).toBeTruthy();
    // Cancel: nothing is forgotten, and nobody leaves.
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await device.store.waiting()).map((item) => item.id).sort()).toEqual(["key-1", "key-2", "key-lin"]);
    expect(leaveFor).not.toHaveBeenCalled();

    fireEvent.click(button);
    const again = await screen.findByRole("dialog", { name: "2 entries have not been sent. Sign out anyway?" });
    fireEvent.click(within(again).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(vi.mocked(leaveFor).mock.calls).toEqual([["/cdn-cgi/access/logout"]]));
    expect(button.textContent).toBe("Signing out…");
    // Lin's entry stays, to be sent when she is signed in again.
    expect((await device.store.waiting()).map((item) => item.id)).toEqual(["key-lin"]);
    expect(await device.store.kept()).toBeNull();
  });

  it("asks of one entry, in Chinese too", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, locale: "zh" };
    startSettings(server, await deviceHolding(["key-1"]));
    await screen.findByTestId("queue-waiting");
    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
    const asked = await screen.findByRole("dialog", { name: "还有 1 条记录没有发送。仍要退出吗？" });
    expect(within(asked).getByRole("button", { name: "取消" })).toBeTruthy();
    expect(within(asked).getByRole("button", { name: "退出登录" })).toBeTruthy();
  });

  it("asks of an entry another tab kept on the device after this page last read it", async () => {
    const device = await deviceHolding([]);
    startSettings(new FakeServer(), device);
    const button = await signOutButton();
    await waitFor(() => expect(device.queue.getState().live).toBe(true));
    // Sam logs in another tab of Hearth while the connection is down: it waits on the device this page shares.
    await device.store.putWaiting(waiting("key-other-tab"));
    fireEvent.click(button);
    const asked = await screen.findByRole("dialog", { name: "1 entry has not been sent. Sign out anyway?" });
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(leaveFor).not.toHaveBeenCalled();
    expect((await device.store.waiting()).map((item) => item.id).sort()).toEqual(["key-lin", "key-other-tab"]);
  });

  it("keeps nothing of Sam on the device when a change he made is answered after he signed out", async () => {
    const server = new FakeServer();
    let answer = () => {};
    server.held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const device = await deviceHolding([]);
    const keepSession = vi.spyOn(device, "keepSession");
    startSettings(server, device);
    const heading = await screen.findByRole("heading", { level: 2, name: "Appearance" });
    await waitFor(async () => expect((await device.store.kept())?.userId).toBe("u1"));
    // Sam picks US units, and signs out while the change is on its way.
    fireEvent.click(within(heading.closest("section")!).getByRole("button", { name: "US (lb, mi)" }));
    fireEvent.click(await signOutButton());
    await waitFor(() => expect(vi.mocked(leaveFor).mock.calls).toEqual([["/cdn-cgi/access/logout"]]));
    expect(await device.store.kept()).toBeNull();

    // The page is still there until Access answers: the change is answered now, and the session it changed is kept no more.
    const before = keepSession.mock.calls.length;
    answer();
    await waitFor(() => expect(keepSession.mock.calls.length).toBeGreaterThan(before));
    await Promise.all(keepSession.mock.results.map((result) => result.value));
    expect(await device.store.kept()).toBeNull();
    expect(device.getCopy()).toBeNull();
  });

  it("signs Sam out of his other pages of Hearth in this browser too: they forget him, log nothing more and leave", async () => {
    vi.stubGlobal("fetch", new FakeServer().fetch);
    const store = memoryStore();
    const noAnswer = () => Promise.reject(new ApiRequestError("network", 0, "The server could not be reached."));
    const [here, there] = [new Device(store, noAnswer), new Device(store, noAnswer)];
    devices.push(here, there);
    const open = (device: Device) =>
      render(
        <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/settings"]}>
          <App queryClient={new QueryClient()} device={device} />
        </MemoryRouter>,
      ).container;
    const page = open(here);
    open(there);
    await waitFor(() => expect(there.queue.getState()).toMatchObject({ userId: "u1", live: true }));

    fireEvent.click(await within(page).findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(vi.mocked(leaveFor).mock.calls).toEqual([["/cdn-cgi/access/logout"], ["/cdn-cgi/access/logout"]]));
    // Whoever picks up the other page cannot log as Sam into what his sign-out cleared.
    const late = { spaceId: "space-personal", send: waiting("key-late").send };
    await expect(there.queue.log(late, 0)).rejects.toThrow();
    expect(await store.waiting()).toEqual([]);
    expect(there.getCopy()).toBeNull();
  });

  it("signs out at once when nothing waits", async () => {
    const device = await deviceHolding([]);
    startSettings(new FakeServer(), device);
    fireEvent.click(await signOutButton());
    await waitFor(() => expect(vi.mocked(leaveFor).mock.calls).toEqual([["/cdn-cgi/access/logout"]]));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((await device.store.waiting()).map((item) => item.id)).toEqual(["key-lin"]);
  });
});
