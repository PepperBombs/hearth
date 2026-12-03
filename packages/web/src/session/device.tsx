/**
 * This device's part of Hearth (docs/quantified.md, "Offline, a cold start,
 * and signing in"): the queue of logs (`../numbers/queue.ts`), the copy of
 * the last session and its Today's metrics that a start offline draws from
 * (`./device-store.ts`), and whether the last answer said the sign-in has
 * ended. `App` makes one for the page; tests give their own.
 */
import type { Metric, Session } from "@hearth/shared";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { numbersKey } from "../numbers/queries";
import { Queue, type QueueState, type Send } from "../numbers/queue";
import { wealthKey } from "../wealth/queries";
import { onAnswer } from "./api";
import { deviceStore, type DeviceStore, type KeptCopy } from "./device-store";
import { followDeletedNumbers } from "./numbers-deleted";
import { followSignOuts } from "./sign-out";

export class Device {
  readonly queue: Queue;
  /** The copy kept on the device: undefined until it was read. */
  private copy: KeptCopy | null | undefined = undefined;
  private reading: Promise<KeptCopy | null> | null = null;
  /** Writes of the copy, one after another, the latest last. */
  private writes: Promise<void> = Promise.resolve();
  private ended = false;
  /** Set once the person signs out: the page is on its way to Access's sign-out, and keeps nothing more. */
  private leaving = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly store: DeviceStore,
    send?: Send,
  ) {
    this.queue = new Queue(store, send);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  /** The kept copy, once read: undefined before. */
  getCopy = (): KeptCopy | null | undefined => this.copy;

  /** Reads the kept copy, once. */
  readCopy(): Promise<KeptCopy | null> {
    this.reading ??= this.store.kept().then(
      (copy) => copy,
      () => null,
    );
    return this.reading.then((copy) => {
      if (this.copy === undefined) {
        this.copy = copy;
        this.changed();
      }
      return this.copy;
    });
  }

  private write(next: (copy: KeptCopy | null) => KeptCopy | null): Promise<void> {
    this.writes = this.writes.then(async () => {
      // An answer that comes in once the person is signing out, such as a save's, is not kept: they are leaving.
      if (this.leaving) return;
      const copy = next((await this.readCopy()) ?? null);
      if (copy === null) return;
      this.copy = copy;
      this.changed();
      await this.store.keep(copy).catch(() => {
        // Kept for this page alone: the next start offline has the copy before it.
      });
    });
    return this.writes;
  }

  /** Keeps the session the server answered, in place of anyone else's copy. */
  keepSession(session: Session): Promise<void> {
    return this.write((copy) => ({
      userId: session.user.id,
      session,
      metrics: copy?.userId === session.user.id ? copy.metrics : [],
    }));
  }

  /** Keeps the metrics of the person's Today, their definitions alone, beside their session. */
  keepMetrics(userId: string, metrics: readonly Metric[]): Promise<void> {
    return this.write((copy) => (copy?.userId === userId ? { ...copy, metrics: [...metrics] } : null));
  }

  /**
   * Forgets what the device keeps of a person's own numbers once all of them
   * were deleted ("Delete all my numbers", step 12): their logs for their own
   * space, waiting or turned down, and the metrics of their Today beside
   * their session. What they logged for a group stays, and is sent.
   */
  async forgetNumbers(userId: string, ownId: string): Promise<void> {
    await Promise.all([this.queue.forgetSpace(userId, ownId), this.keepMetrics(userId, [])]);
  }

  /** Whether the last answer to a request was 401: the person's sign-in has ended. */
  signInEnded = (): boolean => this.ended;

  /** Whether the person is signing out of this page, which keeps nothing more on its way to Access's sign-out. */
  isLeaving = (): boolean => this.leaving;

  /**
   * Hears an answer's status: 401 says the sign-in has ended, any other that
   * it has not, as when the person signed in again in another tab; the
   * queue then sends at once what waited for that.
   */
  noteAnswer(status: number): void {
    const ended = status === 401;
    if (ended === this.ended) return;
    this.ended = ended;
    this.changed();
    if (!ended) void this.queue.flush();
  }

  /** Forgets a person's waiting entries and their copy, and sends and keeps no more: they are signing out. */
  async forget(userId: string): Promise<void> {
    this.leaving = true;
    this.queue.stop();
    if (this.copy?.userId === userId) {
      this.copy = null;
      this.changed();
    }
    await this.writes.catch(() => undefined);
    await this.store.forget(userId);
  }
}

/** The device of a page in this browser, with its store in IndexedDB where there is one. */
export function createDevice(): Device {
  return new Device(deviceStore());
}

export const DeviceContext = createContext<Device | null>(null);

/** This page's device. Only usable inside `App` or a test's `DeviceContext`. */
export function useDevice(): Device {
  const device = useContext(DeviceContext);
  if (!device) throw new Error("useDevice must be used inside a DeviceContext");
  return device;
}

/** The queue as it stands, drawn again whenever it changes. */
export function useQueueState(): QueueState {
  const { queue } = useDevice();
  return useSyncExternalStore(queue.subscribe, queue.getState);
}

/** The copy the device keeps: undefined until it was read, null for none. */
export function useKeptCopy(): KeptCopy | null | undefined {
  const device = useDevice();
  return useSyncExternalStore(device.subscribe, device.getCopy);
}

/** Whether the last answer said the person's sign-in has ended. */
export function useSignInEnded(): boolean {
  const device = useDevice();
  return useSyncExternalStore(device.subscribe, device.signInEnded);
}

/**
 * Provides the device, and keeps it in step with the page: every answer's
 * status, the queue tried again when the device is back online or shown
 * again, what the queue sends read again once the server took it, and the
 * person's sign-out, or all their numbers deleted, in another of Hearth's
 * pages in this browser.
 */
export function DeviceProvider({ device, children }: { device: Device; children: ReactNode }) {
  const client = useQueryClient();

  useEffect(() => onAnswer((status) => device.noteAnswer(status)), [device]);

  useEffect(() => followSignOuts(device), [device]);

  useEffect(() => followDeletedNumbers(device, client), [device, client]);

  useEffect(() => {
    const again = () => void device.queue.flush();
    const onVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", onVisible);
    const stopHearing = device.queue.onKept((item) => {
      void client.invalidateQueries({ queryKey: numbersKey(item.spaceId) });
      void client.invalidateQueries({ queryKey: wealthKey(item.spaceId) });
    });
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", onVisible);
      stopHearing();
    };
  }, [device, client]);

  return <DeviceContext value={device}>{children}</DeviceContext>;
}
