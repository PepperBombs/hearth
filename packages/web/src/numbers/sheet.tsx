/**
 * The sheet a number is logged on (docs/quantified.md, "Logging in
 * seconds"). Its first form, from step 7, is money's: what was spent or
 * earned, in the person's own currency (or the other, a tap away), with
 * their last category chosen, on today or any day up to tomorrow, with a
 * note. Step 9 adds the rest of the sheet: the other kinds, the chips, a
 * mood's faces, and the focus raised in the tap's own handler.
 *
 * In the person's own space, the first log of Spending or Income defines
 * it; in a group its owners do, and the sheet logs to one the person may.
 * Each log carries a key made on the device for what it says: sent again,
 * it is the same entry. Mounted each time its dialog opens.
 */
import { CURRENCIES, currencyOf, type Currency, type FlowKind, type Metric, type Space } from "@hearth/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { PlainMessageKey } from "../i18n";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, DialogBody, Field, Input, Segmented } from "../ui";
import { createMetric, postEntry } from "../wealth/api";
import { parseAmount } from "../wealth/money";
import { useWealthChange } from "../wealth/queries";
import { KIND_LABELS, categoriesOf, categoryName, flowName, newKey, nextDay } from "../wealth/rules";

const CURRENCY_LABELS: Readonly<Record<Currency, PlainMessageKey>> = {
  USD: "settings.currencyUsd",
  CNY: "settings.currencyCny",
};

/** The look of a native drop-down beside the kit's `Input`. */
const SELECT_CLASS = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";

export type MoneySheetProps = {
  space: Space;
  kind: FlowKind;
  /** The open metrics of the kind the person may log to, in their order; none in their own space before the first log. */
  metrics: readonly Metric[];
  /** The person's today, the day logged at first. */
  today: string;
  /** The category the person chose last for a metric, which the form starts at; null for none. */
  lastCategory: (metricId: string | null) => string | null;
  onClose: () => void;
  /** Says what was logged, for the page's status line. */
  onLogged: (message: string) => void;
};

/** What a log says, by which its key is kept: the same log sent again is the same entry. */
type Log = { metricId: string | null; day: string; value: number; currency: Currency; tag: string; note: string };

export function MoneySheet({ space, kind, metrics, today, lastCategory, onClose, onLogged }: MoneySheetProps) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const titleId = useId();
  const amountRef = useRef<HTMLInputElement>(null);
  const [metricId, setMetricId] = useState<string | null>(metrics[0]?.id ?? null);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<Currency>(currencyOf({ currency: user.currency, locale }));
  const [category, setCategory] = useState(() => lastCategory(metrics[0]?.id ?? null) ?? categoriesOf(kind)[0] ?? "");
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<PlainMessageKey | null>(null);
  const keys = useRef(new Map<string, string>());
  /** The metric the first log in the person's own space defined, kept should that log be sent again. */
  const defined = useRef<string | null>(null);
  const latest = nextDay(today);
  const offered = categoriesOf(kind);
  const metric = metrics.find((candidate) => candidate.id === metricId) ?? null;

  useEffect(() => amountRef.current?.focus(), []);

  const save = useWealthChange(space.id, async (log: Log): Promise<void> => {
    // In the person's own space, the one this sheet defined, or one the page has loaded since: a log sent
    // again after the answer to defining it was lost goes to that one, not to a second.
    let id = log.metricId ?? defined.current ?? metrics[0]?.id ?? null;
    if (id === null) {
      id = await createMetric(space.id, { kind });
      defined.current = id;
    }
    const which = JSON.stringify([log.metricId, log.day, log.value, log.currency, log.tag, log.note]);
    const key = keys.current.get(which) ?? newKey();
    keys.current.set(which, key);
    await postEntry(space.id, id, {
      key,
      day: log.day,
      value: log.value,
      currency: log.currency,
      tag: log.tag,
      ...(log.note.trim() === "" ? {} : { note: log.note.trim() }),
    });
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = parseAmount(amount, false);
    if (value === null || value === 0) {
      setProblem("sheet.needAmount");
      amountRef.current?.focus();
      return;
    }
    if (day === "") return setProblem("sheet.needDate");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > latest) return setProblem("sheet.dayTooLate");
    setProblem(null);
    save.mutate(
      { metricId, day, value, currency, tag: category, note },
      {
        onSuccess: () => {
          onLogged(t("sheet.logged"));
          onClose();
        },
        onError: (error) => setProblem(failureCode(error) === "network" ? "sheet.failed" : "sheet.refused"),
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <h2 id={titleId} className="text-md font-semibold [overflow-wrap:anywhere]">
          {metric ? flowName(metric, t) : t(KIND_LABELS[kind])}
        </h2>
        <Field label={t("sheet.amount")} className="items-stretch">
          {({ id }) => (
            <Input
              id={id}
              ref={amountRef}
              value={amount}
              inputMode="decimal"
              autoComplete="off"
              className="num text-lg"
              aria-invalid={problem === "sheet.needAmount" || undefined}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field label={t("sheet.currency")}>
          <Segmented<Currency>
            label={t("sheet.currency")}
            value={currency}
            onChange={setCurrency}
            options={CURRENCIES.map((value) => ({ value, label: t(CURRENCY_LABELS[value]) }))}
          />
        </Field>
        <Field label={t("sheet.category")} className="items-stretch">
          {({ id }) => (
            <select id={id} className={SELECT_CLASS} value={category} onChange={(event) => setCategory(event.target.value)}>
              {/* One the person wrote before, not among Money's, stays choosable as written. */}
              {[...offered, ...(offered.includes(category) ? [] : [category])].map((value) => (
                <option key={value} value={value}>
                  {categoryName(value, t)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Field label={t("sheet.date")} className="items-stretch">
            {({ id }) => (
              <Input
                id={id}
                type="date"
                value={day}
                max={latest}
                className="num"
                aria-invalid={problem === "sheet.needDate" || problem === "sheet.dayTooLate" || undefined}
                onChange={(event) => setDay(event.target.value)}
              />
            )}
          </Field>
          <Field label={t("sheet.note")} className="items-stretch">
            {({ id }) => (
              <Input id={id} value={note} maxLength={500} placeholder={t("sheet.notePlaceholder")} onChange={(event) => setNote(event.target.value)} />
            )}
          </Field>
        </div>
        {metrics.length > 1 ? (
          <Field label={t("sheet.which")} className="items-stretch">
            {({ id }) => (
              <select
                id={id}
                className={SELECT_CLASS}
                value={metricId ?? ""}
                onChange={(event) => {
                  setMetricId(event.target.value);
                  const last = lastCategory(event.target.value);
                  if (last !== null) setCategory(last);
                }}
              >
                {metrics.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {flowName(candidate, t)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ? t(problem) : ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("sheet.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {t("sheet.log")}
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}
