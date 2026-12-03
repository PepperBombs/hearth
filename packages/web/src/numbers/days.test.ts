/**
 * A person's days as numbers and the days and months around one
 * (`days.ts`): across a month's end, a year's and a leap day.
 */
import { describe, expect, it } from "vitest";
import { addDays, addMonths, dayNumber, dayOfNumber, monthOf, monthStart, weekdayOf } from "./days";

describe("days", () => {
  it("count days and step across a year's end and a leap day", () => {
    expect(dayOfNumber(dayNumber("2026-12-02"))).toBe("2026-12-02");
    expect(dayNumber("2027-01-01") - dayNumber("2026-12-31")).toBe(1);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-12-02", -364)).toBe("2025-12-03");
  });

  it("place a day in its week, Monday first", () => {
    expect(weekdayOf("2026-11-30")).toBe(0);
    expect(weekdayOf("2026-12-02")).toBe(2);
    expect(weekdayOf("2026-12-06")).toBe(6);
  });

  it("name a day's month, its first day, and the months around it", () => {
    expect(monthOf("2026-12-02")).toBe("2026-12");
    expect(monthStart("2026-12")).toBe("2026-12-01");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-11", -11)).toBe("2025-12");
    expect(addMonths("2026-11", 0)).toBe("2026-11");
  });
});
