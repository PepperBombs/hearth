/**
 * The queue of logs (docs/quantified.md, "Offline, a cold start, and
 * signing in"), sending through Hearth's own routes to a stand-in for the
 * server that keeps an entry once by its key, as the server does: a log is
 * kept on the device first and sent until the server has it, once, with the
 * key and the day it was logged with; an answer that is lost is sent again
 * as the same entry; a sign-in that has ended (Cloudflare Access's 401)
 * holds every entry until the person is signed in again; another person's
 * entries are never sent; what Hearth turns down is said until dismissed;
 * and signing out forgets the person's entries, and sends no more.
 */
import type { BalancesRequest, Entry, NewEntryRequest, Session } from "@hearth/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Device } from "../session/device";
import { memoryStore, type DeviceStore, type Waiting } from "../session/device-store";
import { ANSWER_WAIT_MS, RETRY_MS, Queue, balancesLog, entryLog, logId, type Send } from "./queue";

const LIN = "u2";
const SAM = "u1";
const LINS = "space-lin";
const SAMS = "space-sam";
const SLEEP = "k-sleep00001";
const CASH = "k-cash000001";

/** What a request meets on the way: no answer, an answer lost after the server kept it, Access's 401, a refusal, a network's page. */
type Trouble = "drop" | "lose" | "ended" | "refuse" | "page";

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** Stands in for the server: keeps each entry once by its key, and answers with the one it kept when a key comes again. */
class Server {
  /** Every request that reached it, as "path body", in order. */
  readonly reached: string[] = [];
  /** The entries it keeps, by key. */
  readonly entries = new Map<string, Entry>();
  /** What the next requests meet, one each; once none is left, they are answered. */
  readonly troubles: Trouble[] = [];

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const trouble = this.troubles.shift();
    if (trouble === "drop") throw new TypeError("Failed to fetch");
    const path = String(input);
    this.reached.push(`${path} ${String(init.body)}`);
    // With X-Requested-With, Access answers an ended sign-in with 401, in no shape of Hearth's.
    if (trouble === "ended") return new Response("Unauthorized", { status: 401 });
    if (trouble === "page") return new Response("<html>Bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
    if (trouble === "refuse") return json(403, { error: { code: "forbidden", message: "Sample failure" } });

    const logged = /^\/api\/spaces\/[^/]+\/metrics\/([^/]+)\/entries$/.exec(path);
    if (logged) {
      const body = JSON.parse(String(init.body)) as NewEntryRequest;
      const kept = this.entries.get(body.key);
      const entry = kept ?? this.keep(logged[1] ?? "", body.key, body.day, body.value);
      if (trouble === "lose") throw new TypeError("Failed to fetch");
      return json(kept ? 200 : 201, entry);
    }
    if (/^\/api\/spaces\/[^/]+\/balances$/.test(path)) {
      const body = JSON.parse(String(init.body)) as BalancesRequest;
      const fresh = body.balances.some((balance) => !this.entries.has(balance.key));
      const entries = body.balances.map((balance) => this.entries.get(balance.key) ?? this.keep(balance.metricId, balance.key, body.day, balance.value));
      if (trouble === "lose") throw new TypeError("Failed to fetch");
      return json(fresh ? 201 : 200, { entries });
    }
    return json(404, { error: { code: "not_found", message: "No such route." } });
  };

  private keep(metricId: string, key: string, day: string, value: number): Entry {
    const entry: Entry = {
      id: `e-${String(this.entries.size + 1).padStart(10, "0")}`,
      metricId,
      day,
      at: null,
      value,
      currency: null,
      tag: null,
      note: null,
      source: "hand",
      createdBy: LIN,
      createdAt: "2026-12-03T08:00:00.000Z",
      updatedAt: "2026-12-03T08:00:00.000Z",
    };
    this.entries.set(key, entry);
    return entry;
  }

  /** The keys of what reached it, in order. */
  keys(): string[] {
    return this.reached.map((request) => {
      const body = JSON.parse(request.slice(request.indexOf(" ") + 1)) as { key?: string; balances?: { key: string }[] };
      return body.key ?? (body.balances ?? []).map((balance) => balance.key).join(",");
    });
  }
}

function serve(): Server {
  const server = new Server();
  vi.stubGlobal("fetch", server.fetch);
  return server;
}

let serial = 0;
/** A night's sleep logged on a day, with a key of its own. */
const sleep = (day: string, value = 450, key = `key-${String((serial += 1)).padStart(4, "0")}`) => entryLog(LINS, SLEEP, { key, day, value });

