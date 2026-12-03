/**
 * "Change" on a metric's entries (docs/quantified.md, "Pages", step 10):
 * an entry's day, its value in the person's own units and its note; for
 * Spending and Income, its amount and the currency it was in, together, its
 * category, its day and its note (`PATCH /api/spaces/:spaceId/entries/
 * :entryId`). Only what changed is sent: a value whose text is as it was
 * keeps the stored value exactly, unrounded. A day is checked as a log's
 * is, up to tomorrow. Mounted each time its dialog opens.
 */
import { CURRENCIES, type Currency, type Entry, type EntryPatch, type FlowKind, type Metric, type Space } from "@hearth/shared";
import { useId, useState, type FormEvent } from "react";
import type { PlainMessageKey } from "../i18n";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, DialogBody, Field, Input, Segmented } from "../ui";
import { parseAmount, typedAmount } from "../wealth/money";
import { categoriesOf, categoryName, flowName, nextDay } from "../wealth/rules";
import { patchEntry } from "./api";
import { metricName, shownValues } from "./describe";
import { useMetricChange } from "./queries";
import { formatNumber, parseNumber, rangeOf, shownBound, toStored, typedNumber, unitLabel, type NumberMetric } from "./units";

/** The look of a native drop-down beside the kit's `Input`. */
const SELECT_CLASS = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";

const CURRENCY_LABELS: Readonly<Record<Currency, PlainMessageKey>> = {
  USD: "settings.currencyUsd",
  CNY: "settings.currencyCny",
};

/** A day as the date field gives it, no later than `latest`; the words of what is wrong with it otherwise. */
function dayProblem(day: string, latest: string): PlainMessageKey | null {
  if (day === "") return "sheet.needDate";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > latest) return "sheet.dayTooLate";
  return null;
}

/** A note as it is sent when changed: trimmed, and null for none. */
function notePatch(typed: string, entry: Entry): Pick<EntryPatch, "note"> {
  const trimmed = typed.trim();
  if (trimmed === (entry.note ?? "")) return {};
  return { note: trimmed === "" ? null : trimmed };
}

export type EntryDialogProps = {
  space: Space;
  entry: Entry;
  /** The person's today, for the latest day an entry may move to. */
  today: string;
  onClose: () => void;
  /** Says what was saved, for the page's status line. */
  onSaved: (message: string) => void;
};

/** Saves a patch of an entry, and says what came of it. */
function useEntryChange(space: Space, entry: Entry, onSaved: (message: string) => void, onClose: () => void) {
  const { t } = usePreferences();
  const [problem, setProblem] = useState<string | null>(null);
  const change = useMetricChange(space.id, (patch: EntryPatch) => patchEntry(space.id, entry.id, patch));
  const send = (patch: EntryPatch) => {
    if (Object.keys(patch).length === 0) return onClose();
    setProblem(null);
    change.mutate(patch, {
      onSuccess: () => {
        onSaved(t("metric.saved"));
        onClose();
      },
      onError: (error) => setProblem(t(failureCode(error) === "network" ? "metric.changeFailed" : "metric.changeRefused")),
    });
  };
  return { problem, setProblem, send, pending: change.isPending };
}

