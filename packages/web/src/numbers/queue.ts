/**
 * The queue of logs (docs/quantified.md, "Offline, a cold start, and
 * signing in"): each log is kept on the device first (`DeviceStore`, in
 * IndexedDB) under the person who logged it, then sent, oldest first, until
 * the server has it. Its key, made on the device when it was logged, is the
 * entry's `source_key`, so a log sent again after an answer was lost is the
 * same entry: an entry logged offline arrives once. Its day is the one it
 * was logged on, in the person's zone, however late it is sent.
 *
 * - Entries are sent only under their own person's session, once the
 *   server has answered it (`show`): never another person's, never while
 *   Hearth was started from the device's copy with no answer yet.
 * - A send ends one of four ways: the server took it ("kept"), Hearth
 *   turned it down ("refused", for good: it is not sent again), the sign-in
 *   has ended (401: "signIn"), or no answer came from Hearth ("waiting": no
 *   network, a timeout, a page from something in front of it). The last two
 *   stop the queue, which tries again every half a minute, and at once when
 *   the device is back online or shown again (`../session/device.tsx`).
 * - Whoever logs (the sheet, Today's +1, "Update balances") waits a few
 *   seconds for the answer: then the log is kept or refused, or said to wait
 *   on the device; a refusal heard later is kept to say so, until dismissed.
 */
import type { BalancesRequest, Entry, NewEntryRequest } from "@hearth/shared";
import { ApiRequestError, type FailureCode } from "../session/api";
import type { DeviceStore, Waiting, WaitingSend } from "../session/device-store";
import { postBalances, postEntry } from "../wealth/api";

/** How long whoever logs waits for the server's answer before saying the log waits on the device. */
export const ANSWER_WAIT_MS = 4000;

/** How long one send may take before it is taken for no answer (it is the same entry if it did arrive). */
export const SEND_TIMEOUT_MS = 30_000;

/** How long the queue waits, after no answer, to try again. */
export const RETRY_MS = 30_000;

/** How a log ended, for whoever logged it. */
export type Logged =
  | { outcome: "kept"; entry: Entry | null }
  | { outcome: "refused"; code: FailureCode }
  | { outcome: "waiting" }
  | { outcome: "signIn" };

export type QueueState = {
  /** The person whose entries these are: the session drawn, answered or the device's copy; null before one is. */
  userId: string | null;
  /** Whether that session was answered by the server, so that their entries may be sent. */
  live: boolean;
  /** Their entries not yet taken, oldest first. */
  waiting: readonly Waiting[];
  /** Their entries Hearth turned down once they were no longer awaited, until dismissed. */
  refused: readonly Waiting[];
  /** Why the last try stopped with entries left: no answer from Hearth, or a sign-in that has ended. */
  stuck: "network" | "signIn" | null;
};

/** Sends one waiting log; resolves with the entry the server gave back for one value, null for balances. */
export type Send = (item: Waiting, signal: AbortSignal) => Promise<Entry | null>;

/**
 * Sends a waiting log as Hearth's routes take it, naming the person who
 * logged it: under anyone else's sign-in, as when someone else signed in on
 * the device since, the server answers 401 and the log waits for theirs.
 */
export const sendWaiting: Send = async (item, signal) => {
  if (item.send.kind === "entry") return postEntry(item.spaceId, item.send.metricId, item.send.body, signal, item.userId);
  await postBalances(item.spaceId, item.send.body, signal, item.userId);
  return null;
};

/** How a failed send ended: refused only when Hearth itself said no, waiting when no answer of Hearth's came. */
export function outcomeOf(error: unknown): Exclude<Logged, { outcome: "kept" }> {
  if (!(error instanceof ApiRequestError)) return { outcome: "waiting" };
  if (error.code === "unauthenticated") return { outcome: "signIn" };
  if (error.fromHearth) return { outcome: "refused", code: error.code };
  return { outcome: "waiting" };
}

/** A log to keep: one value logged to a metric, or "Update balances". */
export type NewLog = { spaceId: string; send: WaitingSend };

/** One value logged to a metric. */
export const entryLog = (spaceId: string, metricId: string, body: NewEntryRequest): NewLog => ({ spaceId, send: { kind: "entry", metricId, body } });

/** "Update balances", all of them or none. */
export const balancesLog = (spaceId: string, body: BalancesRequest): NewLog => ({ spaceId, send: { kind: "balances", body } });

/** A log's ID: its entry's key, or its balances' keys. */
export const logId = (log: NewLog): string =>
  log.send.kind === "entry" ? log.send.body.key : `balances:${log.send.body.balances.map((balance) => balance.key).join(",")}`;

const byTime = (a: Waiting, b: Waiting) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

type Timers = { setTimeout: (run: () => void, ms: number) => unknown; clearTimeout: (timer: unknown) => void };

