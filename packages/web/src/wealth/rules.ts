/**
 * What Wealth's page and forms share: an account's name and type as shown,
 * who may change an account or update its balance (the server's own rules,
 * src/numbers/checks.ts there, which decide), and the keys and days
 * "Update balances" sends.
 */
import type { AccountType, Metric, Space } from "@hearth/shared";
import type { PlainMessageKey, Translate } from "../i18n";

export const TYPE_LABELS: Readonly<Record<AccountType, PlainMessageKey>> = {
  cash: "wealth.typeCash",
  checking: "wealth.typeChecking",
  savings: "wealth.typeSavings",
  credit: "wealth.typeCredit",
  investment: "wealth.typeInvestment",
  loan: "wealth.typeLoan",
  other: "wealth.typeOther",
};

/** An account's name as people wrote it, never translated; an empty one shows as "Unknown account", as in Money. */
export function accountName(metric: Pick<Metric, "name">, t: Translate): string {
  const name = metric.name?.trim() ?? "";
  return name === "" ? t("wealth.unknownAccount") : name;
}

/** Who defines, changes and deletes accounts: the person in their own space, a group's owners. */
export function mayChange(space: Pick<Space, "kind" | "role">): boolean {
  return space.kind === "personal" || space.role === "owner";
}

/** Who may update an account's balance: who may change it, everyone who sees it, or a person its owners named. */
export function mayLog(space: Pick<Space, "kind" | "role">, metric: Pick<Metric, "loggers" | "people">, userId: string): boolean {
  if (mayChange(space) || metric.loggers === "members") return true;
  return metric.people.some((person) => person.userId === userId && person.mayLog);
}

/** A key for one balance, made on this device: 32 hex digits, from the browser's random numbers. */
export function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The day after a day ("2026-12-01" → "2026-12-02"). */
export function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
