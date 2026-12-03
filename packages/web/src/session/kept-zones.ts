/**
 * The questions about a time zone answered "Keep" on this device
 * (docs/quantified.md, "Days, weeks and units"): a device in another zone
 * than the one a person's days follow asks once for that pair, so a laptop
 * left in one zone does not ask again, and asks anew in a third. Kept in
 * the browser, for each person, since a device may be shared.
 */

/** One answer: whose, the zone their days followed, and the device's. */
export type KeptZone = { userId: string; days: string; device: string };

export const KEPT_ZONES_STORAGE_KEY = "hearth.keptZones";

/** The answers remembered, the newest last; the oldest are forgotten past this. */
const MOST = 20;

const isKept = (value: unknown): value is KeptZone =>
  typeof value === "object" &&
  value !== null &&
  ["userId", "days", "device"].every((key) => typeof (value as Record<string, unknown>)[key] === "string");

function readKept(storage: Pick<Storage, "getItem"> | undefined): KeptZone[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(KEPT_ZONES_STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isKept) : [];
  } catch {
    return [];
  }
}

const same = (a: KeptZone, b: KeptZone) => a.userId === b.userId && a.days === b.days && a.device === b.device;

/** Whether this question was answered "Keep" on this device. */
export function wasKept(storage: Pick<Storage, "getItem"> | undefined, answer: KeptZone): boolean {
  return readKept(storage).some((kept) => same(kept, answer));
}

/** Remembers that this question was answered "Keep", so that it is not asked again on this device. */
export function noteKept(storage: Pick<Storage, "getItem" | "setItem"> | undefined, answer: KeptZone): void {
  const kept = [...readKept(storage).filter((earlier) => !same(earlier, answer)), answer].slice(-MOST);
  try {
    storage?.setItem(KEPT_ZONES_STORAGE_KEY, JSON.stringify(kept));
  } catch {
    /* Storage can be blocked; the answer then lasts for this visit only. */
  }
}

/** Forgets a person's answers on this device, as they sign out of it; another person's stay. */
export function forgetKept(storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined, userId: string): void {
  const kept = readKept(storage).filter((answer) => answer.userId !== userId);
  try {
    if (kept.length === 0) storage?.removeItem(KEPT_ZONES_STORAGE_KEY);
    else storage?.setItem(KEPT_ZONES_STORAGE_KEY, JSON.stringify(kept));
  } catch {
    /* Storage can be blocked; then nothing was kept in it either. */
  }
}
