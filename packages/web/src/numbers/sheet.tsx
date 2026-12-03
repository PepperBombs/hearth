/**
 * The sheet a number is logged on (docs/quantified.md, "Logging in
 * seconds"), opened in a dialog by a tap.
 *
 * - Money's form (`MoneySheet`, from step 7): what was spent or earned, in
 *   the person's own currency (or the other, a tap away), with their last
 *   category chosen, on today or any day up to tomorrow, with a note. In
 *   the person's own space, the first log of Spending or Income defines it;
 *   in a group its owners do, and the sheet logs to one the person may.
 * - Every other kind's (`NumberSheet`, from step 9): one number in the
 *   person's own units, holding the last value, selected; "Same as
 *   yesterday (7.5 h)", which logs yesterday's value for today in one tap;
 *   "Yesterday", for a day missed; then "Log". Sleep belongs to the day it
 *   ends, so its today is "Last night" and its yesterday "The night before
 *   last". A mood is five faces, a tap each.
 *
 * `openSheet` opens either from a tap: it draws the sheet at once and
 * focuses its field inside the tap's own handler, the only place iOS raises
 * its keypad from (`inputmode="decimal"`). Each log carries a key made on
 * the device for what it says: sent again, it is the same entry. A log goes
 * through the device's queue (`./queue.ts`): with no answer in a few
 * seconds, the sheet closes and says it is kept on the device, which sends
 * it once it can. A sheet is mounted each time its dialog opens.
 */
import { CURRENCIES, currencyOf, type Currency, type FlowKind, type Metric, type Space } from "@hearth/shared";
import { Angry, Frown, Laugh, Meh, Smile, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { PlainMessageKey, Translate } from "../i18n";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Chip, DialogBody, Field, Input, Segmented, chipClass } from "../ui";
import { createMetric } from "../wealth/api";
import { formatDayOf, parseAmount } from "../wealth/money";
import { KIND_LABELS, categoriesOf, categoryName, flowName, newKey, nextDay } from "../wealth/rules";
import { colorStyle } from "./chart";
import { addDays } from "./days";
import { metricName, shownValues } from "./describe";
import { useLog } from "./log";
import { entryLog, type Logged, type NewLog } from "./queue";
import { formatNumber, parseNumber, rangeOf, shownBound, toStored, typedNumber, unitLabel, type NumberMetric } from "./units";

/**
 * Opens a sheet from a tap: `show` opens its dialog, drawn at once
 * (`flushSync`), and the sheet's field is then focused, what it holds
 * selected, all inside the tap's own handler: iOS raises its keypad for a
 * focus given there and nowhere else. Call it from the tap's handler itself.
 */
export function openSheet(show: () => void): void {
  flushSync(show);
  const open = document.querySelectorAll("dialog[open]");
  focusSheet(open[open.length - 1] ?? null);
}

/** Focuses what a sheet marks to be focused first (`data-sheet-focus`), selecting what a field holds. */
function focusSheet(root: ParentNode | null): void {
  const target = root?.querySelector<HTMLElement>("[data-sheet-focus]");
  if (!target) return;
  if (document.activeElement !== target) target.focus();
  if (target instanceof HTMLInputElement) target.select();
}

const CURRENCY_LABELS: Readonly<Record<Currency, PlainMessageKey>> = {
  USD: "settings.currencyUsd",
  CNY: "settings.currencyCny",
};

