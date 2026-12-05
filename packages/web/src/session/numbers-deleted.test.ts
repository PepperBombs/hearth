/**
 * Once "Delete all my numbers" is done (docs/quantified.md, "Pages", step
 * 12): the device forgets the person's logs for their own space, waiting or
 * turned down, and the metrics of their Today, and keeps their session and
 * what they logged for a group; the page drops every answer it read of
 * their own space's numbers, its Wealth and their rest days, and keeps a
 * group's; and Hearth's other pages open for them in this browser do the
 * same, while another person's page is left as it was.
 */
import type { Metric, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { numbersKey, restDaysKey, todayKey } from "../numbers/queries";
import { wealthKey } from "../wealth/queries";
import { Device } from "./device";
import { memoryStore, type DeviceStore, type Waiting } from "./device-store";
import { followDeletedNumbers, forgetDeletedNumbers } from "./numbers-deleted";

const LIN = "u2";
const SAM = "u1";
const LINS = "space-lin";
const SAMS = "space-sam";
/** Family, a group both are in. */
const FAMILY = "space-family";

const SLEEP: Metric = {
  id: "k-sleep00001",
  kind: "sleep",
  name: null,
  unit: null,
  daily: "sum",
  better: "higher",
  target: 480,
  targetPer: "day",
  color: "purple",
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

const LINS_SESSION: Session = {
  user: { id: LIN, email: "lin@example.com", name: "Lin Example", locale: "zh", theme: "system", timeZone: "Asia/Shanghai", units: "metric", jin: true, currency: "CNY", leaderboardsHidden: false },
  spaces: [
    { id: LINS, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: LIN, name: "Lin Example", role: "owner" }] },
    { id: FAMILY, kind: "group", name: "Family", role: "member", assistant: "none", members: [{ id: LIN, name: "Lin Example", role: "member" }] },
  ],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "test",
};

const log = (userId: string, spaceId: string, key: string, at: number, refused?: Waiting["refused"]): Waiting => ({
  id: key,
  userId,
  spaceId,
  at,
  send: { kind: "entry", metricId: SLEEP.id, body: { key, day: "2026-12-02", value: 450 } },
  ...(refused ? { refused } : {}),
});

/** A device holding two of Lin's logs for her own space, one turned down, one for Family, and one of Sam's. */
async function filledStore(): Promise<DeviceStore> {
  const store = memoryStore();
  await store.putWaiting(log(LIN, LINS, "key-lin1", 1));
  await store.putWaiting(log(LIN, LINS, "key-lin2", 2, "forbidden"));
  await store.putWaiting(log(LIN, FAMILY, "key-fam1", 3));
  await store.putWaiting(log(SAM, SAMS, "key-sam1", 4));
  return store;
}

/** A page's device, drawn for a person from the device's copy: nothing is sent in these tests. */
async function pageOf(store: DeviceStore, userId: string): Promise<Device> {
  const device = new Device(store, () => Promise.reject(new Error("Nothing is sent in these tests.")));
  await device.queue.show(userId, false);
  return device;
}

/** What a page of Lin's read: her Today, her metrics, her Wealth and rest days; Family's metrics and Wealth. */
function linsAnswers(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(todayKey(LINS, "2026-12-02"), { tiles: [SLEEP.id] });
  client.setQueryData([...numbersKey(LINS), "metrics"], [SLEEP]);
  client.setQueryData([...wealthKey(LINS), "page", "3m"], { netWorth: 1250 });
  client.setQueryData(restDaysKey, [{ id: "r-lin0000001" }]);
  client.setQueryData([...numbersKey(FAMILY), "metrics"], [SLEEP]);
  client.setQueryData([...wealthKey(FAMILY), "page", "3m"], { netWorth: 9900 });
  return client;
}

/** The keys a page holds an answer for. */
const answered = (client: QueryClient) =>
  client
    .getQueryCache()
    .getAll()
    .filter((query) => query.state.data !== undefined)
    .map((query) => query.queryKey.join(" "))
    .sort();

const FAMILYS_ANSWERS = [`numbers ${FAMILY} metrics`, `wealth ${FAMILY} page 3m`];

describe("all of a person's numbers deleted", () => {
  it("forgets Lin's own numbers on the device and on the page, and keeps her session and what she logged for Family", async () => {
    const store = await filledStore();
    const device = await pageOf(store, LIN);
    await device.keepSession(LINS_SESSION);
    await device.keepMetrics(LIN, [SLEEP]);
    expect(device.queue.getState().refused.map((item) => item.id)).toEqual(["key-lin2"]);
    const client = linsAnswers();

    await forgetDeletedNumbers(device, client, LIN, LINS);
    expect((await store.waiting()).map((item) => item.id).sort()).toEqual(["key-fam1", "key-sam1"]);
    expect(device.queue.getState()).toMatchObject({ waiting: [expect.objectContaining({ id: "key-fam1" })], refused: [] });
    // A start offline draws her session with no metric of hers.
    expect(await store.kept()).toEqual({ userId: LIN, session: LINS_SESSION, metrics: [] });
    expect(device.getCopy()?.metrics).toEqual([]);
    expect(answered(client)).toEqual(FAMILYS_ANSWERS);
    device.queue.stop();
  });

  it("has Lin's other pages in this browser forget them too, and leaves Sam's as it was", async () => {
    const store = await filledStore();
    const [device, hers, his] = await Promise.all([pageOf(store, LIN), pageOf(store, LIN), pageOf(store, SAM)]);
    const [client, herClient, hisClient] = [linsAnswers(), linsAnswers(), new QueryClient()];
    // Sam's page holds his own rest days, which are under the same key as anyone's.
    hisClient.setQueryData(restDaysKey, [{ id: "r-sam0000001" }]);
    const stops = [followDeletedNumbers(device, client), followDeletedNumbers(hers, herClient), followDeletedNumbers(his, hisClient)];
    try {
      await forgetDeletedNumbers(device, client, LIN, LINS);
      await vi.waitFor(() => expect(answered(herClient)).toEqual(FAMILYS_ANSWERS));
      await vi.waitFor(() => expect(hers.queue.getState()).toMatchObject({ waiting: [expect.objectContaining({ id: "key-fam1" })], refused: [] }));
      expect(answered(hisClient)).toEqual(["rest-days"]);
      expect(his.queue.getState().waiting.map((item) => item.id)).toEqual(["key-sam1"]);
      expect((await store.waiting()).map((item) => item.id).sort()).toEqual(["key-fam1", "key-sam1"]);
    } finally {
      for (const stop of stops) stop();
      for (const page of [device, hers, his]) page.queue.stop();
    }
  });

  it("does not forget twice on the page that deleted them, which hears its own message too", async () => {
    const store = await filledStore();
    const device = await pageOf(store, LIN);
    const client = linsAnswers();
    const forgot = vi.spyOn(device, "forgetNumbers");
    const stop = followDeletedNumbers(device, client);
    // Another page of Lin's, to know when the message has gone round.
    const hers = await pageOf(store, LIN);
    const heard = vi.spyOn(hers, "forgetNumbers");
    const stopHers = followDeletedNumbers(hers, linsAnswers());
    try {
      await forgetDeletedNumbers(device, client, LIN, LINS);
      await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(forgot).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      stopHers();
      for (const page of [device, hers]) page.queue.stop();
    }
  });
});