const WINDOW_TIMERS: Timers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export class Queue {
  private state: QueueState = { userId: null, live: false, waiting: [], refused: [], stuck: null };
  private readonly listeners = new Set<() => void>();
  private readonly keptListeners = new Set<(item: Waiting) => void>();
  /** Whoever logged a log and still waits for how it ends, by its ID. */
  private readonly waiters = new Map<string, Set<(logged: Logged) => void>>();
  private running: Promise<void> | null = null;
  /** A run asked for while one was under way: it starts once that one ends, for whatever came in meanwhile. */
  private next: Promise<void> | null = null;
  private retry: unknown = null;
  private stopped = false;
  /** Counts each change of person, so that what was read or sent for an earlier one is not taken for theirs. */
  private turn = 0;
  /** The logs this page knows the device's store held: one gone from it since was sent, dismissed or forgotten in another tab. */
  private readonly stored = new Set<string>();

  constructor(
    private readonly store: DeviceStore,
    private readonly send: Send = sendWaiting,
    private readonly timers: Timers = WINDOW_TIMERS,
  ) {}

  getState = (): QueueState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Hears each log the server took after it was kept on the device, to read again what it changed. */
  onKept(listener: (item: Waiting) => void): () => void {
    this.keptListeners.add(listener);
    return () => {
      this.keptListeners.delete(listener);
    };
  }

  private set(change: Partial<QueueState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  /**
   * Whose session is drawn: their entries are the ones shown, and sent when
   * the server answered that session (`live`), never another person's.
   */
  async show(userId: string, live: boolean): Promise<void> {
    if (this.stopped) return;
    if (userId !== this.state.userId) {
      this.turn += 1;
      this.set({ userId, live, waiting: [], refused: [], stuck: null });
    } else if (live !== this.state.live) {
      this.set({ live });
    }
    await this.reload();
    if (live && this.state.waiting.length > 0) void this.flush();
  }

  /** Reads the person's entries afresh, as another tab may have kept or sent some since: before signing out, say. */
  refresh(): Promise<void> {
    return this.reload();
  }

  /**
   * Reads the person's entries from the store, which another tab may have
   * added to or taken from, with those this page holds that the store never
   * had: one it could not write, which is sent while the page is open. One
   * the store held and holds no more was sent, dismissed or forgotten at a
   * sign-out in another tab, and is not sent again: an entry deleted since
   * would be back.
   */
  private async reload(): Promise<void> {
    const turn = this.turn;
    const userId = this.state.userId;
    let all: Waiting[];
    try {
      all = await this.store.waiting();
    } catch {
      return;
    }
    if (turn !== this.turn || userId === null) return;
    const kept = all.filter((item) => item.userId === userId);
    const known = new Map(kept.map((item) => [item.id, item]));
    for (const item of [...this.state.waiting, ...this.state.refused]) if (!known.has(item.id) && !this.stored.has(item.id)) known.set(item.id, item);
    for (const item of kept) this.stored.add(item.id);
    const theirs = [...known.values()].sort(byTime);
    this.set({ waiting: theirs.filter((item) => item.refused === undefined), refused: theirs.filter((item) => item.refused !== undefined) });
  }

  /**
   * Keeps a log on the device under the person drawn, then sends it with
   * any before it. Resolves with how it ended, or "waiting" once `wait`
   * passed without an answer, when the log goes on waiting on the device.
   */
  log(log: NewLog, wait = ANSWER_WAIT_MS): Promise<Logged> {
    const userId = this.state.userId;
    if (userId === null || this.stopped) return Promise.reject(new Error("There is no one to log for."));
    const item: Waiting = { id: logId(log), userId, spaceId: log.spaceId, at: Date.now(), send: log.send };
    return new Promise((resolve) => {
      let done = false;
      const finish = (logged: Logged) => {
        if (done) return;
        done = true;
        this.timers.clearTimeout(timer);
        this.waiters.get(item.id)?.delete(finish);
        resolve(logged);
      };
      const timer = this.timers.setTimeout(() => finish({ outcome: "waiting" }), wait);
      const waiting = this.waiters.get(item.id) ?? new Set();
      waiting.add(finish);
      this.waiters.set(item.id, waiting);
      void this.keep(item).then(() => {
        if (this.state.live) void this.flush();
        else finish({ outcome: "waiting" });
      });
    });
  }

  private async keep(item: Waiting): Promise<void> {
    try {
      await this.store.putWaiting(item);
      this.stored.add(item.id);
    } catch {
      // Not kept past this page: it is still sent while the page is open.
    }
    if (item.userId !== this.state.userId) return;
    this.set({ waiting: [...this.state.waiting.filter((other) => other.id !== item.id), item].sort(byTime) });
  }

  private settle(id: string, logged: Logged): void {
    for (const finish of [...(this.waiters.get(id) ?? [])]) finish(logged);
  }

  /**
   * Sends the person's waiting entries, oldest first, while the server takes
   * them. Resolves once a run that started after the call has ended: asked
   * while one is under way, another follows it.
   */
  flush(): Promise<void> {
    if (this.running) {
      const after = () => {
        this.next = null;
        return this.flush();
      };
      this.next ??= this.running.then(after, after);
      return this.next;
    }
    if (!this.state.live || this.stopped) return Promise.resolve();
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    if (this.retry !== null) {
      this.timers.clearTimeout(this.retry);
      this.retry = null;
    }
    const turn = this.turn;
    await this.reload();
    for (;;) {
      if (this.stopped || turn !== this.turn || !this.state.live) return;
      const item = this.state.waiting[0];
      if (!item) {
        if (this.state.stuck !== null) this.set({ stuck: null });
        return;
      }
      const logged = await this.attempt(item);
      if (this.stopped || turn !== this.turn) return;
      if (logged.outcome === "kept") {
        await this.forgetItem(item);
        if (this.state.stuck !== null) this.set({ stuck: null });
        this.settle(item.id, logged);
        for (const listener of this.keptListeners) listener(item);
        continue;
      }
      if (logged.outcome === "refused") {
        if (this.waiters.get(item.id)?.size) {
          // Whoever logged it is still there to say so.
          await this.forgetItem(item);
          this.settle(item.id, logged);
        } else {
          await this.markRefused(item, logged.code, turn);
        }
        continue;
      }
      // No answer, or a sign-in that has ended: this and every entry after it waits.
      this.set({ stuck: logged.outcome === "signIn" ? "signIn" : "network" });
      for (const rest of this.state.waiting) this.settle(rest.id, logged);
      this.retry = this.timers.setTimeout(() => {
        this.retry = null;
        void this.flush();
      }, RETRY_MS);
      return;
    }
  }

  private async attempt(item: Waiting): Promise<Logged> {
    const controller = new AbortController();
    const timer = this.timers.setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      return { outcome: "kept", entry: await this.send(item, controller.signal) };
    } catch (error) {
      return outcomeOf(error);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  private async forgetItem(item: Waiting): Promise<void> {
    try {
      await this.store.deleteWaiting([item.id]);
    } catch {
      // Sent again later, it is the same entry.
    }
    this.set({ waiting: this.state.waiting.filter((other) => other.id !== item.id) });
  }

  private async markRefused(item: Waiting, code: FailureCode, turn: number): Promise<void> {
    const refused: Waiting = { ...item, refused: code };
    try {
      await this.store.putWaiting(refused);
      this.stored.add(item.id);
    } catch {
      // Said for as long as the page is open.
    }
    // Not said to whoever the page is for since, nor once it was forgotten meanwhile (`forgetSpace`).
    if (turn !== this.turn) return;
    this.set({ waiting: this.state.waiting.filter((other) => other.id !== item.id), refused: [...this.state.refused, refused] });
  }

  /** Forgets the person's refused entries, once they were told. */
  async dismissRefused(): Promise<void> {
    const ids = this.state.refused.map((item) => item.id);
    this.set({ refused: [] });
    try {
      await this.store.deleteWaiting(ids);
    } catch {
      // They are said again on the next visit.
    }
  }

  /**
   * Forgets a person's logs for one space, waiting or turned down, on this
   * page and in the device's store: every number of the space was deleted
   * ("Delete all my numbers", step 12), so none is sent or said again. One
   * being sent as this runs is not kept as turned down when its answer
   * comes, and whoever still waits for one hears that it was not kept. Their
   * logs for any other space, a group's, stay, and are sent.
   */
  async forgetSpace(userId: string, spaceId: string): Promise<void> {
    const ofSpace = (item: Waiting) => item.userId === userId && item.spaceId === spaceId;
    // What a run is sending now is given up once its answer comes: the run ends there, and the next sends the rest.
    this.turn += 1;
    const ids = new Set([...this.state.waiting, ...this.state.refused].filter(ofSpace).map((item) => item.id));
    try {
      for (const item of await this.store.waiting()) if (ofSpace(item)) ids.add(item.id);
    } catch {
      // Those this page holds are forgotten all the same.
    }
    try {
      await this.store.deleteWaiting([...ids]);
    } catch {
      // Sent from another visit, they are turned down, and said so: their metrics are gone.
    }
    // And what a run read or sent while the store was read and written.
    this.turn += 1;
    const waiting = this.state.waiting.filter((item) => !ids.has(item.id));
    this.set({ waiting, refused: this.state.refused.filter((item) => !ids.has(item.id)), stuck: waiting.length > 0 ? this.state.stuck : null });
    for (const id of ids) this.settle(id, { outcome: "refused", code: "not_found" });
    if (this.state.live && waiting.length > 0) void this.flush();
  }

  /** Stops sending for good: the page is about to sign out. */
  stop(): void {
    this.stopped = true;
    this.turn += 1;
    if (this.retry !== null) this.timers.clearTimeout(this.retry);
    this.retry = null;
  }
}
