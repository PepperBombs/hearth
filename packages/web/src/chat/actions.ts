/**
 * What the model did with numbers, as its conversation says it
 * (docs/quantified.md, "Chat tools"): each action's sentence in the
 * reader's language, with its values in the person's own units and its
 * days as Hearth writes them, and what "Undo" does with an entry the model
 * logged or changed. Plain functions, for the card (`action-card.tsx`).
 */
import { KINDS, type ChatAction, type Entry, type EntryPatch, type Locale, type MetricKind, type User } from "@hearth/shared";
import { joinNames, type Translate } from "../i18n";
import { metricName } from "../numbers/describe";
import { formatNumber, formatShown, isNumberKind, shownUnitOf, toShown } from "../numbers/units";
import { formatMoney } from "../wealth/money";

export type LoggedAction = Extract<ChatAction, { action: "number_logged" }>;
export type ChangedAction = Extract<ChatAction, { action: "number_changed" }>;
/** What the model did with one entry: what "Undo" may take back. */
export type EntryAction = LoggedAction | ChangedAction;

/** How long "Undo" stays beside an entry the model logged or changed, from when it did. */
export const UNDO_MS = 24 * 60 * 60_000;

const LANGUAGE: Readonly<Record<Locale, string>> = { en: "en-US", zh: "zh-Hans-CN" };

/** A value with its unit, or a day with its weekday, kept on one line of a sentence that wraps. */
const whole = (text: string) => text.replaceAll(" ", "\u00a0");

