/**
 * Interface strings in English and Simplified Chinese.
 *
 * - `en.ts` defines the keys. `zh.ts` is typed as the same set, so a missing
 *   or misspelt key is a TypeScript error.
 * - `translate(locale, key, values)` looks a string up and fills its
 *   {placeholders}. The placeholders a key needs are part of its type.
 * - Content typed by people is never passed through here.
 */
import type { Locale } from "@hearth/shared";
import { en } from "./en";
import { zh } from "./zh";

export type MessageKey = keyof typeof en;
export type Dictionary = Readonly<Record<MessageKey, string>>;

export const dictionaries: Readonly<Record<Locale, Dictionary>> = { en, zh };

/** The names of the {placeholders} in a string, as a union. */
type PlaceholderNames<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PlaceholderNames<Rest>
  : never;

/** Keys whose text has no placeholders. Use this type when the key is chosen at run time. */
export type PlainMessageKey = {
  [K in MessageKey]: [PlaceholderNames<(typeof en)[K]>] extends [never] ? K : never;
}[MessageKey];

export type MessageValues<K extends MessageKey> = Record<PlaceholderNames<(typeof en)[K]>, string | number>;

/** Keys with placeholders require a values object; keys without must not get one. */
export type TranslateArgs<K extends MessageKey> = [PlaceholderNames<(typeof en)[K]>] extends [never]
  ? []
  : [values: MessageValues<K>];

export type Translate = <K extends MessageKey>(key: K, ...args: TranslateArgs<K>) => string;

const PLACEHOLDER = /\{(\w+)\}/g;

/** The placeholder names used in a string, in order of appearance. */
export function placeholdersOf(text: string): string[] {
  return Array.from(text.matchAll(PLACEHOLDER), (match) => match[1] ?? "");
}

export function translate<K extends MessageKey>(locale: Locale, key: K, ...args: TranslateArgs<K>): string {
  const text = dictionaries[locale][key];
  const values = args[0] as Record<string, string | number> | undefined;
  if (!values) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

/** A `t` function bound to one language. */
export function createTranslator(locale: Locale): Translate {
  return (key, ...args) => translate(locale, key, ...args);
}

/**
 * What separates the names in a list, as each language writes it. Kept
 * here rather than in the dictionaries: Chinese writes it as a punctuation
 * mark alone, and every string there holds Chinese text.
 */
const LIST_SEPARATOR: Readonly<Record<Locale, string>> = { en: ", ", zh: "、" };

/** Names that are the same in every language, such as host names, joined into one text: "a, b" and "a、b". */
export function joinNames(names: readonly string[], locale: Locale): string {
  return names.join(LIST_SEPARATOR[locale]);
}

/** What separates two sentences: a space in English, nothing after Chinese's own full stop. */
const SENTENCE_SEPARATOR: Readonly<Record<Locale, string>> = { en: " ", zh: "" };

/** Whole sentences, each from the dictionaries, as one text: "Lowest 6 h. Target: 7 h or more." and "最低 6 小时。目标：不少于 7 小时。". */
export function joinSentences(sentences: readonly string[], locale: Locale): string {
  return sentences.join(SENTENCE_SEPARATOR[locale]);
}

/** What separates two clauses of one sentence: a comma and a space in English, a full-width comma in Chinese. */
const CLAUSE_SEPARATOR: Readonly<Record<Locale, string>> = { en: ", ", zh: "，" };

/** Clauses of one sentence, each from the dictionaries, as one text: "Sleep: 6.9 h a night, 0.4 h less than last week" and "睡眠：每晚 6.9 小时，比上周少 0.4 小时". */
export function joinClauses(clauses: readonly string[], locale: Locale): string {
  return clauses.join(CLAUSE_SEPARATOR[locale]);
}

/** What follows a label before what it labels: a colon and a space in English, a full-width colon in Chinese. */
const LABEL_SEPARATOR: Readonly<Record<Locale, string>> = { en: ": ", zh: "：" };

/**
 * What goes between a label drawn apart from its text, such as in bold, and
 * that text: "Waiting to send: 2 entries are kept on this device." and
 * "等待发送：有 2 条记录保存在这台设备上。".
 */
export function labelSeparator(locale: Locale): string {
  return LABEL_SEPARATOR[locale];
}
