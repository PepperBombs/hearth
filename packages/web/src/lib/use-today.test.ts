/**
 * A person's today is the date in their own zone, not the device's (every
 * test's device is in UTC), kept right while the page stays open: at their
 * midnight, after the device slept, and when their zone changes.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayIn, msUntilTomorrow, useToday } from "./use-today";

describe("dayIn", () => {
  it("is the date in the zone, whatever the device's", () => {
    // 20:00 UTC on 30 November: 1 December in Shanghai, still 30 November in Los Angeles.
    const instant = new Date("2026-11-30T20:00:00.000Z");
    expect(dayIn("Asia/Shanghai", instant)).toBe("2026-12-01");
    expect(dayIn("America/Los_Angeles", instant)).toBe("2026-11-30");
    expect(dayIn("UTC", instant)).toBe("2026-11-30");
  });

  it("counts a zone the browser does not know as UTC", () => {
    expect(dayIn("Nowhere/Sample", new Date("2026-11-30T23:30:00.000Z"))).toBe("2026-11-30");
  });
});

describe("msUntilTomorrow", () => {
  it("is the time left until one second past the zone's midnight", () => {
    expect(msUntilTomorrow(new Date("2026-11-10T23:59:30.000Z"), "UTC")).toBe(31_000);
    // 23:59:30 in Shanghai is 15:59:30 UTC.
    expect(msUntilTomorrow(new Date("2026-11-10T15:59:30.000Z"), "Asia/Shanghai")).toBe(31_000);
  });

  it("waits an hour at the most, so that a change of summer time is seen", () => {
    expect(msUntilTomorrow(new Date("2026-11-10T00:00:00.000Z"), "UTC")).toBe(60 * 60 * 1000);
    expect(msUntilTomorrow(new Date("2026-12-31T23:00:00.000Z"), "UTC")).toBe(60 * 60 * 1000);
  });
});

describe("useToday", () => {
  beforeEach(() => {
    // 23:59:30 on 10 November in Shanghai; the device, in UTC, says 15:59:30.
    vi.useFakeTimers({ now: new Date("2026-11-10T15:59:30.000Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("changes at the person's midnight while the page stays open, and again the night after", () => {
    const { result } = renderHook(() => useToday("Asia/Shanghai"));
    expect(result.current).toBe("2026-11-10");

    act(() => void vi.advanceTimersByTime(29_000));
    expect(result.current).toBe("2026-11-10");
    act(() => void vi.advanceTimersByTime(2_000));
    // The device's own date is still 10 November.
    expect(result.current).toBe("2026-11-11");

    act(() => void vi.advanceTimersByTime(24 * 60 * 60 * 1000));
    expect(result.current).toBe("2026-11-12");
  });

  it("catches up when the page is shown again after the device slept through midnight", () => {
    const { result } = renderHook(() => useToday("Asia/Shanghai"));
    // The clock moves on, but no timer runs: that is what sleep looks like.
    vi.setSystemTime(new Date("2026-11-11T07:30:00.000Z"));
    expect(result.current).toBe("2026-11-10");

    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(result.current).toBe("2026-11-11");
  });

  it("catches up when the window gets the focus back", () => {
    const { result } = renderHook(() => useToday("Asia/Shanghai"));
    vi.setSystemTime(new Date("2026-11-12T09:00:00.000Z"));
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(result.current).toBe("2026-11-12");
  });

  it("follows the person's zone when it changes", () => {
    const { result, rerender } = renderHook(({ zone }) => useToday(zone), { initialProps: { zone: "Asia/Shanghai" } });
    expect(result.current).toBe("2026-11-10");
    vi.setSystemTime(new Date("2026-11-10T17:00:00.000Z"));
    rerender({ zone: "America/Los_Angeles" });
    expect(result.current).toBe("2026-11-10");
    rerender({ zone: "Asia/Shanghai" });
    expect(result.current).toBe("2026-11-11");
  });

  it("stops watching when it is no longer used", () => {
    const { unmount } = renderHook(() => useToday("UTC"));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
