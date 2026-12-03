/**
 * One budget of a Spending (docs/quantified.md, "Wealth"): the most to spend
 * on one of Money's categories each month, in a currency of its own (the
 * person's own at first), set in place of the one it had. By whoever may
 * change the Spending. Mounted each time its dialog opens.
 */
import { CURRENCIES, SPENDING_CATEGORIES, currencyOf, type Budget, type Currency, type Metric, type Space } from "@hearth/shared";
import { useId, useState, type FormEvent } from "react";
import type { PlainMessageKey } from "../i18n";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, DialogBody, Field, Input, Segmented } from "../ui";
import { putBudget } from "./api";
import { parseAmount, typedAmount } from "./money";
import { useWealthChange } from "./queries";
import { categoryName } from "./rules";

const CURRENCY_LABELS: Readonly<Record<Currency, PlainMessageKey>> = {
  USD: "settings.currencyUsd",
  CNY: "settings.currencyCny",
};

/** The look of a native drop-down beside the kit's `Input`. */
const SELECT_CLASS = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";

export type BudgetDialogProps = {
  space: Space;
  /** The Spending it is a budget of. */
  metric: Metric;
  /** The budget to change; none to set a new one. */
  budget: Budget | null;
  /** The categories that have a budget already, which a new one cannot take. */
  taken: readonly string[];
  onClose: () => void;
  /** Says what was saved, for the page's status line. */
  onSaved: (message: string) => void;
};

/** The categories a new budget may take: Money's, but those with a budget already. */
export function freeCategories(taken: readonly string[]): string[] {
  return SPENDING_CATEGORIES.filter((category) => !taken.includes(category));
}

export function BudgetDialog({ space, metric, budget, taken, onClose, onSaved }: BudgetDialogProps) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const titleId = useId();
  const free = freeCategories(taken);
  const [category, setCategory] = useState(budget?.category ?? free[0] ?? "");
  const [amount, setAmount] = useState(budget ? typedAmount(budget.amount) : "");
  const [currency, setCurrency] = useState<Currency>(budget?.currency ?? currencyOf({ currency: user.currency, locale }));
  const [problem, setProblem] = useState<PlainMessageKey | null>(null);
  const save = useWealthChange(space.id, (cents: number) => putBudget(space.id, metric.id, category, { amount: cents, currency }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const cents = parseAmount(amount, false);
    if (cents === null || cents === 0) return setProblem("wealth.needLimit");
    setProblem(null);
    save.mutate(cents, {
      onSuccess: () => {
        onSaved(t("wealth.saved"));
        onClose();
      },
      onError: (error) => setProblem(failureCode(error) === "network" ? "wealth.changeFailed" : "wealth.changeRefused"),
    });
  };

  return (
    <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <h2 id={titleId} className="text-md font-semibold">
          {budget ? t("wealth.editBudget") : t("wealth.newBudget")}
        </h2>
        {budget ? (
          <Field label={t("wealth.category")}>
            <p className="[overflow-wrap:anywhere]">{categoryName(budget.category, t)}</p>
          </Field>
        ) : free.length === 0 ? (
          <p className="text-fg-2">{t("wealth.everyCategory")}</p>
        ) : (
          <Field label={t("wealth.category")} className="items-stretch">
            {({ id }) => (
              <select id={id} className={SELECT_CLASS} value={category} onChange={(event) => setCategory(event.target.value)}>
                {free.map((value) => (
                  <option key={value} value={value}>
                    {categoryName(value, t)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label={t("wealth.perMonth")} className="items-stretch">
          {({ id }) => (
            <Input
              id={id}
              value={amount}
              inputMode="decimal"
              autoComplete="off"
              className="num"
              aria-invalid={problem === "wealth.needLimit" || undefined}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field label={t("wealth.currency")}>
          <Segmented<Currency>
            label={t("wealth.currency")}
            value={currency}
            onChange={setCurrency}
            options={CURRENCIES.map((value) => ({ value, label: t(CURRENCY_LABELS[value]) }))}
          />
        </Field>
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ? t(problem) : ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("wealth.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={save.isPending || category === ""}>
            {t("wealth.save")}
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}
