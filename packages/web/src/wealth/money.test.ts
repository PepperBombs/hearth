/**
 * Money as Wealth writes and reads it: amounts in cents or fen, in the
 * reader's language, typed as Money's page took them.
 */
import { describe, expect, it } from "vitest";
import { formatDayOf, formatMoney, formatSigned, isOwed, keptBalance, parseAmount, shownBalance, typedAmount } from "./money";

describe("money", () => {
  it("writes cents as money of their currency in each language, with a true minus and never −0", () => {
    expect(formatMoney(123456, "USD", "en")).toBe("$1,234.56");
    expect(formatMoney(-1200, "USD", "en")).toBe("−$12.00");
    expect(formatMoney(720000, "CNY", "zh")).toBe("¥7,200.00");
    expect(formatMoney(-0.4, "USD", "en")).toBe("$0.00");
    expect(formatSigned(26500, "USD", "en")).toBe("+$265.00");
    expect(formatSigned(-26500, "USD", "en")).toBe("−$265.00");
  });

  it("reads amounts as typed, in cents, and refuses what is not one", () => {
    expect(parseAmount("1,234.5", false)).toBe(123450);
    expect(parseAmount("¥ 30", false)).toBe(3000);
    expect(parseAmount("１２", false)).toBe(1200);
    expect(parseAmount("-30", true)).toBe(-3000);
    expect(parseAmount("−$12.05", true)).toBe(-1205);
    expect(parseAmount("-30", false)).toBeNull();
    expect(parseAmount("1.234", true)).toBeNull();
    expect(parseAmount("twelve", true)).toBeNull();
    expect(parseAmount("", true)).toBeNull();
    // Under 10^12 cents, as the server keeps a balance.
    expect(parseAmount("9999999999.99", true)).toBe(999_999_999_999);
    expect(parseAmount("10000000000", true)).toBeNull();
    expect(typedAmount(123450)).toBe("1234.5");
    expect(typedAmount(-3000)).toBe("-30");
  });

  it("types a card's or a loan's balance as what is owed, kept below zero", () => {
    expect(isOwed("credit")).toBe(true);
    expect(isOwed("loan")).toBe(true);
    expect(isOwed("checking")).toBe(false);
    expect(isOwed(null)).toBe(false);
    expect(keptBalance("credit", 50000)).toBe(-50000);
    expect(shownBalance("credit", -50000)).toBe(50000);
    expect(keptBalance("savings", 50000)).toBe(50000);
  });

  it("writes a person's day with its year, whatever this device's zone", () => {
    expect(formatDayOf("2026-12-01", "en")).toBe("Dec 1, 2026");
    expect(formatDayOf("2026-12-01", "zh")).toBe("2026年12月1日");
  });
});