/** What a sheet says once a log was kept, or kept on the device to be sent. */
const LOGGED: Readonly<Record<Exclude<Logged["outcome"], "refused">, PlainMessageKey>> = {
  kept: "sheet.logged",
  waiting: "sheet.kept",
  signIn: "sheet.keptSignIn",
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

  const save = useLog(space.id, async (log: Log): Promise<NewLog> => {
    // In the person's own space, the one this sheet defined, or one the page has loaded since: a log sent
    // again after the answer to defining it was lost goes to that one, not to a second. Defining one needs
    // the server: only the log itself waits on the device.
    let id = log.metricId ?? defined.current ?? metrics[0]?.id ?? null;
    if (id === null) {
      id = await createMetric(space.id, { kind });
      defined.current = id;
    }
    const which = JSON.stringify([log.metricId, log.day, log.value, log.currency, log.tag, log.note]);
    const key = keys.current.get(which) ?? newKey();
    keys.current.set(which, key);
    return entryLog(space.id, id, {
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
        onSuccess: (logged) => {
          if (logged.outcome === "refused") return setProblem("sheet.refused");
          onLogged(t(LOGGED[logged.outcome]));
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
              data-sheet-focus=""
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
        <div className="grid grid-cols-2 gap-3">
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

export type { NumberMetric } from "./units";

/** What the dialog a number sheet opens in is called: "Log Sleep" / "记录睡眠". */
export function numberSheetLabel(metric: Pick<Metric, "kind" | "name">, t: Translate): string {
  return t("sheet.logNamed", { name: metricName(metric, t) });
}

export type NumberSheetProps = {
  /** The person's own space, the only one that keeps these kinds. */
  space: Space;
  metric: NumberMetric;
  /** The person's today, the day logged unless they choose yesterday. */
  today: string;
  /**
   * The last value logged, in the stored unit, which the field starts at, selected; null for none. Read as the
   * sheet opens: one the page reads while it is open changes neither the field nor what leaving it as it is logs.
   */
  last: number | null;
  /**
   * Yesterday's value, in the stored unit, offered as "Same as yesterday" for today where one entry may hold it
   * (a day's entries can come to more); null where it should not be.
   */
  yesterday: number | null;
  onClose: () => void;
  /** Says what was logged, for the page's status line. */
  onLogged: (message: string) => void;
};

/** A mood's five faces, 1 to 5. */
const FACES: ReadonlyArray<{ score: number; Face: LucideIcon; name: PlainMessageKey }> = [
  { score: 1, Face: Angry, name: "mood.1" },
  { score: 2, Face: Frown, name: "mood.2" },
  { score: 3, Face: Meh, name: "mood.3" },
  { score: 4, Face: Smile, name: "mood.4" },
  { score: 5, Face: Laugh, name: "mood.5" },
];

/** What a log says, by which its key is kept: the same log sent again is the same entry. */
type NumberLog = { day: string; value: number };

/** Whether one entry of a kind may hold a value, in the stored unit, as the server checks it. */
function holds(range: ReturnType<typeof rangeOf>, value: number): boolean {
  return value >= range.min && value <= range.max && (!range.whole || Number.isInteger(value));
}

/** The sheet of every kind but money's: a number in the person's units, or a mood's faces. */
export function NumberSheet({ space, metric, today, last, yesterday, onClose, onLogged }: NumberSheetProps) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const titleId = useId();
  const dayId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const values = shownValues(metric, user, t, locale);
  const range = rangeOf(metric.kind);
  const mood = metric.kind === "mood";
  const sleep = metric.kind === "sleep";
  // The last value the sheet opened with, and as it is typed in the person's units: left as it is, the field
  // logs that value exactly, never one the page has read since, which the field does not show.
  const [start] = useState(() => ({ value: last, text: last === null || mood ? "" : typedNumber(values.shown(last), values.unit) }));
  const [text, setText] = useState(start.text);
  const [onYesterday, setOnYesterday] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Whether the problem is what was typed, not the connection or the server: only then is the field marked wrong.
  const [invalid, setInvalid] = useState(false);
  const keys = useRef(new Map<string, string>());
  const day = onYesterday ? addDays(today, -1) : today;
  const dayName: PlainMessageKey = sleep ? (onYesterday ? "sheet.nightBefore" : "sheet.lastNight") : onYesterday ? "sheet.yesterday" : "sheet.today";
  const lastFace = mood && start.value !== null ? Math.min(5, Math.max(1, Math.round(start.value))) : null;
  // Offered only where one entry may hold it: the entries of a day can come to more.
  const sameAsYesterday = !mood && !onYesterday && yesterday !== null && holds(range, yesterday) ? yesterday : null;

  // Focused here however it opened. Opened by a tap, this runs inside `openSheet`'s `flushSync` too, whose render
  // flushes its effects as it commits; `openSheet` focuses it again itself, so as not to rest on that.
  useEffect(() => focusSheet(formRef.current), []);

  const save = useLog(space.id, (log: NumberLog): NewLog => {
    const which = JSON.stringify([log.day, log.value]);
    const key = keys.current.get(which) ?? newKey();
    keys.current.set(which, key);
    return entryLog(space.id, metric.id, { key, day: log.day, value: log.value });
  });

  const send = (log: NumberLog) => {
    setProblem(null);
    setInvalid(false);
    save.mutate(log, {
      onSuccess: (logged) => {
        if (logged.outcome === "refused") return setProblem(t("sheet.refused"));
        onLogged(t(LOGGED[logged.outcome]));
        onClose();
      },
      onError: (error) => setProblem(t(failureCode(error) === "network" ? "sheet.failed" : "sheet.refused")),
    });
  };

  const refuse = (message: string) => {
    setProblem(message);
    setInvalid(true);
    fieldRef.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mood || save.isPending) return;
    const typed = text.trim();
    let value = start.value !== null && typed === start.text ? start.value : null;
    if (value === null) {
      const shown = parseNumber(typed, range.min < 0);
      if (shown === null) return refuse(t("sheet.needNumber"));
      value = toStored(shown, values.unit);
    }
    if (range.whole && !Number.isInteger(value)) return refuse(t("sheet.needWhole"));
    if (value < range.min || value > range.max) {
      // Rounded inward, so that each number named is one the sheet takes.
      const min = formatNumber(shownBound(range.min, values.unit, "up"), values.unit, locale);
      const max = formatNumber(shownBound(range.max, values.unit, "down"), values.unit, locale);
      return refuse(t("sheet.outOfRange", { min, max }));
    }
    send({ day, value });
  };

  // Choosing the day gives the focus back to the field, in the tap's handler, so a phone's keypad stays up.
  const chooseDay = () => {
    setOnYesterday((chosen) => !chosen);
    fieldRef.current?.focus();
  };

  return (
    <form ref={formRef} noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col" data-kind={metric.kind}>
      <DialogBody className="min-h-0 overflow-y-auto">
        <div className="flex flex-col">
          <h2 id={titleId} className="text-md font-semibold [overflow-wrap:anywhere]">
            {metricName(metric, t)}
          </h2>
          {/* It describes the field and the faces too: the day chip gives the field the focus, which then says the day. */}
          <p id={dayId} className="flex flex-wrap items-baseline gap-x-2 text-fg-2" data-testid="sheet-day">
            <span>{t(dayName)}</span>{" "}
            <span className="num text-xs text-fg-3">{formatDayOf(day, locale)}</span>
          </p>
        </div>
        {mood ? (
          <div role="group" aria-labelledby={titleId} aria-describedby={dayId} className="grid grid-cols-5 gap-1.5">
            {FACES.map(({ score, Face, name }) => (
              <button
                key={score}
                type="button"
                data-score={score}
                data-sheet-focus={lastFace === score ? "" : undefined}
                disabled={save.isPending}
                onClick={() => send({ day, value: score })}
                className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-ctl border border-line bg-surface px-1 py-2 text-xs text-fg-2 hover:bg-surface-2 disabled:opacity-55"
              >
                <Face size={26} strokeWidth={1.75} aria-hidden="true" style={colorStyle(metric.color)} />
                <span className="[overflow-wrap:anywhere]">{t(name)}</span>
              </button>
            ))}
          </div>
        ) : (
          <Field label={unitLabel(values.unit, metric, t)} className="items-stretch">
            {({ id }) => (
              <Input
                id={id}
                ref={fieldRef}
                data-sheet-focus=""
                value={text}
                inputMode="decimal"
                enterKeyHint="done"
                autoComplete="off"
                className="num text-lg"
                aria-describedby={dayId}
                aria-invalid={invalid || undefined}
                onChange={(event) => setText(event.target.value)}
              />
            )}
          </Field>
        )}
        {/* Tall: on a phone each is a 44px touch target, as the buttons are, since a tap on "Same as yesterday" logs at once. */}
        <div className="flex flex-wrap gap-2">
          {sameAsYesterday !== null ? (
            <button type="button" className={chipClass(undefined, { tall: true })} disabled={save.isPending} onClick={() => send({ day: today, value: sameAsYesterday })}>
              {t("sheet.sameAsYesterday", { value: values.format(values.shown(sameAsYesterday)) })}
            </button>
          ) : null}
          <Chip tall pressed={onYesterday} disabled={save.isPending} onClick={chooseDay}>
            {t(sleep ? "sheet.nightBefore" : "sheet.yesterday")}
          </Chip>
        </div>
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ?? ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("sheet.cancel")}</Button>
          {mood ? null : (
            <Button type="submit" variant="primary" disabled={save.isPending}>
              {t("sheet.log")}
            </Button>
          )}
        </div>
      </DialogBody>
    </form>
  );
}
