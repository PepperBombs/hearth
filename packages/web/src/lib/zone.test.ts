import { afterEach, describe, expect, it } from "vitest";
import { deviceTimeZone, sameZone } from "./zone";

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

afterEach(() => {
  env.TZ = "UTC";
});

describe("this device's time zone", () => {
  it("is the one the browser is in, read anew each time", () => {
    expect(deviceTimeZone()).toBe("UTC");
    env.TZ = "Asia/Shanghai";
    expect(deviceTimeZone()).toBe("Asia/Shanghai");
  });
});

describe("sameZone", () => {
  it("knows two names of one zone for one", () => {
    expect(sameZone("Asia/Shanghai", "Asia/Shanghai")).toBe(true);
    expect(sameZone("Asia/Kolkata", "Asia/Calcutta")).toBe(true);
    expect(sameZone("US/Pacific", "America/Los_Angeles")).toBe(true);
    expect(sameZone("UTC", "Etc/UTC")).toBe(true);
  });

  it("tells zones apart that share an offset today", () => {
    expect(sameZone("Asia/Shanghai", "Asia/Singapore")).toBe(false);
    expect(sameZone("America/Los_Angeles", "America/Tijuana")).toBe(false);
  });

  it("compares names it does not know as they are written", () => {
    expect(sameZone("Mars/Olympus", "Mars/Olympus")).toBe(true);
    expect(sameZone("Mars/Olympus", "UTC")).toBe(false);
  });
});
