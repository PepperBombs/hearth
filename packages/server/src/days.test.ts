/**
 * Days as entries keep them (src/days.ts): counted, added to, and found the
 * Monday and the month of, with no zone and no clock (docs/quantified.md,
 * "Days, weeks and units"). What an instant is in a zone, `localTime`, is
 * tried through the chat's prompt (src/model/chat.test.ts).
 */
import { describe, expect, it } from "vitest";
import { addDays, dayNumber, dayOfNumber, monthEnd, monthsBetween, monthStart, weekStart } from "./days";

describe("days as entries keep them", () => {
  it("counts them from 1 January 1970, before it too", () => {
    expect([dayNumber("1970-01-01"), dayNumber("1970-01-02"), dayNumber("1969-12-31")]).toEqual([0, 1, -1]);
    expect([dayOfNumber(0), dayOfNumber(-1), dayOfNumber(dayNumber("2026-12-01"))]).toEqual(["1970-01-01", "1969-12-31", "2026-12-01"]);
  });

  it("adds days across months, years and 29 February, and takes a year below 100 as it is", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-12-01", -365)).toBe("2025-12-01");
    expect(addDays("0099-12-31", 1)).toBe("0100-01-01");
    expect(addDays("0001-01-01", -1)).toBe("0000-12-31");
  });

  it("finds the Monday of a day's week, a Monday's own included", () => {
    // Monday 30 November 2026 to Sunday 6 December.
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-06"]) expect(weekStart(day), day).toBe("2026-11-30");
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    // 1 January 1970 was a Thursday.
    expect(weekStart("1970-01-01")).toBe("1969-12-29");
    for (let n = dayNumber("1999-12-01"); n < dayNumber("2001-03-01"); n += 1) {
      const day = dayOfNumber(n);
      const monday = weekStart(day);
      expect(new Date(`${monday}T00:00:00Z`).getUTCDay(), day).toBe(1);
      expect(dayNumber(day) - dayNumber(monday), day).toBeLessThan(7);
    }
  });

  it("finds a month's first and last days, and counts the months between two days", () => {
    expect([monthStart("2026-12-17"), monthEnd("2026-12-05")]).toEqual(["2026-12-01", "2026-12-31"]);
    expect([monthEnd("2026-02-10"), monthEnd("2024-02-10"), monthEnd("2100-02-01"), monthEnd("2000-02-01")]).toEqual([
      "2026-02-28",
      "2024-02-29",
      "2100-02-28",
      "2000-02-29",
    ]);
    expect([monthsBetween("2026-01-31", "2026-02-01"), monthsBetween("2025-12-01", "2026-01-31"), monthsBetween("2026-05-01", "2026-05-31")]).toEqual([1, 1, 0]);
  });
});
