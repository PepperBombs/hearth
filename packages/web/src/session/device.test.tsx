/**
 * The device's part of a page (`./device.tsx`, docs/quantified.md,
 * "Offline, a cold start, and signing in"): what waits on the device is
 * sent at once when the device is back online, when Hearth is shown again,
 * and when an answer says the sign-in that had ended is back, as after
 * signing in again in another tab, not half a minute later; and the copy a
 * start offline draws from holds one person's session and metrics, never
 * another's. Sample people only.
 */
import type { Metric, Session } from "@hearth/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { entryLog, logId, type Send } from "../numbers/queue";
import { ApiRequestError } from "./api";
import { Device, DeviceProvider } from "./device";
import { memoryStore } from "./device-store";

const SAM = "u1";
const LIN = "u2";
const LINS = "space-lin";

/** Stands in for the way to the server: no answer, Access's 401 once the sign-in has ended, or the entry kept. */
class Line {
  answer: "none" | "ended" | "kept" = "none";
  /** The ID of every log sent, in order. */
  readonly sent: string[] = [];

  send: Send = (item) => {
    this.sent.push(item.id);
    if (this.answer === "none") return Promise.reject(new ApiRequestError("network", 0, "The server could not be reached."));
    if (this.answer === "ended") return Promise.reject(new ApiRequestError("unauthenticated", 401, "Request failed with status 401."));
    return Promise.resolve(null);
  };
}

const devices: Device[] = [];

/** A page's device, drawn for Lin with her session answered, kept in step with the page, and one log of hers the line did not take. */
async function deviceWithOneWaiting(line: Line): Promise<{ device: Device; id: string }> {
  const device = new Device(memoryStore(), line.send);
  devices.push(device);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DeviceProvider device={device}>
        <p>Today</p>
      </DeviceProvider>
    </QueryClientProvider>,
  );
  await device.queue.show(LIN, true);
  const log = entryLog(LINS, "k-sleep00001", { key: "key-0001", day: "2026-12-03", value: 450 });
  expect(await device.queue.log(log)).toEqual({ outcome: line.answer === "ended" ? "signIn" : "waiting" });
  expect(device.queue.getState().waiting.map((item) => item.id)).toEqual([logId(log)]);
  return { device, id: logId(log) };
}

afterEach(() => {
  cleanup();
  for (const device of devices.splice(0)) device.queue.stop();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("the queue tried again at once", () => {
  it("sends what waited for a network when the device is back online, without waiting for the next try", async () => {
    const line = new Line();
    const { device, id } = await deviceWithOneWaiting(line);
    expect(device.queue.getState().stuck).toBe("network");
    line.answer = "kept";
    act(() => void window.dispatchEvent(new Event("online")));
    await vi.waitFor(() => expect(device.queue.getState()).toMatchObject({ waiting: [], stuck: null }));
    expect(line.sent).toEqual([id, id]);
  });

  it("sends what waited when Hearth is shown again", async () => {
    const line = new Line();
    const { device, id } = await deviceWithOneWaiting(line);
    line.answer = "kept";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await vi.waitFor(() => expect(device.queue.getState()).toMatchObject({ waiting: [], stuck: null }));
    expect(line.sent).toEqual([id, id]);
  });

  it("sends what waited for a sign-in once an answer says the person is signed in again, as after signing in in another tab", async () => {
    const line = new Line();
    line.answer = "ended";
    const { device, id } = await deviceWithOneWaiting(line);
    expect(device.queue.getState().stuck).toBe("signIn");
    act(() => device.noteAnswer(401));
    expect(device.signInEnded()).toBe(true);
    // Lin signs in again in another tab; the next answer this page hears is not 401.
    line.answer = "kept";
    act(() => device.noteAnswer(200));
    expect(device.signInEnded()).toBe(false);
    await vi.waitFor(() => expect(device.queue.getState()).toMatchObject({ waiting: [], stuck: null }));
    expect(line.sent).toEqual([id, id]);
  });
});

function metricOf(id: string, kind: Metric["kind"]): Metric {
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
  };
}

const sessionOf = (id: string, name: string, email: string): Session => ({
  user: { id, email, name, locale: "en", theme: "light", timeZone: "Asia/Shanghai", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
  spaces: [{ id: `space-${id}`, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id, name, role: "owner" }] }],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "test",
});

describe("the copy a start offline draws from", () => {
  it("keeps the session the server answered in place of another person's copy, with none of their metrics", async () => {
    const sams = sessionOf(SAM, "Sam Example", "sam@example.com");
    const lins = sessionOf(LIN, "Lin Example", "lin@example.com");
    const water = metricOf("k-water00001", "own");
    const steps = metricOf("k-steps00001", "steps");
    const device = new Device(memoryStore());
    devices.push(device);
    await device.keepSession(sams);
    await device.keepMetrics(SAM, [water]);
    expect(await device.store.kept()).toEqual({ userId: SAM, session: sams, metrics: [water] });

    // Lin signs in on the device: her copy has her session, and nothing of Sam's metrics.
    await device.keepSession(lins);
    expect(await device.store.kept()).toEqual({ userId: LIN, session: lins, metrics: [] });

    // Her own metrics stay beside her session when it is answered again.
    await device.keepMetrics(LIN, [steps]);
    await device.keepSession(lins);
    expect(await device.store.kept()).toEqual({ userId: LIN, session: lins, metrics: [steps] });
  });
});
