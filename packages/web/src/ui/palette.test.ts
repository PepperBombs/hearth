/**
 * The type tests in this file are checked by `pnpm typecheck`, not by the
 * test runner: `expectTypeOf` costs nothing at run time, and a wrong type
 * fails the type check.
 */
import { METRIC_COLORS } from "@hearth/shared";
import { describe, expect, expectTypeOf, it } from "vitest";
import { COLORS, ICONS, type ColorName, type IconName } from "./palette";

describe("the lists of names", () => {
  it("has no duplicates", () => {
    expect(new Set(ICONS).size).toBe(ICONS.length);
    expect(new Set(COLORS).size).toBe(COLORS.length);
  });

  it("has the colours a metric may have on the server, in their order", () => {
    expect([...COLORS]).toEqual([...METRIC_COLORS]);
    expectTypeOf<ColorName>().toEqualTypeOf<(typeof METRIC_COLORS)[number]>();
  });

  it("gives the unions their members", () => {
    expectTypeOf<"shopping-bag">().toExtend<IconName>();
    expectTypeOf<"rocket">().not.toExtend<IconName>();
    expectTypeOf<ColorName>().toEqualTypeOf<"green" | "purple" | "teal" | "amber" | "pink" | "orange" | "blue">();
  });
});