/** Changing one entry of a metric of any kind but Wealth's. */
export function NumberEntryDialog({ space, metric, entry, today, onClose, onSaved }: EntryDialogProps & { metric: NumberMetric }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const titleId = useId();
  const values = shownValues(metric, user, t, locale);
  const range = rangeOf(metric.kind);
  const typed = typedNumber(values.shown(entry.value), values.unit);
  const [text, setText] = useState(typed);
  const [day, setDay] = useState(entry.day);
  const [note, setNote] = useState(entry.note ?? "");
  const [invalid, setInvalid] = useState<"value" | "day" | null>(null);
  const { problem, setProblem, send, pending } = useEntryChange(space, entry, onSaved, onClose);

  const refuse = (place: "value" | "day", message: string) => {
    setInvalid(place);
    setProblem(message);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const patch: EntryPatch = {};
    if (text.trim() !== typed) {
      const shown = parseNumber(text, range.min < 0);
      if (shown === null) return refuse("value", t("sheet.needNumber"));
      const value = toStored(shown, values.unit);
      if (range.whole && !Number.isInteger(value)) return refuse("value", t("sheet.needWhole"));
      if (value < range.min || value > range.max) {
        // Rounded inward, as the sheet names them, so that each number named is one taken.
        const min = formatNumber(shownBound(range.min, values.unit, "up"), values.unit, locale);
        const max = formatNumber(shownBound(range.max, values.unit, "down"), values.unit, locale);
        return refuse("value", t("sheet.outOfRange", { min, max }));
      }
      patch.value = value;
    }
    if (day !== entry.day) {
      const wrong = dayProblem(day, nextDay(today));
      if (wrong) return refuse("day", t(wrong));
      patch.day = day;
    }
    setInvalid(null);
    send({ ...patch, ...notePatch(note, entry) });
  };

  return (
    <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <div className="flex flex-col">
          <h2 id={titleId} className="text-md font-semibold">
            {t("metric.changeEntryTitle")}
          </h2>
          <p className="text-xs text-fg-3 [overflow-wrap:anywhere]">{metricName(metric, t)}</p>
        </div>
        <Field label={unitLabel(values.unit, metric, t)} className="items-stretch">
          {({ id }) => (
            <Input
              id={id}
              value={text}
              inputMode="decimal"
              autoComplete="off"
              className="num text-lg"
              aria-invalid={invalid === "value" || undefined}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("sheet.date")} className="items-stretch">
            {({ id }) => (
              <Input
                id={id}
                type="date"
                value={day}
                max={nextDay(today)}
                className="num"
                aria-invalid={invalid === "day" || undefined}
                onChange={(event) => setDay(event.target.value)}
              />
            )}
          </Field>
          <Field label={t("sheet.note")} className="items-stretch">
            {({ id }) => <Input id={id} value={note} maxLength={500} placeholder={t("sheet.notePlaceholder")} onChange={(event) => setNote(event.target.value)} />}
          </Field>
        </div>
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ?? ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("metric.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {t("metric.save")}
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}

/** A Spending or an Income. */
export type FlowMetric = Metric & { kind: FlowKind };

/** Changing one entry of a Spending or an Income: the amount and its currency go together. */
export function MoneyEntryDialog({ space, metric, entry, today, onClose, onSaved }: EntryDialogProps & { metric: FlowMetric }) {
  const { t } = usePreferences();
  const titleId = useId();
  const typed = typedAmount(entry.value);
  const kept: Currency = entry.currency ?? "USD";
  const [amount, setAmount] = useState(typed);
  const [currency, setCurrency] = useState<Currency>(kept);
  const [category, setCategory] = useState(entry.tag ?? "");
  const [day, setDay] = useState(entry.day);
  const [note, setNote] = useState(entry.note ?? "");
  const [invalid, setInvalid] = useState<"amount" | "day" | null>(null);
  const { problem, setProblem, send, pending } = useEntryChange(space, entry, onSaved, onClose);
  const offered = categoriesOf(metric.kind);
  // One the person wrote before, not among Money's, stays choosable as written; an entry with none keeps none.
  const choices = [...offered, ...(category === "" || offered.includes(category) ? [] : [category])];

  const refuse = (place: "amount" | "day", message: PlainMessageKey) => {
    setInvalid(place);
    setProblem(t(message));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const patch: EntryPatch = {};
    if (amount.trim() !== typed || currency !== kept) {
      const value = amount.trim() === typed ? entry.value : parseAmount(amount, false);
      if (value === null || value === 0) return refuse("amount", "sheet.needAmount");
      patch.value = value;
      patch.currency = currency;
    }
    if (category !== (entry.tag ?? "")) patch.tag = category === "" ? null : category;
    if (day !== entry.day) {
      const wrong = dayProblem(day, nextDay(today));
      if (wrong) return refuse("day", wrong);
      patch.day = day;
    }
    setInvalid(null);
    send({ ...patch, ...notePatch(note, entry) });
  };

  return (
    <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <div className="flex flex-col">
          <h2 id={titleId} className="text-md font-semibold">
            {t("metric.changeEntryTitle")}
          </h2>
          <p className="text-xs text-fg-3 [overflow-wrap:anywhere]">{flowName(metric, t)}</p>
        </div>
        <Field label={t("sheet.amount")} className="items-stretch">
          {({ id }) => (
            <Input
              id={id}
              value={amount}
              inputMode="decimal"
              autoComplete="off"
              className="num text-lg"
              aria-invalid={invalid === "amount" || undefined}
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
              {category === "" ? <option value="">{categoryName(null, t)}</option> : null}
              {choices.map((value) => (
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
                max={nextDay(today)}
                className="num"
                aria-invalid={invalid === "day" || undefined}
                onChange={(event) => setDay(event.target.value)}
              />
            )}
          </Field>
          <Field label={t("sheet.note")} className="items-stretch">
            {({ id }) => <Input id={id} value={note} maxLength={500} placeholder={t("sheet.notePlaceholder")} onChange={(event) => setNote(event.target.value)} />}
          </Field>
        </div>
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ?? ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("metric.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {t("metric.save")}
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}
