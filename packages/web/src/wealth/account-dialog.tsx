/**
 * One account: defining it with what it holds, or changing it (its name,
 * type, closing it, what a person's own model may do with it in the chat,
 * and in a group who sees and logs it), with its past balances, each
 * deleted by its writer or a group's owner, and deleting it with its
 * history. Whoever may not change the account sees its past balances
 * alone. Mounted each time its dialog opens, so that it starts from what is
 * saved.
 */
import {
  ACCOUNT_TYPES,
  CURRENCIES,
  currencyOf,
  type AccountType,
  type Currency,
  type Entry,
  type ModelLevel,
  type Space,
  type WealthAccount,
} from "@hearth/shared";
import { Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { PlainMessageKey } from "../i18n";
import { cx } from "../lib/cx";
import { ModelLevelField } from "../numbers/model-level";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Checkbox, DialogBody, Field, IconButton, Input, Row, Rows, Segmented } from "../ui";
import { createMetric, deleteEntry, deleteMetric, patchMetric, postBalances } from "./api";
import { AudienceFields, audienceOf, peopleOf, type Audience } from "./audience";
import { formatDayOf, formatMoney, isOwed, keptBalance, parseAmount } from "./money";
import { useEntries, useWealthChange } from "./queries";
import { TYPE_LABELS, accountName, mayChange, newKey, nextDay } from "./rules";

const CURRENCY_LABELS: Readonly<Record<Currency, PlainMessageKey>> = {
  USD: "settings.currencyUsd",
  CNY: "settings.currencyCny",
};

/** The look of a native drop-down beside the kit's `Input`. */
const SELECT_CLASS = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";

export type AccountDialogProps = {
  space: Space;
  /** The account to change; none to define a new one. */
  account: WealthAccount | null;
  /** The person's today, which a new account's balance is written for at first. */
  today: string;
  onClose: () => void;
  /** Says what was saved, for the page's status line. */
  onSaved: (message: string) => void;
};

export function AccountDialog(props: AccountDialogProps) {
  const { space, account, onClose, onSaved } = props;
  const { t } = usePreferences();
  if (account === null) return <AccountForm {...props} account={null} />;
  const changes = mayChange(space);
  return (
    <div className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        {changes ? (
          <AccountForm {...props} account={account} />
        ) : (
          <h2 className="text-md font-semibold [overflow-wrap:anywhere]">{accountName(account.metric, t)}</h2>
        )}
        <PastBalances space={space} account={account} />
        {changes ? (
          <DeleteAccount space={space} account={account} onClose={onClose} onSaved={onSaved} />
        ) : (
          <div className="flex justify-end">
            <Button onClick={onClose}>{t("wealth.close")}</Button>
          </div>
        )}
      </DialogBody>
    </div>
  );
}