/** Lin's session, as the server answered it. */
const LINS_SESSION: Session = {
  user: { id: LIN, email: "lin@example.com", name: "Lin Example", locale: "zh", theme: "system", timeZone: "Asia/Shanghai", units: "metric", jin: true, currency: "CNY" },
  spaces: [{ id: LINS, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: LIN, name: "Lin Example", role: "owner" }] }],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "test",
};

/** A log kept on the device by an earlier visit, which nobody waits for any more. */
const earlier = (userId: string, spaceId: string, key: string, at: number): Waiting => ({
  id: key,
  userId,
  spaceId,
  at,
  send: { kind: "entry", metricId: SLEEP, body: { key, day: "2026-12-01", value: 420 } },
});

/** Lets every send and store operation started so far run to its end. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the queue of logs", () => {
  it("keeps a log on the device while the session has no answer, and sends it once the server answered, with the key and the day it was logged with", async () => {
    const server = serve();
    const store = memoryStore();
    const queue = new Queue(store);
    // Started offline from the device's copy: Lin logs at 23:30 on 2 December in her zone, Asia/Shanghai.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T15:30:00.000Z"));
    await queue.show(LIN, false);
    const log = sleep("2026-12-02");
    expect(await queue.log(log)).toEqual({ outcome: "waiting" });
    expect(server.reached).toEqual([]);
    expect(queue.getState().waiting.map((item) => item.send)).toEqual([log.send]);
    expect((await store.waiting()).map((item) => [item.id, item.userId])).toEqual([[logId(log), LIN]]);

    // Sent the next morning, it keeps the day it was logged on.
    vi.setSystemTime(new Date("2026-12-03T01:00:00.000Z"));
    const kept: Waiting[] = [];
    queue.onKept((item) => kept.push(item));
    await queue.show(LIN, true);
    await vi.waitFor(() => expect(queue.getState().waiting).toEqual([]));
    expect(server.reached).toEqual([`/api/spaces/${LINS}/metrics/${SLEEP}/entries ${JSON.stringify(log.send.kind === "entry" ? log.send.body : null)}`]);
    expect([...server.entries.values()].map((entry) => [entry.day, entry.value])).toEqual([["2026-12-02", 450]]);
    expect(kept.map((item) => item.id)).toEqual([logId(log)]);
    expect(await store.waiting()).toEqual([]);
  });

  it("answers whoever logged with the entry the server kept", async () => {
    const server = serve();
    const queue = new Queue(memoryStore());
    await queue.show(LIN, true);
    const logged = await queue.log(sleep("2026-12-03", 480));
    expect(logged).toEqual({ outcome: "kept", entry: expect.objectContaining({ metricId: SLEEP, day: "2026-12-03", value: 480 }) });
    expect(server.entries.size).toBe(1);
    expect(queue.getState()).toMatchObject({ waiting: [], refused: [], stuck: null });
  });

  it("keeps one entry when the answer to a log is lost: sent again with the same key, the server answers with the entry it kept", async () => {
    const server = serve();
    const store = memoryStore();
    const queue = new Queue(store);
    await queue.show(LIN, true);
    server.troubles.push("lose");
    const log = sleep("2026-12-03", 390);
    expect(await queue.log(log)).toEqual({ outcome: "waiting" });
    expect(queue.getState().stuck).toBe("network");
    expect(queue.getState().waiting.map((item) => item.id)).toEqual([logId(log)]);

    await queue.flush();
    expect(queue.getState()).toMatchObject({ waiting: [], stuck: null });
    expect(server.keys()).toEqual([logId(log), logId(log)]);
    expect(server.reached[0]).toBe(server.reached[1]);
    expect(server.entries.size).toBe(1);
    expect(await store.waiting()).toEqual([]);
  });

  it("tries again half a minute after no answer came, oldest first, and at once when asked", async () => {
    vi.useFakeTimers();
    const server = serve();
    const queue = new Queue(memoryStore());
    await queue.show(LIN, true);
    server.troubles.push("drop", "drop");
    const first = sleep("2026-12-02", 420);
    const second = sleep("2026-12-03", 450);
    expect(await queue.log(first)).toEqual({ outcome: "waiting" });
    expect(await queue.log(second)).toEqual({ outcome: "waiting" });
    expect(server.reached).toEqual([]);

    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(server.keys()).toEqual([logId(first), logId(second)]);
    expect(queue.getState()).toMatchObject({ waiting: [], stuck: null });
  });

  it("says the log waits on the device when no answer comes within a few seconds, and sends it all the same", async () => {
    vi.useFakeTimers();
    let answer: (entry: Entry) => void = () => undefined;
    const send: Send = () => new Promise((resolve) => (answer = resolve));
    const queue = new Queue(memoryStore(), send);
    await queue.show(LIN, true);
    const kept: string[] = [];
    queue.onKept((item) => kept.push(item.id));
    const log = sleep("2026-12-03");
    const logged = queue.log(log);
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    expect(await logged).toEqual({ outcome: "waiting" });
    expect(queue.getState().waiting).toHaveLength(1);

    // The answer comes late: the entry is taken, and what it changed is read again.
    answer({ id: "e-0000000001" } as Entry);
    await vi.waitFor(() => expect(queue.getState().waiting).toEqual([]));
    expect(kept).toEqual([logId(log)]);
  });

  it("takes a page from something in front of Hearth for no answer: the log waits, to be sent again", async () => {
    const server = serve();
    const queue = new Queue(memoryStore());
    await queue.show(LIN, true);
    server.troubles.push("page");
    const log = sleep("2026-12-03");
    expect(await queue.log(log)).toEqual({ outcome: "waiting" });
    expect(queue.getState()).toMatchObject({ stuck: "network", refused: [] });
    await queue.flush();
    expect(server.keys()).toEqual([logId(log), logId(log)]);
    expect(server.entries.size).toBe(1);
  });

  it("holds every entry when Access answers 401, as \"Sign in again to send\", and sends them in order once the person is signed in again", async () => {
    const server = serve();
    const queue = new Queue(memoryStore());
    await queue.show(LIN, true);
    server.troubles.push("ended", "ended");
    const first = sleep("2026-12-02", 420);
    const second = sleep("2026-12-03", 450);
    expect(await queue.log(first)).toEqual({ outcome: "signIn" });
    expect(queue.getState().stuck).toBe("signIn");
    // The second waits behind the first, which Access turned back again: it is not sent before it.
    expect(await queue.log(second)).toEqual({ outcome: "signIn" });
    expect(server.keys()).toEqual([logId(first), logId(first)]);
    expect(queue.getState().waiting.map((item) => item.id)).toEqual([logId(first), logId(second)]);

    // Signed in again: both are sent, oldest first, once each.
    await queue.flush();
    expect(server.keys()).toEqual([logId(first), logId(first), logId(first), logId(second)]);
    expect(queue.getState()).toMatchObject({ waiting: [], stuck: null });
    expect(server.entries.size).toBe(2);
  });

  it("never sends another person's entries: only those of the person whose session the server answered", async () => {
    const server = serve();
    const store = memoryStore();
    // Sam logged on this tablet and signed out before his entry was sent; Lin's waits from her last visit.
    await store.putWaiting(earlier(SAM, SAMS, "key-sam1", 1));
    await store.putWaiting(earlier(LIN, LINS, "key-lin1", 2));
    const queue = new Queue(store);

    // Lin, started from the device's copy: nothing is sent, not even hers, until the server answers her session.
    await queue.show(LIN, false);
    expect(queue.getState().waiting.map((item) => item.id)).toEqual(["key-lin1"]);
    await queue.flush();
    expect(server.reached).toEqual([]);

    await queue.show(LIN, true);
    await vi.waitFor(() => expect(queue.getState().waiting).toEqual([]));
    expect(server.keys()).toEqual(["key-lin1"]);
    expect((await store.waiting()).map((item) => item.id)).toEqual(["key-sam1"]);

    // Lin logs while the connection is down, and Sam signs in on the tablet: only his is sent.
    server.troubles.push("drop");
    expect(await queue.log(sleep("2026-12-03", 400, "key-lin2"))).toEqual({ outcome: "waiting" });
    await queue.show(SAM, true);
    await vi.waitFor(() => expect(server.keys()).toEqual(["key-lin1", "key-sam1"]));
    await queue.flush();
    await settled();
    expect(server.keys()).toEqual(["key-lin1", "key-sam1"]);
    expect(queue.getState().waiting).toEqual([]);
    expect((await store.waiting()).map((item) => [item.id, item.userId])).toEqual([["key-lin2", LIN]]);
  });

  it("says what Hearth turned down after it was logged, goes on with the rest, and forgets it once dismissed", async () => {
    const server = serve();
    const store = memoryStore();
    await store.putWaiting(earlier(LIN, LINS, "key-lin1", 1));
    await store.putWaiting(earlier(LIN, LINS, "key-lin2", 2));
    server.troubles.push("refuse");
    const queue = new Queue(store);
    await queue.show(LIN, true);
    await vi.waitFor(() => expect(queue.getState().waiting).toEqual([]));
    expect(server.keys()).toEqual(["key-lin1", "key-lin2"]);
    expect(queue.getState().refused.map((item) => [item.id, item.refused])).toEqual([["key-lin1", "forbidden"]]);
    // Kept to say so on the next visit, and never sent again.
    expect((await store.waiting()).map((item) => [item.id, item.refused])).toEqual([["key-lin1", "forbidden"]]);
    await queue.flush();
    expect(server.keys()).toEqual(["key-lin1", "key-lin2"]);

    await queue.dismissRefused();
    expect(queue.getState().refused).toEqual([]);
    expect(await store.waiting()).toEqual([]);
  });

  it("tells whoever still waits that Hearth turned the log down, and keeps nothing of it", async () => {
    const server = serve();
    const store = memoryStore();
    const queue = new Queue(store);
    await queue.show(LIN, true);
    server.troubles.push("refuse");
    expect(await queue.log(sleep("2026-12-03"))).toEqual({ outcome: "refused", code: "forbidden" });
    expect(queue.getState()).toMatchObject({ waiting: [], refused: [] });
    expect(await store.waiting()).toEqual([]);
  });

  it("keeps \"Update balances\" as one log, sent again with the same keys, all of them or none", async () => {
    const server = serve();
    const queue = new Queue(memoryStore());
    await queue.show(LIN, true);
    server.troubles.push("lose");
    const log = balancesLog(LINS, {
      day: "2026-12-03",
      balances: [
        { metricId: CASH, value: 120000, key: "key-cash" },
        { metricId: "k-bank000001", value: 5000000, key: "key-bank" },
      ],
    });
    expect(logId(log)).toBe("balances:key-cash,key-bank");
    expect(await queue.log(log)).toEqual({ outcome: "waiting" });
    await queue.flush();
    expect(server.keys()).toEqual(["key-cash,key-bank", "key-cash,key-bank"]);
    expect(server.reached[0]).toBe(server.reached[1]);
    expect(server.entries.size).toBe(2);
    expect(queue.getState().waiting).toEqual([]);
  });

  it("goes on sending from the page what the device could not keep", async () => {
    const server = serve();
    const broken: DeviceStore = {
      ...memoryStore(),
      putWaiting: () => Promise.reject(new Error("Quota exceeded")),
      deleteWaiting: () => Promise.reject(new Error("Quota exceeded")),
    };
    const queue = new Queue(broken);
    await queue.show(LIN, true);
    server.troubles.push("drop");
    const log = sleep("2026-12-03");
    expect(await queue.log(log)).toEqual({ outcome: "waiting" });
    expect(queue.getState().waiting.map((item) => item.id)).toEqual([logId(log)]);
    await queue.flush();
    expect(server.keys()).toEqual([logId(log)]);
    expect(queue.getState().waiting).toEqual([]);
  });
});

describe("signing out", () => {
  it("forgets the person's entries and the device's copy of them, keeps another person's, and sends no more", async () => {
    const server = serve();
    const store = memoryStore();
    await store.putWaiting(earlier(SAM, SAMS, "key-sam1", 1));
    const device = new Device(store);
    await device.queue.show(LIN, true);
    server.troubles.push("drop", "drop");
    expect(await device.queue.log(sleep("2026-12-03", 400, "key-lin1"))).toEqual({ outcome: "waiting" });
    expect(await device.queue.log(sleep("2026-12-03", 410, "key-lin2"))).toEqual({ outcome: "waiting" });
    await device.keepSession(LINS_SESSION);
    expect((await store.kept())?.userId).toBe(LIN);

    await device.forget(LIN);
    expect((await store.waiting()).map((item) => item.id)).toEqual(["key-sam1"]);
    expect(await store.kept()).toBeNull();
    expect(device.getCopy()).toBeNull();

    // Nothing is sent after: not hers, which are gone, nor anyone else's on this page.
    await device.queue.flush();
    await device.queue.show(SAM, true);
    await settled();
    expect(server.reached).toEqual([]);
    await expect(device.queue.log(sleep("2026-12-03"))).rejects.toThrow();
  });
});
