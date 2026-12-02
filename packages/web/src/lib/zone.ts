/**
 * Time zones as this device knows them (docs/quantified.md, "Days, weeks
 * and units"). A person's days follow the zone saved with them on the
 * server; this device's own zone is only what the web app sets while they
 * have none, and offers to follow when it differs.
 */
import { useSyncExternalStore } from "react";

/** The zone this device is in, as the browser names it, such as "Asia/Shanghai"; null when it gives none. */
export function deviceTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && zone !== "" ? zone : null;
  } catch {
    return null;
  }
}

/** A zone's name as this browser writes it, so that two names of one zone, such as "Asia/Calcutta" and "Asia/Kolkata", read as one. */
function canonical(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

/** Whether two names are of one zone. */
export function sameZone(a: string, b: string): boolean {
  return a === b || canonical(a) === canonical(b);
}

/** A device that slept moves with its owner: its zone is read again whenever the page is shown or looked at again. */
function subscribe(onChange: () => void): () => void {
  const whenShown = () => {
    if (document.visibilityState === "visible") onChange();
  };
  document.addEventListener("visibilitychange", whenShown);
  window.addEventListener("focus", onChange);
  window.addEventListener("pageshow", onChange);
  return () => {
    document.removeEventListener("visibilitychange", whenShown);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("pageshow", onChange);
  };
}

/** The zone this device is in now. */
export function useDeviceZone(): string | null {
  return useSyncExternalStore(subscribe, deviceTimeZone, () => null);
}