function AccountForm({ space, account, today, onClose, onSaved }: AccountDialogProps) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const metric = account?.metric ?? null;
  const [name, setName] = useState(metric?.name ?? "");
  const [type, setType] = useState<AccountType>(metric?.account ?? "checking");
  const [currency, setCurrency] = useState<Currency>(metric?.currency ?? currencyOf({ currency: user.currency, locale }));
  const [balance, setBalance] = useState("");
  const [day, setDay] = useState(today);
  const [closed, setClosed] = useState(metric !== null && metric.archivedAt !== null);
  // A new one starts at Log only, as every metric does: its level is chosen once it is there.
  const [model, setModel] = useState<ModelLevel>(metric?.model ?? "log");
  const [audience, setAudience] = useState<Audience>(() => audienceOf(metric));
  const [problem, setProblem] = useState<PlainMessageKey | null>(null);
  const group = space.kind === "group";
  const members = space.members.filter((member) => member.role === "member");
  const owed = isOwed(type);
  const latest = nextDay(today);

  const save = useWealthChange(space.id, async (): Promise<void> => {
    const trimmed = name.trim();
    const people = group ? peopleOf(audience, members.map((member) => member.id)) : undefined;
    const shared = group ? { seenBy: audience.seenBy, loggers: audience.loggers, people } : {};
    if (metric === null) {
      const cents = parseAmount(balance, true);
      const id = await createMetric(space.id, { kind: "balance", name: trimmed, currency, account: type, ...shared });
      if (cents !== null) await postBalances(space.id, { day, balances: [{ metricId: id, value: keptBalance(type, cents), key: newKey() }] });
    } else {
      await patchMetric(space.id, metric.id, { name: trimmed, account: type, archived: closed, model, ...shared });
    }
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "") return setProblem("wealth.needName");
    if (metric === null) {
      if (parseAmount(balance, true) === null) return setProblem("wealth.needBalance");
      if (day === "") return setProblem("wealth.needDate");
      if (day > latest) return setProblem("wealth.dayTooLate");
    }
    setProblem(null);
    save.mutate(undefined, {
      onSuccess: () => {
        onSaved(t("wealth.saved"));
        if (metric === null) onClose();
      },
      onError: (error) => setProblem(failureCode(error) === "network" ? "wealth.changeFailed" : "wealth.changeRefused"),
    });
  };

  const body = (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <h2 className="text-md font-semibold [overflow-wrap:anywhere]">{metric === null ? t("wealth.newAccount") : t("wealth.editAccount")}</h2>
      <Field label={t("wealth.name")}>
        {({ id }) => (
          <Input
            id={id}
            value={name}
            maxLength={100}
            placeholder={t("wealth.namePlaceholder")}
            aria-invalid={problem === "wealth.needName" || undefined}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label={t("wealth.type")} className="items-stretch">
        {({ id }) => (
          <select id={id} className={SELECT_CLASS} value={type} onChange={(event) => setType(event.target.value as AccountType)}>
            {ACCOUNT_TYPES.map((value) => (
              <option key={value} value={value}>
                {t(TYPE_LABELS[value])}
              </option>
            ))}
          </select>
        )}
      </Field>
      {metric === null ? (
        <>
          <Field label={t("wealth.currency")} hint={t("wealth.currencyKept")}>
            <Segmented<Currency>
              label={t("wealth.currency")}
              value={currency}
              onChange={setCurrency}
              options={CURRENCIES.map((value) => ({ value, label: t(CURRENCY_LABELS[value]) }))}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={owed ? t("wealth.owed") : t("wealth.balance")} className="items-stretch">
              {({ id }) => (
                <Input
                  id={id}
                  value={balance}
                  inputMode="decimal"
                  autoComplete="off"
                  className="num"
                  aria-invalid={problem === "wealth.needBalance" || undefined}
                  onChange={(event) => setBalance(event.target.value)}
                />
              )}
            </Field>
            <Field label={t("wealth.asOf")} className="items-stretch">
              {({ id }) => (
                <Input
                  id={id}
                  type="date"
                  value={day}
                  max={latest}
                  className="num"
                  aria-invalid={problem === "wealth.needDate" || problem === "wealth.dayTooLate" || undefined}
                  onChange={(event) => setDay(event.target.value)}
                />
              )}
            </Field>
          </div>
        </>
      ) : (
        <>
          <Field label={t("wealth.currency")} hint={t("wealth.currencyKept")}>
            <p>{t(CURRENCY_LABELS[metric.currency ?? "USD"])}</p>
          </Field>
          <Checkbox checked={closed} onChange={setClosed}>
            {t("wealth.closed")}
          </Checkbox>
          <ModelLevelField value={model} onChange={setModel} group={group} />
        </>
      )}
      {group ? (
        <AudienceFields
          space={space}
          audience={audience}
          onChange={setAudience}
          mayLogTitle={t("wealth.mayLog")}
          mayLogNamed={(name) => t("wealth.mayLogNamed", { name })}
        />
      ) : null}
      <p role="status" className="text-xs text-down empty:hidden">
        {problem ? t(problem) : ""}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>{metric === null ? t("wealth.cancel") : t("wealth.close")}</Button>
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {metric === null ? t("wealth.save") : t("wealth.saveChanges")}
        </Button>
      </div>
    </form>
  );

  if (metric !== null) return body;
  return (
    <div className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">{body}</DialogBody>
    </div>
  );
}

/** An account's past balances, newest first, each with who wrote it in a group, and Delete for its writer or an owner. */
function PastBalances({ space, account }: { space: Space; account: WealthAccount }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const entries = useEntries(space.id, account.metric.id);
  const remove = useWealthChange(space.id, (entry: Entry) => deleteEntry(space.id, entry.id));
  const currency = account.metric.currency ?? "USD";
  const writer = (entry: Entry) => {
    const member = space.members.find((person) => person.id === entry.createdBy);
    return member ? t("wealth.by", { name: member.name }) : t("wealth.formerMember");
  };
  const mayDelete = (entry: Entry) => space.kind === "personal" || space.role === "owner" || entry.createdBy === user.id;

  return (
    <section className="flex flex-col gap-1.5" aria-label={t("wealth.balanceHistory")}>
      <h3 className="font-medium">{t("wealth.balanceHistory")}</h3>
      {entries.data === undefined ? (
        <p className="text-fg-3">{entries.isError ? t("wealth.loadFailed") : t("wealth.loading")}</p>
      ) : entries.data.length === 0 ? (
        <p className="text-fg-3">{t("wealth.noBalances")}</p>
      ) : (
        <Rows className="max-h-64 overflow-y-auto">
          {entries.data.map((entry) => (
            <Row key={entry.id} data-entry={entry.id}>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="num">{formatDayOf(entry.day, locale)}</span>
                {space.kind === "group" ? <span className="text-xs text-fg-3">{writer(entry)}</span> : null}
              </div>
              <span className={cx("num flex-none", entry.value < 0 && "text-down")}>{formatMoney(entry.value, currency, locale)}</span>
              {mayDelete(entry) ? (
                <IconButton
                  label={t("wealth.deleteBalance", { date: formatDayOf(entry.day, locale) })}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(entry)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </IconButton>
              ) : null}
            </Row>
          ))}
        </Rows>
      )}
      {remove.isError ? (
        <p role="status" className="text-xs text-down">
          {t("wealth.changeFailed")}
        </p>
      ) : null}
    </section>
  );
}

/** Deleting an account with its history, after a second "Delete". */
function DeleteAccount({ space, account, onClose, onSaved }: { space: Space; account: WealthAccount; onClose: () => void; onSaved: (message: string) => void }) {
  const { t } = usePreferences();
  const [asking, setAsking] = useState(false);
  const remove = useWealthChange(space.id, () => deleteMetric(space.id, account.metric));
  const name = accountName(account.metric, t);
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      {asking ? (
        <>
          <p className="[overflow-wrap:anywhere]">{t("wealth.confirmDeleteAccount", { name })}</p>
          {remove.isError ? (
            <p role="status" className="text-xs text-down">
              {t("wealth.changeFailed")}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setAsking(false)}>{t("wealth.keep")}</Button>
            <Button
              variant="danger"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    onSaved(t("wealth.saved"));
                    onClose();
                  },
                })
              }
            >
              {t("wealth.delete")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" variant="danger" onClick={() => setAsking(true)}>
            <Trash2 size={14} aria-hidden="true" />
            {t("wealth.deleteAccount")}
          </Button>
        </div>
      )}
    </div>
  );
}
