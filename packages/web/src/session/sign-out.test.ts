/**
 * Signing out on this device (docs/quantified.md, "Offline, a cold start,
 * and signing in", "A shared tablet"): the person's waiting entries and the
 * copy a start offline draws from are forgotten, with their answers to the
 * time zone's question, the theme and language this browser remembered,
 * session storage, every cache and the service worker; another person's
 * waiting entries and answers stay. Then Cloudflare Access signs them out,
 * however long forgetting takes.
 */
import type { Session } from "@hearth/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALE_STORAGE_KEY } from "../i18n/locale";
import { leaveFor } from "../lib/reload";
import { THEME_STORAGE_KEY } from "../theme/theme";
import { Device } from "./device";
import { memoryStore, type DeviceStore, type Waiting } from "./device-store";
import { KEPT_ZONES_STORAGE_KEY } from "./kept-zones";
import { FORGET_WAIT_MS, SIGN_OUT_PATH, clearDevice, followSignOuts, signOut, waitingToSend } from "./sign-out";
import { UNSAVED_STORAGE_KEY } from "./unsaved";

vi.mock("../lib/reload", async (original) => ({ ...(await original<typeof import("../lib/reload")>()), leaveFor: vi.fn() }));

const LIN = "u2";
const SAM = "u1";

const LINS_SESSION: Session = {
  user: { id: LIN, email: "lin@example.com", name: "Lin Example", locale: "zh", theme: "dark", timeZone: "Asia/Shanghai", units: "metric", jin: true, currency: "CNY", leaderboardsHidden: false },
  spaces: [{ id: "space-lin", kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: LIN, name: "Lin Example", role: "owner" }] }],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "test",
};

const waiting = (userId: string, key: string): Waiting => ({
  id: key,
  userId,
  spaceId: userId === LIN ? "space-lin" : "space-sam",
  at: 1,
  send: { kind: "entry", metricId: "k-sleep00001", body: { key, day: "2026-12-03", value: 450 } },
});

/** Stands in for the browser's caches and service workers, which jsdom has not. */
function stubBrowser() {
  const names = new Set(["hearth-shell-v1", "hearth-shell-v0"]);
  const unregistered: string[] = [];
  vi.stubGlobal("caches", {
    keys: async () => [...names],
    delete: async (name: string) => names.delete(name),
  });
  vi.stubGlobal("navigator", {
    ...navigator,
    serviceWorker: {
      getRegistrations: async () => [{ unregister: async () => Boolean(unregistered.push("/sw.js")) }],
    },
  });
  return { names, unregistered };
}

async function linsDevice(store: DeviceStore = memoryStore()): Promise<Device> {
  await store.putWaiting(waiting(LIN, "key-lin1"));
  await store.putWaiting(waiting(LIN, "key-lin2"));
  await store.putWaiting(waiting(SAM, "key-sam1"));
  const device = new Device(store, () => Promise.reject(new Error("Nothing is sent in these tests.")));
  await device.keepSession(LINS_SESSION);
  await device.queue.show(LIN, false);
  return device;
}

beforeEach(() => {
  window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
  window.localStorage.setItem(LOCALE_STORAGE_KEY, "zh");
  window.localStorage.setItem(UNSAVED_STORAGE_KEY, JSON.stringify({ theme: "dark" }));
  window.localStorage.setItem(
    KEPT_ZONES_STORAGE_KEY,
    JSON.stringify([
      { userId: LIN, days: "Asia/Shanghai", device: "Europe/London" },
      { userId: SAM, days: "America/Los_Angeles", device: "Europe/London" },
    ]),
  );
  window.sessionStorage.setItem("hearth.sample", "1");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.mocked(leaveFor).mockClear();
  window.sessionStorage.clear();
});

