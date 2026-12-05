/**
 * What Today, Trends and a metric's page read, and how a change settles:
 * once it is done, whether the server made it or turned it down, everything
 * read under the space's `numbersKey` is read again, so that what is drawn
 * is what is saved. A change on a metric's page settles Wealth's reads of
 * the space too, since Wealth shows the same Spending, Income and accounts,
 * and a change to rest days settles the person's own numbers, whose streaks
 * skip them.
 */
import type { Metric } from "@hearth/shared";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "../session/api";
import { fetchEntries, fetchMetrics } from "../wealth/api";
import { wealthKey } from "../wealth/queries";
import { fetchDays, fetchRestDays, fetchToday, type DaysAsked } from "./api";

/** Every key of a space's numbers starts with this. */
export const numbersKey = (spaceId: string) => ["numbers", spaceId] as const;

/** Where the person's Today on their day is kept, under their own space's numbers. */
export const todayKey = (ownId: string, day: string) => [...numbersKey(ownId), "today", day] as const;

/** The person's rest days, which are theirs whatever space is read. */
export const restDaysKey = ["rest-days"] as const;

/** A dropped connection is worth two more tries; what the server refused is not. */
function worthRetrying(failures: number, error: unknown): boolean {
  return failures < 2 && error instanceof ApiRequestError && error.code === "network";
}

const RETRY = { retry: worthRetrying, retryDelay: 600 } as const;

/**
 * Today in one answer, for the person's own space, read again when their
 * day changes. The day before's answer is not shown while the new one
 * loads: its values are not the new day's, and what it logs is logged on
 * the day it was read for. Asked with no network too, so that its failure
 * draws Today from what the device kept; not asked at all while `enabled`
 * is false.
 */
export function useTodayNumbers(ownId: string, day: string, enabled = true) {
  return useQuery({
    queryKey: todayKey(ownId, day),
    queryFn: ({ signal }) => fetchToday(signal),
    enabled,
    networkMode: "always",
    ...RETRY,
  });
}

/** A space's metrics the person sees, archived ones too, in their order. */
export function useSpaceMetrics(spaceId: string) {
  return useQuery({
    queryKey: [...numbersKey(spaceId), "metrics"],
    queryFn: ({ signal }) => fetchMetrics(spaceId, signal),
    ...RETRY,
  });
}

const daysKey = (spaceId: string, metricId: string, asked: DaysAsked) => [...numbersKey(spaceId), "days", metricId, asked.from, asked.to, asked.by];

/** A metric's values over the days asked; what was shown stays while another span loads. */
export function useDays(spaceId: string, metricId: string, asked: DaysAsked) {
  return useQuery({
    queryKey: daysKey(spaceId, metricId, asked),
    queryFn: ({ signal }) => fetchDays(spaceId, metricId, asked, signal),
    placeholderData: keepPreviousData,
    ...RETRY,
  });
}

/** The values of several metrics over the same days: Trends' lines. */
export function useDaysOf(spaceId: string, metrics: readonly Metric[], asked: DaysAsked) {
  return useQueries({
    queries: metrics.map((metric) => ({
      queryKey: daysKey(spaceId, metric.id, asked),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchDays(spaceId, metric.id, asked, signal),
      ...RETRY,
    })),
  });
}

/** A metric's entries from and to two days, the newest first; none asked for while not `enabled`. */
export function useMetricEntries(spaceId: string, metricId: string, range: { from: string; to: string }, enabled = true) {
  return useQuery({
    queryKey: [...numbersKey(spaceId), "entries", metricId, range.from, range.to],
    queryFn: ({ signal }) => fetchEntries(spaceId, metricId, range, signal),
    placeholderData: keepPreviousData,
    enabled,
    ...RETRY,
  });
}

/** The person's rest days, the latest first. */
export function useRestDays() {
  return useQuery({ queryKey: restDaysKey, queryFn: ({ signal }) => fetchRestDays(signal), ...RETRY });
}

/** A change to a space's numbers; it counts as finished once they are read again. */
export function useNumbersChange<Input, Result = void>(spaceId: string, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => client.invalidateQueries({ queryKey: numbersKey(spaceId) }),
  });
}

/** A change on a metric's page: the space's numbers and its Wealth are read again. */
export function useMetricChange<Input, Result = void>(spaceId: string, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: numbersKey(spaceId) }), client.invalidateQueries({ queryKey: wealthKey(spaceId) })]),
  });
}

/** A change to the person's rest days: they, and the numbers of their own space, are read again. */
export function useRestDaysChange<Input, Result = void>(ownId: string, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: restDaysKey }), client.invalidateQueries({ queryKey: numbersKey(ownId) })]),
  });
}
