/**
 * "Update balances" (docs/quantified.md, "Wealth"): what each open account
 * the person may update held at the end of one day, for any day up to
 * tomorrow, on one form. Each box starts at the account's balance on that
 * day; only the balances typed anew are sent, an entry each, all of them or
 * none, through the device's queue (`../numbers/queue.ts`), which keeps them
 * on the device until the server has them. A card's or a loan's is typed as
 * what is owed. Mounted each time its dialog opens.
 */
import type { BalancesRequest, Space, Wealth, WealthAccount } from "@hearth/shared";
import { useId, useRef, useState, type FormEvent } from "react";
import { useLog } from "../numbers/log";
import { balancesLog } from "../numbers/queue";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, DialogBody, Field, Input } from "../ui";
import { isOwed, keptBalance, parseAmount, shownBalance, typedAmount } from "./money";
import { useBalancesOn } from "./queries";
import { accountName, mayLog, newKey, nextDay } from "./rules";

export type UpdateBalancesProps = {
  space: Space;
  wealth: Wealth;
  onClose: () => void;
  /** Says what was saved, for the page's status line. */
  onSaved: (message: string) => void;
};

/** The open accounts the person may update, in their order. */
export function accountsToUpdate(space: Space, wealth: Wealth, userId: string): WealthAccount[] {
  return wealth.accounts.filter((account) => account.metric.archivedAt === null && mayLog(space, account.metric, userId));
}

export function UpdateBalances({ space, wealth, onClose, onSaved }: UpdateBalancesProps) {
  const { t } = usePreferences();
  const { user } = useSession();
  const titleId = useId();
  const accounts = accountsToUpdate(space, wealth, user.id);
  const [day, setDay] = useState(wealth.today);
  const latest = nextDay(wealth.today);
  const dayOk = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= latest;
  const before = useBalancesOn(space.id, dayOk ? day : null);
  /** What the person typed, by account; an account not typed in shows its balance on the day. */
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  /** One key per account, day and value: the same balance sent again is the same entry. */
  const keys = useRef(new Map<string, string>());

  const previous = (metricId: string): number | null => before.data?.balances.find((balance) => balance.metricId === metricId)?.value ?? null;
  const shown = (account: WealthAccount): string => {
    const own = typed[account.metric.id];
    if (own !== undefined) return own;
    const value = previous(account.metric.id);
    return value === null ? "" : typedAmount(shownBalance(account.metric.account, value));
  };

  const save = useLog(space.id, (body: BalancesRequest) => balancesLog(space.id, body));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (day === "") return setProblem(t("wealth.needDate"));
    if (!dayOk) return setProblem(t("wealth.dayTooLate"));
    if (before.data === undefined) return;
    const balances: { metricId: string; value: number; key: string }[] = [];
    for (const account of accounts) {
      const text = shown(account).trim();
      if (text === "") continue;
      const cents = parseAmount(text, true);
      if (cents === null) return setProblem(t("wealth.needBalanceFor", { name: accountName(account.metric, t) }));
      const value = keptBalance(account.metric.account, cents);
      if (value === previous(account.metric.id)) continue;
      const which = `${account.metric.id}|${day}|${value}`;
      const key = keys.current.get(which) ?? newKey();
      keys.current.set(which, key);
      balances.push({ metricId: account.metric.id, value, key });
    }
    if (balances.length === 0) return setProblem(t("wealth.nothingChanged"));
    setProblem(null);
    save.mutate(
      { day, balances },
      {
        onSuccess: (logged) => {
          if (logged.outcome === "refused") return setProblem(t("wealth.changeRefused"));
          if (logged.outcome === "kept") onSaved(balances.length === 1 ? t("wealth.balanceSaved") : t("wealth.balancesSaved", { count: balances.length }));
          else onSaved(t(logged.outcome === "signIn" ? "wealth.balancesKeptSignIn" : "wealth.balancesKept"));
          onClose();
        },
        onError: () => setProblem(t("wealth.changeFailed")),
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <h2 id={titleId} className="text-md font-semibold">
          {t("wealth.updateBalances")}
        </h2>
        <p className="text-fg-2">{t("wealth.updateHint")}</p>
        <Field label={t("wealth.onDate")}>
          {({ id }) => (
            <Input
              id={id}
              type="date"
              value={day}
              max={latest}
              className="num w-auto"
              aria-invalid={!dayOk || undefined}
              onChange={(event) => {
                setDay(event.target.value);
                setTyped({});
                setProblem(null);
              }}
            />
          )}
        </Field>
        <div className="flex flex-col gap-3" aria-busy={before.isFetching || undefined}>
          {accounts.map((account) => {
            const name = accountName(account.metric, t);
            return (
              <Field key={account.metric.id} label={isOwed(account.metric.account) ? t("wealth.owedSuffix", { name }) : name} className="items-stretch">
                {({ id }) => (
                  <div className="flex items-center gap-2">
                    <Input
                      id={id}
                      value={shown(account)}
                      inputMode="decimal"
                      autoComplete="off"
                      className="num"
                      disabled={before.data === undefined}
                      onChange={(event) => setTyped((now) => ({ ...now, [account.metric.id]: event.target.value }))}
                    />
                    <span className="w-9 flex-none text-xs text-fg-3">{account.metric.currency}</span>
                  </div>
                )}
              </Field>
            );
          })}
        </div>
        {before.isError ? <p className="text-xs text-down">{t("wealth.loadFailed")}</p> : null}
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ?? ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("wealth.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {t("wealth.save")}
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}