describe("signing out", () => {
  it("forgets what this device keeps of the person, and keeps another person's entries and answers", async () => {
    const { names, unregistered } = stubBrowser();
    const store = memoryStore();
    const device = await linsDevice(store);
    expect(device.queue.getState().waiting.map((item) => item.id)).toEqual(["key-lin1", "key-lin2"]);

    await clearDevice(device, LIN);
    // Her entries not yet sent, and the copy a start offline draws from.
    expect((await store.waiting()).map((item) => item.id)).toEqual(["key-sam1"]);
    expect(await store.kept()).toBeNull();
    expect(device.getCopy()).toBeNull();
    // Her answer to the time zone's question, not Sam's.
    expect(JSON.parse(window.localStorage.getItem(KEPT_ZONES_STORAGE_KEY) ?? "null")).toEqual([
      { userId: SAM, days: "America/Los_Angeles", device: "Europe/London" },
    ]);
    // What this browser remembered of its own, session storage, every cache and the service worker.
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(UNSAVED_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.length).toBe(0);
    expect([...names]).toEqual([]);
    expect(unregistered).toEqual(["/sw.js"]);
  });

  it("takes away the time zone's answers when they were the person's alone", async () => {
    stubBrowser();
    window.localStorage.setItem(KEPT_ZONES_STORAGE_KEY, JSON.stringify([{ userId: LIN, days: "Asia/Shanghai", device: "Europe/London" }]));
    await clearDevice(await linsDevice(), LIN);
    expect(window.localStorage.getItem(KEPT_ZONES_STORAGE_KEY)).toBeNull();
  });

  it("forgets all it can in a browser without caches or service workers", async () => {
    const store = memoryStore();
    await clearDevice(await linsDevice(store), LIN);
    expect((await store.waiting()).map((item) => item.id)).toEqual(["key-sam1"]);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("then signs the person out of Cloudflare Access", async () => {
    stubBrowser();
    const store = memoryStore();
    const device = await linsDevice(store);
    await signOut(device, LIN);
    expect(vi.mocked(leaveFor).mock.calls).toEqual([[SIGN_OUT_PATH]]);
    expect(SIGN_OUT_PATH).toBe("/cdn-cgi/access/logout");
    expect((await store.waiting()).map((item) => item.id)).toEqual(["key-sam1"]);
  });

  it("takes Hearth's other pages open for the person in this browser with it, and leaves another person's open", async () => {
    stubBrowser();
    const store = memoryStore();
    const device = await linsDevice(store);
    // Another page of Lin's, and one of Sam's, who shares the browser.
    const [hers, his] = [new Device(store), new Device(store)];
    await hers.queue.show(LIN, true);
    await his.queue.show(SAM, true);
    const stops = [device, hers, his].map((page) => followSignOuts(page));
    try {
      await signOut(device, LIN);
      await vi.waitFor(() => expect(vi.mocked(leaveFor).mock.calls).toEqual([[SIGN_OUT_PATH], [SIGN_OUT_PATH]]));
      expect(hers.isLeaving()).toBe(true);
      await expect(hers.queue.log({ spaceId: "space-lin", send: waiting(LIN, "key-late").send }, 0)).rejects.toThrow();
      expect(his.isLeaving()).toBe(false);
      expect((await store.waiting()).map((item) => item.id)).toEqual(["key-sam1"]);
    } finally {
      for (const stop of stops) stop();
      his.queue.stop();
    }
  });

  it("signs the person out all the same when forgetting takes too long", async () => {
    vi.useFakeTimers();
    stubBrowser();
    const store = memoryStore();
    const device = await linsDevice(store);
    // A store that never answers, as IndexedDB held by another tab.
    store.forget = () => new Promise(() => undefined);
    const leaving = signOut(device, LIN);
    await vi.advanceTimersByTimeAsync(FORGET_WAIT_MS - 1);
    expect(leaveFor).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await leaving;
    expect(vi.mocked(leaveFor).mock.calls).toEqual([[SIGN_OUT_PATH]]);
    // What could be forgotten was.
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("counts the person's waiting entries afresh before asking, another tab's among them, or what the page knows when the device is slow", async () => {
    vi.useFakeTimers();
    const store = memoryStore();
    const device = await linsDevice(store);
    // Another tab of Lin's kept one more since this page read the device.
    await store.putWaiting(waiting(LIN, "key-lin3"));
    expect(device.queue.getState().waiting).toHaveLength(2);
    expect(await waitingToSend(device)).toBe(3);
    // A store that never answers, as IndexedDB held by another tab: what the page knows, once the wait is over.
    store.waiting = () => new Promise(() => undefined);
    const counting = waitingToSend(device);
    await vi.advanceTimersByTimeAsync(FORGET_WAIT_MS);
    expect(await counting).toBe(3);
  });
});
