/**
 * Signing out on this device (docs/quantified.md, "Offline, a cold start,
 * and signing in"): first the device forgets what it keeps of the person,
 * then Cloudflare Access ends their session at its sign-out address.
 *
 * Forgotten: their entries not yet sent and the copy a start offline draws
 * from (`./device.tsx`), their answers to the time zone's question
 * (`./kept-zones.ts`), the theme and language this browser remembered and
 * any not yet saved, everything in session storage, every cache, and the
 * service worker, which the next visit installs afresh. Another person's
 * waiting entries and answers stay, since a device may be shared: theirs are
 * sent once they are signed in again.
 */
import { LOCALE_STORAGE_KEY } from "../i18n/locale";
import { leaveFor } from "../lib/reload";
import { THEME_STORAGE_KEY } from "../theme/theme";
import type { Device } from "./device";
import { forgetKept } from "./kept-zones";
import { UNSAVED_STORAGE_KEY } from "./unsaved";

/** Cloudflare Access ends the session at this address on whatever site it protects. */
export const SIGN_OUT_PATH = "/cdn-cgi/access/logout";

/** How long the device may take to forget before the person is signed out all the same. */
export const FORGET_WAIT_MS = 3000;

/** What this browser keeps of Hearth's under its own names, the person's answers about zones aside. */
const KEPT_KEYS = [THEME_STORAGE_KEY, LOCALE_STORAGE_KEY, UNSAVED_STORAGE_KEY];

/** Runs `forget`, and swallows what it throws: a store the browser blocks holds nothing to forget. */
function quietly(forget: () => void): void {
  try {
    forget();
  } catch {
    /* Nothing kept there. */
  }
}

/** Forgets what this device keeps of the person. Resolves once all of it is done or has failed; never rejects. */
export async function clearDevice(device: Device, userId: string): Promise<void> {
  const steps: Promise<unknown>[] = [device.forget(userId)];
  quietly(() => {
    const storage = window.localStorage;
    forgetKept(storage, userId);
    for (const key of KEPT_KEYS) storage.removeItem(key);
  });
  quietly(() => window.sessionStorage.clear());
  if (typeof caches !== "undefined") {
    steps.push(caches.keys().then((names) => Promise.all(names.map((name) => caches.delete(name)))));
  }
  if ("serviceWorker" in navigator) {
    steps.push(navigator.serviceWorker.getRegistrations().then((registrations) => Promise.all(registrations.map((one) => one.unregister()))));
  }
  await Promise.allSettled(steps);
}

/**
 * How many of the person's entries wait on the device, to ask before they
 * are forgotten: read afresh, as another tab may have kept some since this
 * page last looked, within `wait` at most, after which what the page knows
 * is the answer.
 */
export async function waitingToSend(device: Device, wait = FORGET_WAIT_MS): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, wait);
  });
  await Promise.race([device.queue.refresh(), late]);
  clearTimeout(timer);
  return device.queue.getState().waiting.length;
}

/**
 * Forgets the person on this device, waiting `wait` at most, then signs
 * them out of Cloudflare Access: the page leaves Hearth.
 */
export async function signOut(device: Device, userId: string, wait = FORGET_WAIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, wait);
  });
  await Promise.race([clearDevice(device, userId), late]);
  clearTimeout(timer);
  leaveFor(SIGN_OUT_PATH);
}
