/**
 * A metric's values as a person reads and types them (docs/quantified.md,
 * "Days, weeks and units"). Values travel in their kind's stored unit
 * (`KINDS[kind].stored`) and are shown in the person's own: sleep in hours,
 * the other minutes as minutes; body weight in kilograms, pounds (`units`
 * "us") or jin (`jin`); distance in kilometres or miles. Conversions are
 * exact: a pound is 0.45359237 kg, a jin 0.5 kg, a mile 1.609344 km. A unit
 * of one's own is a label that nothing converts. Money is Wealth's
 * (`wealth/money.ts`). Plain functions, for the sheet and the charts.
 */
import { KINDS, WEALTH_KINDS, type Locale, type Metric, type MetricKind, type User } from "@hearth/shared";
import type { PlainMessageKey, Translate } from "../i18n";

/** Every kind but Wealth's, whose values are money. */
export type NumberKind = Exclude<MetricKind, (typeof WEALTH_KINDS)[number]>;

export function isNumberKind(kind: MetricKind): kind is NumberKind {
  return !(WEALTH_KINDS as readonly MetricKind[]).includes(kind);
}

/** A metric whose values are numbers, not money: every kind but Wealth's. */
export type NumberMetric = Metric & { kind: NumberKind };

export function isNumberMetric(metric: Metric): metric is NumberMetric {
  return isNumberKind(metric.kind);
}

/** The units values are shown and typed in. "score" is a mood's 1 to 5; "own" a metric of one's own, as typed. */
export type ShownUnit = "h" | "min" | "steps" | "kg" | "lb" | "jin" | "score" | "kcal" | "km" | "mi" | "bpm" | "ms" | "own";

export const KG_PER_POUND = 0.45359237;
export const KG_PER_JIN = 0.5;
export const KM_PER_MILE = 1.609344;

/** How many of the stored unit one shown unit is. */
const STORED_PER: Readonly<Record<ShownUnit, number>> = {
  h: 60,
  min: 1,
  steps: 1,
  kg: 1,
  lb: KG_PER_POUND,
  jin: KG_PER_JIN,
  score: 1,
  kcal: 1,
  km: 1,
  mi: KM_PER_MILE,
  bpm: 1,
  ms: 1,
  own: 1,
};

/** The most decimals a value is shown with: "7.33 h", "154.8 lb", "12,345 steps". */
const DECIMALS: Readonly<Record<ShownUnit, number>> = {
  h: 2,
  min: 1,
  steps: 0,
  kg: 2,
  lb: 1,
  jin: 1,
  score: 1,
  kcal: 0,
  km: 2,
  mi: 2,
  bpm: 1,
  ms: 0,
  own: 2,
};

/** A value with its unit: "7.5 h" / "7.5 小时". */
const WITH_UNIT: { readonly [U in Exclude<ShownUnit, "own">]: `unit.${U}` } = {
  h: "unit.h",
  min: "unit.min",
  steps: "unit.steps",
  kg: "unit.kg",
  lb: "unit.lb",
  jin: "unit.jin",
  score: "unit.score",
  kcal: "unit.kcal",
  km: "unit.km",
  mi: "unit.mi",
  bpm: "unit.bpm",
  ms: "unit.ms",
};

/** The unit's name, a number field's label: "Hours" / "小时". A mood has its faces and no field. */
const UNIT_NAMES: Readonly<Record<Exclude<ShownUnit, "own" | "score">, PlainMessageKey>> = {
  h: "unitName.h",
  min: "unitName.min",
  steps: "unitName.steps",
  kg: "unitName.kg",
  lb: "unitName.lb",
  jin: "unitName.jin",
  kcal: "unitName.kcal",
  km: "unitName.km",
  mi: "unitName.mi",
  bpm: "unitName.bpm",
  ms: "unitName.ms",
};

const LANGUAGE: Readonly<Record<Locale, string>> = { en: "en-US", zh: "zh-Hans-CN" };

