import { describe, expectTypeOf, it } from "vitest";
import type { Localized as SdkLocalized } from "@hearth/sdk";
import type { Localized } from "@hearth/shared";

describe("text in both languages", () => {
  it("means the same in the SDK as in the contract with the server", () => {
    expectTypeOf<SdkLocalized>().toEqualTypeOf<Localized>();
  });
});
