/**
 * Each person's days follow their own time zone (docs/quantified.md, "Days,
 * weeks and units"): while they have none, the web app sets it from the
 * browser; a device in another zone asks once for that pair, "Follow this
 * device" or "Keep", so that two devices never flip it. The whole web app is
 * drawn against a stand-in for the server; the device's zone is `TZ`'s,
 * which test-setup.ts puts back to UTC after each test.
 */
import type { PreferencesPatch, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { ROUTER_OPTIONS } from "../../lib/router";

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

/** This device is in `zone` from now on, as a laptop that travelled. */
const deviceIn = (zone: string) => {
  env.TZ = zone;
};

class FakeServer {
  user: Session["user"] = {
    id: "u1",
    email: "lin@example.com",
    name: "Lin Example",
    locale: "en",
    theme: "light",
    timeZone: "Asia/Shanghai",
    units: "metric",
    jin: false,
    currency: null,
    leaderboardsHidden: false,
  };
  /** Every change asked for with PATCH /api/me, saved or not. */
  asked: PreferencesPatch[] = [];
  /** Answer every change with a server error. */
  refuse = false;

  session(): Session {
    return {
      user: this.user,
      spaces: [{ id: "space-personal", kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: this.user.id, name: this.user.name, role: "owner" }] }],
      canCreateGroups: false,
      canInvitePeople: false,
      version: "test",
    };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const path = String(input);
    if (path === "/api/session") return json(200, this.session());
    if (path === "/api/me" && init.method === "PATCH") {
      const patch = JSON.parse(String(init.body)) as PreferencesPatch;
      this.asked.push(patch);
      if (this.refuse) return json(500, { error: { code: "internal", message: "Sample failure" } });
      this.user = { ...this.user, ...patch };
      return json(200, this.user);
    }
    return json(404, { error: { code: "not_found", message: "No such route." } });
  };
}

function start(server: FakeServer, path = "/") {
  vi.stubGlobal("fetch", server.fetch);
  return render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={[path]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
}

/** The question at the top of every page, if it is asked. */
const question = () => document.querySelector<HTMLElement>("[data-zone-question]");
const asked = () => waitFor(() => expect(question()).not.toBeNull());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a person with no time zone yet", () => {
  it("gets this device's, once, without being asked", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, timeZone: null };
    deviceIn("America/Los_Angeles");
    start(server, "/settings");
    await waitFor(() => expect(server.asked).toEqual([{ timeZone: "America/Los_Angeles" }]));
    const zone = await screen.findByText("America/Los_Angeles, from this device");
    expect(zone).toBeTruthy();
    expect(question()).toBeNull();
    expect(server.asked).toHaveLength(1);
  });

  it("is not sent it again in this visit when the server refuses it, and Settings says the days follow UTC", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, timeZone: null };
    server.refuse = true;
    start(server, "/settings");
    expect(await screen.findByText("Not set yet. Until it is, your days follow UTC.")).toBeTruthy();
    await waitFor(() => expect(server.asked).toEqual([{ timeZone: "UTC" }]));
    // Moving between pages sends nothing more.
    fireEvent.click(screen.getAllByRole("link", { name: "Dashboard" })[0]!);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(server.asked).toHaveLength(1);
    expect(question()).toBeNull();
  });
});

describe("a device in another zone than the person's days", () => {
  it("asks, and Keep leaves the days where they are and is not asked again for that pair", async () => {
    const server = new FakeServer();
    deviceIn("America/Los_Angeles");
    const first = start(server);
    await asked();
    expect(question()!.textContent).toContain("This device is in America/Los_Angeles. Your days follow Asia/Shanghai.");
    fireEvent.click(within(question()!).getByRole("button", { name: "Keep" }));
    expect(question()).toBeNull();
    expect(server.asked).toEqual([]);

    // The next visit on this device asks nothing, for the same pair.
    first.unmount();
    start(server);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(question()).toBeNull();

    // Elsewhere again, it asks anew.
    cleanup();
    deviceIn("Europe/London");
    start(server);
    await asked();
    expect(question()!.textContent).toContain("This device is in Europe/London. Your days follow Asia/Shanghai.");
    expect(server.asked).toEqual([]);
  });

  it("asks someone else on the same device, whose answer it is not", async () => {
    const server = new FakeServer();
    deviceIn("America/Los_Angeles");
    const first = start(server);
    await asked();
    fireEvent.click(within(question()!).getByRole("button", { name: "Keep" }));
    first.unmount();

    server.user = { ...server.user, id: "u2", email: "sam@example.com", name: "Sam Example" };
    start(server);
    await asked();
    expect(question()!.textContent).toContain("This device is in America/Los_Angeles. Your days follow Asia/Shanghai.");
  });

  it("moves the person's days to this device's zone on Follow this device", async () => {
    const server = new FakeServer();
    deviceIn("America/Los_Angeles");
    start(server, "/settings");
    await asked();
    fireEvent.click(within(question()!).getByRole("button", { name: "Follow this device" }));
    await waitFor(() => expect(question()).toBeNull());
    expect(server.asked).toEqual([{ timeZone: "America/Los_Angeles" }]);
    expect(await screen.findByText("America/Los_Angeles, from this device")).toBeTruthy();
  });

  it("says so when following the device could not be saved, and still asks", async () => {
    const server = new FakeServer();
    server.refuse = true;
    deviceIn("America/Los_Angeles");
    start(server);
    await asked();
    fireEvent.click(within(question()!).getByRole("button", { name: "Follow this device" }));
    expect(await screen.findByText("The time zone could not be changed. Try again.")).toBeTruthy();
    expect(question()).not.toBeNull();
    expect(server.user.timeZone).toBe("Asia/Shanghai");
  });

  it("asks nothing of a device in the person's zone under another of its names", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, timeZone: "Asia/Kolkata" };
    deviceIn("Asia/Calcutta");
    start(server);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(question()).toBeNull();
    expect(server.asked).toEqual([]);
  });

  it("asks in the person's language", async () => {
    const server = new FakeServer();
    server.user = { ...server.user, locale: "zh" };
    deviceIn("America/Los_Angeles");
    start(server);
    await asked();
    expect(question()!.textContent).toContain("这台设备在 America/Los_Angeles 时区。你的日期按 Asia/Shanghai 计算。");
    expect(within(question()!).getByRole("button", { name: "改用这台设备的时区" })).toBeTruthy();
    expect(within(question()!).getByRole("button", { name: "保留" })).toBeTruthy();
  });
});