/** The unit a person reads and types a kind in. */
export function shownUnitOf(kind: NumberKind, user: Pick<User, "units" | "jin">): ShownUnit {
  switch (kind) {
    case "sleep":
      return "h";
    case "workout":
    case "focus":
    case "study":
    case "exercise":
    case "mindful_minutes":
      return "min";
    case "steps":
      return "steps";
    case "weight":
      return user.jin ? "jin" : user.units === "us" ? "lb" : "kg";
    case "mood":
      return "score";
    case "active_energy":
      return "kcal";
    case "distance":
      return user.units === "us" ? "mi" : "km";
    case "resting_heart_rate":
      return "bpm";
    case "heart_rate_variability":
      return "ms";
    case "own":
      return "own";
  }
}

/** A stored value in the shown unit: 450 minutes of sleep is 7.5 hours. */
export function toShown(stored: number, unit: ShownUnit): number {
  return stored / STORED_PER[unit];
}

/**
 * A shown value in the stored unit, to a millionth: 154.8 lb is 70.216099 kg. Rounded as a decimal, so that a
 * value nothing converts keeps every digit however large: 999,999,999,999 of one's own stays that, where
 * multiplying by a million to round gave 999,999,999,999.0001, past the kind's range.
 */
export function toStored(shown: number, unit: ShownUnit): number {
  return Number((shown * STORED_PER[unit]).toFixed(6));
}

const formats = new Map<string, Intl.NumberFormat>();

/** A shown value as a number in the reader's language, with a true minus: "12,345", "7.5", "−3". */
export function formatNumber(value: number, unit: ShownUnit, locale: Locale): string {
  const key = `${unit}:${locale}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LANGUAGE[locale], { maximumFractionDigits: DECIMALS[unit] });
    formats.set(key, format);
  }
  const text = format.format(value);
  return text === "-0" ? "0" : text.replace("-", "−");
}

/** A shown value with its unit: "7.5 h" / "7.5 小时"; one of one's own with its label, as the person wrote it. */
export function formatShown(value: number, unit: ShownUnit, t: Translate, locale: Locale, label: string | null = null): string {
  const number = formatNumber(value, unit, locale);
  if (unit === "own") return label === null || label.trim() === "" ? number : `${number} ${label.trim()}`;
  return t(WITH_UNIT[unit], { value: number });
}

/** A shown value as it is typed again, with no grouping: "7.5", "12345". */
export function typedNumber(value: number, unit: ShownUnit): string {
  const text = String(Number(value.toFixed(DECIMALS[unit])));
  return text === "-0" ? "0" : text;
}

/** What a number field is labelled: the unit's name, a metric of one's own's label, or "Value". */
export function unitLabel(unit: ShownUnit, metric: Pick<Metric, "unit">, t: Translate): string {
  if (unit === "own" || unit === "score") return metric.unit?.trim() || t("unitName.value");
  return t(UNIT_NAMES[unit]);
}

/**
 * A number as typed: "7.5", "7,5" (a decimal comma), "12,345" or "12 345"
 * (grouped), "７.５" in full-width digits, a leading minus where `signed`.
 * Null when it is not one.
 */
export function parseNumber(text: string, signed: boolean): number | null {
  let plain = text.normalize("NFKC").trim().replace(/^[−–]/, "-").replace(/[\s']/g, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(plain)) plain = plain.replace(/,/g, "");
  else if (/^-?\d*,\d+$/.test(plain)) plain = plain.replace(",", ".");
  if (!(signed ? /^-?(\d+(\.\d*)?|\.\d+)$/ : /^(\d+(\.\d*)?|\.\d+)$/).test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

/**
 * A bound of a kind's range as a person reads it, rounded inward to the
 * decimals shown, so that the number named is itself taken: 2 kg is
 * 4.409 lb, named as 4.5 lb at the least, never as 4.4 lb, which is refused;
 * 400 kg, 881.8 lb at the most.
 */
export function shownBound(stored: number, unit: ShownUnit, way: "up" | "down"): number {
  const scale = 10 ** DECIMALS[unit];
  // To a millionth first, so that a bound that is exact (24 hours) is not moved by a binary fraction.
  const scaled = Number((toShown(stored, unit) * scale).toFixed(6));
  return (way === "up" ? Math.ceil(scaled) : Math.floor(scaled)) / scale;
}

/** The lowest and highest one entry of a kind may hold, in the stored unit (`KINDS`). */
export function rangeOf(kind: NumberKind): { min: number; max: number; whole: boolean } {
  const rules = KINDS[kind];
  return { min: rules.min, max: rules.max, whole: rules.whole };
}
