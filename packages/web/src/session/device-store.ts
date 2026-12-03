/**
 * What this device keeps for Hearth between visits (docs/quantified.md,
 * "Offline, a cold start, and signing in"), in the browser's IndexedDB on
 * Hearth's own origin: the entries logged here that the server has not yet
 * taken (the queue, `../numbers/queue.ts`), and a copy of the last session
 * with the metrics of that person's Today, their definitions alone and no
 * history, so that Hearth starts and logs with no network. Each record is
 * kept under its person's ID; signing out forgets that person's
 * (`./sign-out.ts`).
 *
 * Where IndexedDB cannot be opened (a browser that withholds it, or a test's
 * jsdom), the same store is kept in memory, for as long as the page is open.
 */
import type { BalancesRequest, Metric, NewEntryRequest, Session } from "@hearth/shared";
import type { FailureCode } from "./api";

/** What a waiting entry sends: one value logged, or "Update balances", all of them or none. */
export type WaitingSend =
  | { kind: "entry"; metricId: string; body: NewEntryRequest }
  | { kind: "balances"; body: BalancesRequest };

/** One log the server has not yet taken. */
export type Waiting = {
  /** The entry's key (each balance's, joined, for "Update balances"): the same log sent again is the same entry. */
  id: string;
  /** Who logged it: it is sent only under their session. */
  userId: string;
  spaceId: string;
  /** When it was logged on this device, in milliseconds: entries are sent in this order. */
  at: number;
  send: WaitingSend;
  /** Set once the server turned it down after it was logged: never sent again, kept to say so. */
  refused?: FailureCode;
};

/** The last session this device was let in with, and the metrics of that person's Today: what a start offline draws. */
export type KeptCopy = {
  userId: string;
  session: Session;
  /** The metrics of their Today's tiles, in its order: definitions alone, no values. */
  metrics: Metric[];
};

export interface DeviceStore {
  /** Every waiting entry on this device, everyone's. */
  waiting(): Promise<Waiting[]>;
  /** Keeps an entry, or replaces the one of the same ID. */
  putWaiting(item: Waiting): Promise<void>;
  deleteWaiting(ids: readonly string[]): Promise<void>;
  kept(): Promise<KeptCopy | null>;
  /** Keeps this copy in place of whatever copy there was: a device keeps one. */
  keep(copy: KeptCopy): Promise<void>;
  /** Forgets a person's waiting entries, and their copy. */
  forget(userId: string): Promise<void>;
}

/** The store in memory: for a page whose browser gives it no IndexedDB, and for tests. */
export function memoryStore(): DeviceStore {
  const items = new Map<string, Waiting>();
  let copy: KeptCopy | null = null;
  // Copied in and out, as IndexedDB does, so that nobody changes what is kept by changing what they hold.
  const clone = <T>(value: T): T => structuredClone(value);
  return {
    waiting: async () => [...items.values()].map(clone),
    putWaiting: async (item) => {
      items.set(item.id, clone(item));
    },
    deleteWaiting: async (ids) => {
      for (const id of ids) items.delete(id);
    },
    kept: async () => (copy === null ? null : clone(copy)),
    keep: async (next) => {
      copy = clone(next);
    },
    forget: async (userId) => {
      for (const [id, item] of items) if (item.userId === userId) items.delete(id);
      if (copy?.userId === userId) copy = null;
    },
  };
}

const DATABASE = "hearth";
const VERSION = 1;
const WAITING = "waiting";
const KEPT = "kept";

function opened(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(DATABASE, VERSION);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains(WAITING)) db.createObjectStore(WAITING, { keyPath: "id" });
      if (!db.objectStoreNames.contains(KEPT)) db.createObjectStore(KEPT, { keyPath: "userId" });
    };
    opening.onsuccess = () => {
      const db = opening.result;
      // A newer Hearth in another tab, or the database deleted from the browser's settings: let it go.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    opening.onerror = () => reject(opening.error ?? new Error("IndexedDB could not be opened."));
    opening.onblocked = () => reject(new Error("IndexedDB is held by an older Hearth in another tab."));
  });
}

/** Runs `work` in one transaction over `stores`, and resolves with what it gives once the transaction is done. */
function inTransaction<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, mode);
    let result: () => T = () => undefined as T;
    transaction.oncomplete = () => resolve(result());
    transaction.onerror = () => reject(transaction.error ?? new Error("An IndexedDB transaction failed."));
    transaction.onabort = () => reject(transaction.error ?? new Error("An IndexedDB transaction was aborted."));
    result = work(transaction);
  });
}

/** The store in IndexedDB, opened on first use; in memory, for this page, should that fail. */
export function indexedStore(factory: IDBFactory): DeviceStore {
  let database: Promise<DeviceStore> | null = null;
  const fallback = memoryStore();
  const store = (): Promise<DeviceStore> => {
    database ??= opened(factory).then(
      (db): DeviceStore => ({
        waiting: () =>
          inTransaction(db, [WAITING], "readonly", (transaction) => {
            const all = transaction.objectStore(WAITING).getAll();
            return () => all.result as Waiting[];
          }),
        putWaiting: (item) =>
          inTransaction(db, [WAITING], "readwrite", (transaction) => {
            transaction.objectStore(WAITING).put(item);
            return () => undefined;
          }),
        deleteWaiting: (ids) =>
          inTransaction(db, [WAITING], "readwrite", (transaction) => {
            for (const id of ids) transaction.objectStore(WAITING).delete(id);
            return () => undefined;
          }),
        kept: () =>
          inTransaction(db, [KEPT], "readonly", (transaction) => {
            const all = transaction.objectStore(KEPT).getAll();
            return () => (all.result[0] as KeptCopy | undefined) ?? null;
          }),
        keep: (copy) =>
          inTransaction(db, [KEPT], "readwrite", (transaction) => {
            const kept = transaction.objectStore(KEPT);
            kept.clear();
            kept.put(copy);
            return () => undefined;
          }),
        forget: (userId) =>
          inTransaction(db, [WAITING, KEPT], "readwrite", (transaction) => {
            const waiting = transaction.objectStore(WAITING);
            const all = waiting.getAll();
            all.onsuccess = () => {
              for (const item of all.result as Waiting[]) if (item.userId === userId) waiting.delete(item.id);
            };
            transaction.objectStore(KEPT).delete(userId);
            return () => undefined;
          }),
      }),
      () => fallback,
    );
    return database;
  };
  return {
    waiting: async () => (await store()).waiting(),
    putWaiting: async (item) => (await store()).putWaiting(item),
    deleteWaiting: async (ids) => (await store()).deleteWaiting(ids),
    kept: async () => (await store()).kept(),
    keep: async (copy) => (await store()).keep(copy),
    forget: async (userId) => (await store()).forget(userId),
  };
}

/** This browser's store: IndexedDB where it has one, else memory. */
export function deviceStore(): DeviceStore {
  return typeof indexedDB === "undefined" ? memoryStore() : indexedStore(indexedDB);
}
