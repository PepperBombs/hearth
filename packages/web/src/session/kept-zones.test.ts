import { describe, expect, it } from "vitest";
import { KEPT_ZONES_STORAGE_KEY, noteKept, wasKept } from "./kept-zones";

const LIN = { userId: "u1", days: "Asia/Shanghai", device: "America/Los_Angeles" };

describe("the questions about a time zone answered Keep on this device", () => {
  it("are remembered for that person and that pair alone", () => {
    expect(wasKept(localStorage, LIN)).toBe(false);
    noteKept(localStorage, LIN);
    expect(wasKept(localStorage, LIN)).toBe(true);
    expect(wasKept(localStorage, { ...LIN, userId: "u2" })).toBe(false);
    expect(wasKept(localStorage, { ...LIN, device: "Europe/London" })).toBe(false);
    expect(wasKept(localStorage, { ...LIN, days: "America/Los_Angeles", device: "Asia/Shanghai" })).toBe(false);
    // Noting one twice keeps one.
    noteKept(localStorage, LIN);
    expect(JSON.parse(localStorage.getItem(KEPT_ZONES_STORAGE_KEY) ?? "[]")).toEqual([LIN]);
  });

  it("forget the oldest past twenty", () => {
    for (let n = 0; n < 21; n++) noteKept(localStorage, { ...LIN, device: `Etc/GMT+${n % 12}`, userId: `u${n}` });
    expect(wasKept(localStorage, { ...LIN, device: "Etc/GMT+0", userId: "u0" })).toBe(false);
    expect(wasKept(localStorage, { ...LIN, device: "Etc/GMT+1", userId: "u1" })).toBe(true);
    expect(wasKept(localStorage, { ...LIN, device: "Etc/GMT+8", userId: "u20" })).toBe(true);
  });

  it("ignore what is not theirs in storage, and do without storage", () => {
    localStorage.setItem(KEPT_ZONES_STORAGE_KEY, "{ not json");
    expect(wasKept(localStorage, LIN)).toBe(false);
    localStorage.setItem(KEPT_ZONES_STORAGE_KEY, JSON.stringify([{ userId: "u1" }, 7, LIN]));
    expect(wasKept(localStorage, LIN)).toBe(true);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(wasKept(blocked, LIN)).toBe(false);
    expect(() => noteKept(blocked, LIN)).not.toThrow();
    expect(wasKept(undefined, LIN)).toBe(false);
    expect(() => noteKept(undefined, LIN)).not.toThrow();
  });
});
