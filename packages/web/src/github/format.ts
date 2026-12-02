/**
 * GitHub Trending's times and counts, in the reader's language and on this
 * device's clock, on a 24-hour clock, as the deleted app wrote them: when
 * the lists were fetched, how old a repository is, a count of stars.
 * Plain functions over the time now, which the page reads every 15 seconds
 * (`useNow`).
 */
import type { GithubRun, Locale } from "@hearth/shared";
import { useEffect, useState } from "react";
import type { Translate } from "../i18n";

const TAG: Readonly<Record<Locale, string>> = { en: "en-US", zh: "zh-CN" };
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** A count in full: "12,345". */
export const formatWhole = (value: number, locale: Locale) => new Intl.NumberFormat(TAG[locale]).format(value);

/** A count in few characters: "12.3K", "1.2万". */
export const formatCompact = (value: number, locale: Locale) =>
  new Intl.NumberFormat(TAG[locale], { notation: "compact", maximumFractionDigits: 1 }).format(value);

/** A moment and its date: "Nov 10, 2026, 08:05", "2026年11月10日 08:05". */
export const formatDateAndTime = (ms: number, locale: Locale) =>
  new Intl.DateTimeFormat(TAG[locale], { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }).format(new Date(ms));

/** A moment as a time of day, "14:05", or with its date when it is not today's. */
export function formatMoment(ms: number, now: number, locale: Locale): string {
  const sameDay = new Date(ms).toDateString() === new Date(now).toDateString();
  return sameDay
    ? new Intl.DateTimeFormat(TAG[locale], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms))
    : formatDateAndTime(ms, locale);
}

/**
 * When the lists shown were fetched: "Updated just now" under a minute (a
 * time a little ahead of this device's clock included), "Updated 12 min
 * ago" under 90 minutes, then "Updated at 13:05".
 */
export function updatedText(t: Translate, at: string, now: number, locale: Locale): string {
  const ms = Date.parse(at);
  const minutes = Math.floor((now - ms) / MINUTE_MS);
  if (minutes < 1) return t("github.updatedNow");
  if (minutes < 90) return t("github.updatedMinutes", { minutes });
  return t("github.updatedAt", { time: formatMoment(ms, now, locale) });
}

/** How old a repository is: "5 h old" under 48 hours, then "3 d old"; never less than an hour. */
export function ageText(t: Translate, createdAt: string, now: number): string {
  const hours = Math.max(1, Math.floor((now - Date.parse(createdAt)) / HOUR_MS));
  return hours < 48 ? t("github.ageHours", { count: hours }) : t("github.ageDays", { count: Math.floor(hours / 24) });
}

/** What to say when the last run failed, or null: when, and from when the lists shown are. */
export function failureText(t: Translate, run: GithubRun, now: number, locale: Locale): string | null {
  if (run.running || run.failedAt === null) return null;
  const time = formatMoment(Date.parse(run.failedAt), now, locale);
  return run.updatedAt === null ? t("github.failed", { time }) : t("github.failedShowing", { time, previous: formatMoment(Date.parse(run.updatedAt), now, locale) });
}

/** The time now, read again every `everyMs`: the minutes and ages move on by themselves. */
export function useNow(everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
