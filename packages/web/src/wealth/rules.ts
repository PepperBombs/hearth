/**
 * What Wealth's page and forms share: an account's name and type as shown,
 * the names of Spending, Income and Money's categories, who may change a
 * metric or log to it (the server's own rules, src/numbers/checks.ts there,
 * which decide), and the keys and days the forms send.
 */
import {
  INCOME_CATEGORIES,
  SPENDING_CATEGORIES,
  type AccountType,
  type FlowKind,
  type IncomeCategory,
  type Metric,
  type Space,
  type SpendingCategory,
} from "@hearth/shared";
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

export const KIND_LABELS: Readonly<Record<FlowKind, PlainMessageKey>> = {
  spending: "kind.spending",
  income: "kind.income",
};

/** Money's categories, named by Hearth in both languages. */
export const CATEGORY_LABELS: Readonly<Record<SpendingCategory | IncomeCategory, PlainMessageKey>> = {
  food: "category.food",
  groceries: "category.groceries",
  housing: "category.housing",
  utilities: "category.utilities",
  transport: "category.transport",
  shopping: "category.shopping",
  health: "category.health",
  entertainment: "category.entertainment",
  travel: "category.travel",
  education: "category.education",
  kids: "category.kids",
  gifts: "category.gifts",
  insurance: "category.insurance",
  taxes: "category.taxes",
  other: "category.other",
  salary: "category.salary",
  bonus: "category.bonus",
  investment: "category.investment",
  interest: "category.interest",
  gift_received: "category.gift_received",
  refund: "category.refund",
  other_income: "category.other_income",
};

/** The categories offered for a kind: Money's, in Money's order. */
export function categoriesOf(kind: FlowKind): readonly string[] {
  return kind === "income" ? INCOME_CATEGORIES : SPENDING_CATEGORIES;
}

/** A category as shown: one of Money's keys by its name, any other as it was written, none as "No category". */
export function categoryName(category: string | null, t: Translate): string {
  if (category === null) return t("category.none");
  return Object.hasOwn(CATEGORY_LABELS, category) ? t(CATEGORY_LABELS[category as keyof typeof CATEGORY_LABELS]) : category;
}

/** Spending's or Income's name: the person's own words, never translated, else the kind's. */
export function flowName(metric: Pick<Metric, "kind" | "name">, t: Translate): string {
  const name = metric.name?.trim() ?? "";
  return name !== "" ? name : t(KIND_LABELS[metric.kind === "income" ? "income" : "spending"]);
}

/** An account's name as people wrote it, never translated; an empty one shows as "Unknown account", as in Money. */
export function accountName(metric: Pick<Metric, "name">, t: Translate): string {
  const name = metric.name?.trim() ?? "";
  return name === "" ? t("wealth.unknownAccount") : name;
}

/** Who defines, changes and deletes accounts, Spending and Income and their budgets: the person in their own space, a group's owners. */
export function mayChange(space: Pick<Space, "kind" | "role">): boolean {
  return space.kind === "personal" || space.role === "owner";
}

/** Who may update an account's balance, or log to Spending or Income: who may change it, everyone who sees it, or a person its owners named. */
export function mayLog(space: Pick<Space, "kind" | "role">, metric: Pick<Metric, "loggers" | "people">, userId: string): boolean {
  if (mayChange(space) || metric.loggers === "members") return true;
  return metric.people.some((person) => person.userId === userId && person.mayLog);
}

/** A key for one balance or entry, made on this device: 32 hex digits, from the browser's random numbers. */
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
