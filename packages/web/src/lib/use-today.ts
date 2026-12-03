/**
 * A person's today: the date in their own zone (docs/quantified.md, "Days,
 * weeks and units"), whatever zone this device is in, kept right while the
 * page stays open.
 */
import { useEffect, useState } from "react";

const formats = new Map<string, Intl.DateTimeFormat>();

/** The parts of an instant's wall-clock time in a zone. */
function partsIn(zone: string, instant: Date): Record<"year" | "month" | "day" | "hour" | "minute" | "second", number> {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formats.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(instant).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** The date an instant is in a zone: "2026-11-10". A zone this browser does not know counts as UTC. */
export function dayIn(zone: string, instant: Date): string {
  let parts;
  try {
    parts = partsIn(zone, instant);
  } catch {
    parts = partsIn("UTC", instant);
  }
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/** The longest wait between two looks at the date: a change of summer time can move a zone's midnight by an hour. */
const MOST_WAIT = 60 * 60 * 1000;

/**
 * Milliseconds from `now` until one second into the next day in a zone, by
 * its wall clock as it is now, and at most an hour: a change of summer time
 * moves the wall clock, and the date is looked at again then.
 */
export function msUntilTomorrow(now: Date, zone: string): number {
  let parts;
  try {
    parts = partsIn(zone, now);
  } catch {
    parts = partsIn("UTC", now);
  }
  const past = ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 + now.getMilliseconds();
  return Math.min(MOST_WAIT, 24 * 60 * 60 * 1000 - past + 1000);
}

/**
 * The person's today in their zone, "2026-11-10", kept right while the page
 * stays open.
 *
 * It changes at their midnight. A timer alone is not enough: a phone or a
 * laptop that sleeps through midnight does not run timers, so the date is
 * also looked at whenever the page is shown again or gets the focus back,
 * and whenever the zone changes.
 */
export function useToday(zone: string): string {
  const [today, setToday] = useState(() => dayIn(zone, new Date()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitForMidnight = () => {
      clearTimeout(timer);
      timer = setTimeout(check, msUntilTomorrow(new Date(), zone));
    };
    function check() {
      const now = dayIn(zone, new Date());
      setToday((shown) => (shown === now ? shown : now));
      waitForMidnight();
    }
    const whenShown = () => {
      if (document.visibilityState === "visible") check();
    };

    check();
    document.addEventListener("visibilitychange", whenShown);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", whenShown);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [zone]);

  return today;
}