/** A day ("2026-12-01") as a date, or null for a text that is none: such a day is shown as it is. */
function dateOf(day: string): Date | null {
  const date = new Date(`${day}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(date.getTime()) ? date : null;
}

/** The year to write a day with: none while it is in the person's own year. */
const yearOf = (day: string, today: string) => (day.slice(0, 4) === today.slice(0, 4) ? {} : ({ year: "numeric" } as const));

/**
 * A day with its weekday, as a card names the day of an entry: "Tue, Dec 1"
 * and "12月1日 周二", with its year when that is not the year of the
 * person's today ("Tue, Dec 30, 2025").
 */
export function formatActionDay(day: string, today: string, locale: Locale): string {
  const date = dateOf(day);
  if (!date) return day;
  const year = yearOf(day, today);
  if (locale === "zh") {
    // Chinese writes the weekday after the date, with a space that `Intl` leaves out.
    const written = new Intl.DateTimeFormat(LANGUAGE.zh, { ...year, month: "short", day: "numeric", timeZone: "UTC" }).format(date);
    const weekday = new Intl.DateTimeFormat(LANGUAGE.zh, { weekday: "short", timeZone: "UTC" }).format(date);
    return whole(`${written} ${weekday}`);
  }
  return whole(new Intl.DateTimeFormat(LANGUAGE.en, { weekday: "short", ...year, month: "short", day: "numeric", timeZone: "UTC" }).format(date));
}

/**
 * The days a reading covered, as its card names them: "Nov 23" to "29"
 * within one month ("11月23日" to "29日"), "Sep 28" to "Nov 29" across
 * two, and both with their years ("Dec 29, 2025" to "Jan 4, 2026") when
 * either is outside the year of the person's today.
 */
export function formatReadDays(from: string, to: string, today: string, locale: Locale): { from: string; to: string } {
  const first = dateOf(from);
  const last = dateOf(to);
  if (!first || !last) return { from, to };
  const thisYear = from.slice(0, 4) === today.slice(0, 4) && to.slice(0, 4) === today.slice(0, 4);
  const full = { ...(thisYear ? {} : ({ year: "numeric" } as const)), month: "short", day: "numeric", timeZone: "UTC" } as const;
  const sameMonth = thisYear && from.slice(0, 7) === to.slice(0, 7);
  return {
    from: whole(new Intl.DateTimeFormat(LANGUAGE[locale], full).format(first)),
    to: whole(new Intl.DateTimeFormat(LANGUAGE[locale], sameMonth ? { day: "numeric", timeZone: "UTC" } : full).format(last)),
  };
}

type Named = { metricName: string | null; metricKind: MetricKind };

/** A metric as an action names it: its person's own words, or its kind's name in the reader's language. */
const nameOf = (metric: Named, t: Translate) => metricName({ kind: metric.metricKind, name: metric.metricName }, t);

/** Names as a sentence lists them: "Sleep", "Sleep and Steps", "Sleep, Steps and Weight"; "睡眠、步数和体重". */
function listed(names: readonly string[], t: Translate, locale: Locale): string {
  const last = names[names.length - 1];
  if (last === undefined || names.length === 1) return last ?? "";
  return t("chat.namesAnd", { names: joinNames(names.slice(0, -1), locale), last });
}

/**
 * A value of an action as its person reads it. Actions keep values in their
 * kind's stored unit, as entries do: 450 minutes of sleep are "7.5 h", 70.2
 * kg "154.8 lb" or "140.4 jin" to whoever chose so, cents or fen money of
 * the entry's own currency, and a value of a metric of one's own comes with
 * that metric's label.
 */
export function actionValue(
  of: Pick<LoggedAction, "metricKind" | "unit" | "currency">,
  stored: number,
  user: Pick<User, "units" | "jin">,
  t: Translate,
  locale: Locale,
): string {
  if (!isNumberKind(of.metricKind)) {
    return whole(of.currency === null ? formatNumber(stored / 100, "own", locale) : formatMoney(stored, of.currency, locale));
  }
  const unit = shownUnitOf(of.metricKind, user);
  return whole(formatShown(toShown(stored, unit), unit, t, locale, of.unit));
}

/**
 * Whether an entry of a kind is a reading, not an amount: a day of it is its
 * last entry or their mean (a weight, a mood, a heart rate, a balance),
 * where a day of the others adds its entries up. "Logged 7.5 h of Sleep"
 * reads wrongly for one: "$1,200.00 of Savings" is no deposit, so a reading
 * is logged "as" its value. A metric of one's own is taken for an amount,
 * as it is unless its person says otherwise.
 */
const isReading = (kind: MetricKind) => KINDS[kind].daily === "last" || KINDS[kind].daily === "mean";

/**
 * A value that words follow at once in its sentence, as "改为" does in "从
 * 7.5 小时改为 6.5 小时". A value that ends in Chinese, or in a full-width
 * bracket, stands against them; one that ends in a digit or a letter
 * ("¥40.00", "20", "20 cups") keeps the space that Hearth writes between
 * those and Chinese, as it has one before it. English has its spaces in the
 * sentence itself.
 */
function beforeWords(value: string, locale: Locale): string {
  return locale === "zh" && !/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]$/u.test(value) ? `${value} ` : value;
}

/** Whose units and whose today a card is written for. */
export type Reader = { user: Pick<User, "units" | "jin">; today: string };

/**
 * The sentence of an action: "Logged 7.5 h of Sleep for Tue, Dec 1",
 * "Changed Sleep from 7.5 h to 6.5 h", "Added the metric Water", "Read
 * Sleep and Steps, Nov 23 to Nov 29". A change says what it changed: the
 * value, the day (an entry moved), both, or the note alone.
 */
export function actionText(action: ChatAction, reader: Reader, t: Translate, locale: Locale): string {
  switch (action.action) {
    case "metric_added":
      return t("chat.actionAdded", { metric: nameOf(action, t) });
    case "number_logged": {
      const said = { metric: nameOf(action, t), value: actionValue(action, action.value, reader.user, t, locale), day: formatActionDay(action.day, reader.today, locale) };
      return t(isReading(action.metricKind) ? "chat.actionLoggedAs" : "chat.actionLogged", said);
    }
    case "number_changed": {
      const metric = nameOf(action, t);
      const value = actionValue(action, action.value, reader.user, t, locale);
      const previous = beforeWords(actionValue(action, action.previous, reader.user, t, locale), locale);
      const day = formatActionDay(action.day, reader.today, locale);
      const previousDay = formatActionDay(action.previousDay, reader.today, locale);
      const moved = action.day !== action.previousDay;
      if (action.value !== action.previous) {
        return moved ? t("chat.actionChangedMoved", { metric, previous, previousDay, value, day }) : t("chat.actionChanged", { metric, previous, value });
      }
      if (moved) return t("chat.actionMoved", { metric, value, previousDay, day });
      if (action.note !== action.previousNote) return t("chat.actionNoted", { metric, value, day });
      // A change that left everything as it was: said as the model made it.
      return t("chat.actionChanged", { metric, previous, value });
    }
    case "numbers_read": {
      // A metric the model named twice is read once.
      const names = [...new Map(action.metrics.map((metric) => [metric.metricId, nameOf(metric, t)])).values()];
      const metrics = listed(names, t, locale);
      const days = formatReadDays(action.from, action.to, reader.today, locale);
      return action.from === action.to ? t("chat.actionReadDay", { metrics, day: days.from }) : t("chat.actionRead", { metrics, ...days });
    }
  }
}

/** What "Undo" of a change sends: the value, the day and the note it changed, each as it was before. */
export function undoPatch(action: ChangedAction): EntryPatch {
  return {
    ...(action.previous === action.value ? {} : { value: action.previous }),
    ...(action.previousDay === action.day ? {} : { day: action.previousDay }),
    ...(action.previousNote === action.note ? {} : { note: action.previousNote }),
  };
}

/** Whether "Undo" would do anything: a change that left the entry as it was has nothing to put back. */
export function undoes(action: EntryAction): boolean {
  return action.action === "number_logged" || Object.keys(undoPatch(action)).length > 0;
}

/**
 * Whether an entry still is as an action left it, among its metric's entries
 * of the action's day: there, with the value the model logged, or with the
 * value and the note the model changed it to. Only then does "Undo" take
 * back that action and nothing that came after it. Money's value is its
 * amount in its currency: 35 dollars are not the 35 yuan the model logged,
 * and putting an earlier amount back would leave it in the new currency.
 * What an action does not hold is not compared: a note or a category its
 * person gave a number the model logged goes with that number.
 */
export function asLeft(action: EntryAction, entries: readonly Entry[]): boolean {
  const entry = entries.find((candidate) => candidate.id === action.entryId);
  if (!entry || entry.day !== action.day || entry.value !== action.value || entry.currency !== action.currency) return false;
  return action.action === "number_logged" || entry.note === action.note;
}
