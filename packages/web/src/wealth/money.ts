/**
 * Money as Wealth shows and reads it (docs/quantified.md, "Wealth"): amounts
 * travel in cents or fen of their currency, and are written and typed in
 * the reader's language, as Money's page wrote and read them. Plain
 * functions, imported by the page, its forms and its card on Today.
 */
import { OWED_TYPES, type AccountType, type Currency, type Locale, type Money } from "@hearth/shared";

/** Under 10^12 cents or fen, as the server keeps a balance (`KINDS.balance`). */
const MOST = 1_000_000_000_000;

const LANGUAGE: Readonly<Record<Locale, string>> = { en: "en-US", zh: "zh-Hans-CN" };

const formats = new Map<string, Intl.NumberFormat>();
function formatOf(currency: Currency, locale: Locale): Intl.NumberFormat {
  const key = `${currency}:${locale}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LANGUAGE[locale], { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    formats.set(key, format);
  }
  return format;
}

/** Cents or fen as money of their currency: "$1,234.56", "−$12.00" with a true minus, never "-0.00". */
export function formatMoney(cents: number, currency: Currency, locale: Locale): string {
  const amount = Math.abs(cents) < 0.5 ? 0 : cents / 100;
  return formatOf(currency, locale).format(amount).replace("-", "−");
}

/**
 * Money that may be in both currencies as one short text: its sum, "≈ "
 * before one converted at the rate; without a sum, each currency's own,
 * joined by " + " ("$12.00 + CN¥35.00").
 */
export function formatMoneyShort(money: Money, locale: Locale): string {
  if (money.sum) return `${money.sum.approximate ? "≈ " : ""}${formatMoney(money.sum.amount, money.sum.currency, locale)}`;
  return money.byCurrency.map((part) => formatMoney(part.amount, part.currency, locale)).join(" + ");
}

/** With its sign always shown: "+$12.00", "−$12.00". */
export function formatSigned(cents: number, currency: Currency, locale: Locale): string {
  return `${cents >= 0.5 ? "+" : ""}${formatMoney(cents, currency, locale)}`;
}

/**
 * An amount as typed, in cents or fen: "1,234.5", "¥ 30", "１２" in
 * full-width digits, a leading minus where `signed`; at most two decimals,
 * under 10^12 cents. Null when it is not one.
 */
export function parseAmount(text: string, signed: boolean): number | null {
  const plain = text
    .normalize("NFKC")
    .replace(/[\s,]/g, "")
    .replace(/^([-−]?)[$¥￥]/, "$1")
    .replace(/^−/, "-");
  if (!(signed ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/).test(plain)) return null;
  const cents = Math.round(Number(plain) * 100);
  return Number.isFinite(cents) && Math.abs(cents) < MOST ? cents : null;
}

/** Cents as an amount to type again: "1234.5", "-30". */
export function typedAmount(cents: number): string {
  return String(Math.round(cents) / 100);
}

/** Whether an account is a debt: what is typed for it is what is owed, kept below zero. */
export function isOwed(account: AccountType | null): boolean {
  return account !== null && (OWED_TYPES as readonly AccountType[]).includes(account);
}

/** A balance as typed for an account: a card's or a loan's is what is owed. */
export const shownBalance = (account: AccountType | null, cents: number): number => (isOwed(account) ? -cents : cents);

/** A balance as kept, from what was typed for an account. */
export const keptBalance = shownBalance;

/** A day of a person's ("2026-12-01") in their language, with its year: "Dec 1, 2026", "2026年12月1日". */
export function formatDayOf(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LANGUAGE[locale], { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** A day's month in a person's language: "December 2026", "2026年12月". */
export function formatMonthOf(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LANGUAGE[locale], { year: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** A day of a person's in their language, short, with no year: "Dec 1", "12月1日". */
export function formatShortDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LANGUAGE[locale], { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** A moment in a person's language, as a day of their own zone: "Dec 2, 2026". */
export function formatMomentDay(iso: string, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(LANGUAGE[locale], { year: "numeric", month: "short", day: "numeric", timeZone }).format(new Date(iso));
}

/** A rate as written: "7.2". */
export function formatRate(rate: number, locale: Locale): string {
  return new Intl.NumberFormat(LANGUAGE[locale], { maximumFractionDigits: 4 }).format(rate);
}
