/**
 * A metric's values as a person reads and types them (docs/quantified.md,
 * "Days, weeks and units"): stored in their kind's unit, shown in the
 * person's own, exactly converted both ways, written in their language, and
 * read back from what they type.
 */
import { describe, expect, it } from "vitest";
import { createTranslator } from "../i18n";
import { formatNumber, formatShown, parseNumber, rangeOf, shownBound, shownUnitOf, toShown, toStored, typedNumber, unitLabel } from "./units";

const metric = { units: "metric", jin: false } as const;
const us = { units: "us", jin: false } as const;
const jin = { units: "metric", jin: true } as const;
const en = createTranslator("en");
const zh = createTranslator("zh");

describe("the unit a person reads a kind in", () => {
  it("is hours for sleep and minutes for the other times", () => {
    expect(shownUnitOf("sleep", metric)).toBe("h");
    for (const kind of ["workout", "focus", "study", "exercise", "mindful_minutes"] as const) expect(shownUnitOf(kind, metric)).toBe("min");
  });

  it("follows the person's units for weight and distance, and jin over both", () => {
    expect([shownUnitOf("weight", metric), shownUnitOf("weight", us), shownUnitOf("weight", jin), shownUnitOf("weight", { units: "us", jin: true })]).toEqual([
      "kg",
      "lb",
      "jin",
      "jin",
    ]);
    expect([shownUnitOf("distance", metric), shownUnitOf("distance", us), shownUnitOf("distance", jin)]).toEqual(["km", "mi", "km"]);
  });

  it("is the kind's own for the rest", () => {
    const kinds = ["steps", "mood", "active_energy", "resting_heart_rate", "heart_rate_variability", "own"] as const;
    expect(kinds.map((kind) => shownUnitOf(kind, metric))).toEqual([
      "steps",
      "score",
      "kcal",
      "bpm",
      "ms",
      "own",
    ]);
  });
});

describe("converting", () => {
  it("is exact both ways", () => {
    expect(toShown(450, "h")).toBe(7.5);
    expect(toStored(7.5, "h")).toBe(450);
    expect(toStored(154.8, "lb")).toBe(70.216099);
    expect(toShown(70, "jin")).toBe(140);
    expect(toStored(139, "jin")).toBe(69.5);
    expect(toStored(10, "mi")).toBe(16.09344);
    expect(toShown(16.09344, "mi")).toBeCloseTo(10, 12);
    expect(toShown(12345, "steps")).toBe(12345);
  });

  it("keeps what nothing converts as it was typed, however large", () => {
    expect(toStored(614_178_782_117, "own")).toBe(614_178_782_117);
    expect(toStored(999_999_999_999, "own")).toBe(999_999_999_999);
    expect(toStored(-999_999_999_999, "own")).toBe(-999_999_999_999);
    expect(toStored(12_345_678_901.25, "own")).toBe(12_345_678_901.25);
  });

  it("rounds a bound of a range inward, so that the number shown is taken, and leaves an exact one as it is", () => {
    expect([shownBound(2, "lb", "up"), shownBound(400, "lb", "down")]).toEqual([4.5, 881.8]);
    expect(toStored(4.5, "lb")).toBeGreaterThanOrEqual(2);
    expect(toStored(881.8, "lb")).toBeLessThanOrEqual(400);
    expect([shownBound(2, "jin", "up"), shownBound(400, "jin", "down")]).toEqual([4, 800]);
    expect([shownBound(0, "h", "up"), shownBound(1440, "h", "down")]).toEqual([0, 24]);
    expect(shownBound(1000, "mi", "down")).toBe(621.37);
    expect([shownBound(-999_999_999_999, "own", "up"), shownBound(999_999_999_999, "own", "down")]).toEqual([-999_999_999_999, 999_999_999_999]);
  });
});

describe("writing a value", () => {
  it("writes it with its unit, in both languages", () => {
    expect(formatShown(7.5, "h", en, "en")).toBe("7.5 h");
    expect(formatShown(7.5, "h", zh, "zh")).toBe("7.5 小时");
    expect(formatShown(12345, "steps", en, "en")).toBe("12,345 steps");
    expect(formatShown(12345, "steps", zh, "zh")).toBe("12,345 步");
    expect(formatShown(toShown(70, "lb"), "lb", en, "en")).toBe("154.3 lb");
    expect(formatShown(140, "jin", zh, "zh")).toBe("140 斤");
    expect(formatShown(4, "score", en, "en")).toBe("4 of 5");
    expect(formatShown(4, "score", zh, "zh")).toBe("4 分（满分 5 分）");
  });

  it("writes one of one's own with its label, as typed, and a true minus", () => {
    expect(formatShown(12, "own", en, "en", "pages")).toBe("12 pages");
    expect(formatShown(12, "own", zh, "zh", "pages")).toBe("12 pages");
    expect(formatShown(-3, "own", en, "en", null)).toBe("−3");
    expect(formatNumber(-0.001, "kg", "en")).toBe("0");
  });

  it("puts a value back in a field as it is typed: no grouping, its unit's decimals", () => {
    expect(typedNumber(7.5, "h")).toBe("7.5");
    expect(typedNumber(12345, "steps")).toBe("12345");
    expect(typedNumber(toShown(70, "lb"), "lb")).toBe("154.3");
    expect(typedNumber(70.216099, "kg")).toBe("70.22");
    expect(typedNumber(toShown(440, "h"), "h")).toBe("7.33");
  });

  it("labels a field with its unit's name, or a metric of one's own's label", () => {
    expect(unitLabel("h", { unit: null }, en)).toBe("Hours");
    expect(unitLabel("h", { unit: null }, zh)).toBe("小时");
    expect(unitLabel("jin", { unit: null }, zh)).toBe("斤");
    expect(unitLabel("own", { unit: "pages" }, en)).toBe("pages");
    expect(unitLabel("own", { unit: null }, en)).toBe("Value");
    expect(unitLabel("own", { unit: null }, zh)).toBe("数值");
  });
});

describe("reading what was typed", () => {
  it("reads a number as people type it", () => {
    expect(parseNumber("7.5", false)).toBe(7.5);
    expect(parseNumber(" 7,5 ", false)).toBe(7.5);
    expect(parseNumber("12,345", false)).toBe(12345);
    expect(parseNumber("12 345", false)).toBe(12345);
    expect(parseNumber("１２.５", false)).toBe(12.5);
    expect(parseNumber(".5", false)).toBe(0.5);
    expect(parseNumber("8.", false)).toBe(8);
  });

  it("takes a minus only where a value may be below zero", () => {
    expect(parseNumber("-3", true)).toBe(-3);
    expect(parseNumber("−3", true)).toBe(-3);
    expect(parseNumber("-3", false)).toBeNull();
  });

  it("is null for what is not a number", () => {
    for (const text of ["", " ", "abc", "1.2.3", "7h", "1,23,4", "--3", "Infinity"]) expect(parseNumber(text, true)).toBeNull();
  });

  it("knows what an entry of a kind may hold", () => {
    expect(rangeOf("mood")).toEqual({ min: 1, max: 5, whole: true });
    expect(rangeOf("sleep")).toEqual({ min: 0, max: 1440, whole: false });
    expect(rangeOf("steps").whole).toBe(true);
    expect(rangeOf("own").min).toBeLessThan(0);
  });
});
