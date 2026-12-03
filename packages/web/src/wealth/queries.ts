/**
 * What Wealth reads and how it changes things. A space's Wealth is one
 * query per period of its line; the balances of a day, an account's
 * balances, a month's entries of Spending and Income, and the space's
 * metrics (the closed Spending and Income among them) are read for their
 * dialogs and lists. After every change, whether the
 * server made it or turned it down, all of the space's are loaded again, so
 * that the page shows what is saved.
 */
import { WEALTH_KINDS, type Space, type WealthRange } from "@hearth/shared";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "../session/api";
import { fetchBalancesOn, fetchEntries, fetchMetrics, fetchWealth } from "./api";

/** Every key of a space's Wealth starts with this. */
export const wealthKey = (spaceId: string) => ["wealth", spaceId] as const;

/** A dropped connection is worth two more tries; what the server refused is not. */
function worthRetrying(failures: number, error: unknown): boolean {
  return failures < 2 && error instanceof ApiRequestError && error.code === "network";
}

/** A space's Wealth with its line over `range`; the line shown stays while another period loads. */
export function useWealth(spaceId: string, range: WealthRange) {
  return useQuery({
    queryKey: [...wealthKey(spaceId), "page", range],
    queryFn: ({ signal }) => fetchWealth(spaceId, range, signal),
    placeholderData: keepPreviousData,
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/**
 * A space's Spending and Income over a month ("2026-11"), the person's own when null: a Spending's or an
 * Income's page reads earlier months by category. The line it comes with is the shortest; what was shown stays
 * while another month loads.
 */
export function useWealthMonth(spaceId: string, month: string | null) {
  return useQuery({
    queryKey: [...wealthKey(spaceId), "month", month],
    queryFn: ({ signal }) => fetchWealth(spaceId, "3m", signal, month),
    placeholderData: keepPreviousData,
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/** What each account held at the end of `day`, for "Update balances". */
export function useBalancesOn(spaceId: string, day: string | null) {
  return useQuery({
    queryKey: [...wealthKey(spaceId), "balances", day],
    queryFn: ({ signal }) => fetchBalancesOn(spaceId, day ?? "", signal),
    enabled: day !== null,
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/** A metric's entries, the newest first: all of them, or those from and to two days (a month's); none asked for while not `enabled`. */
export function useEntries(spaceId: string, metricId: string, range: { from: string; to: string } | null = null, enabled = true) {
  return useQuery({
    queryKey: [...wealthKey(spaceId), "entries", metricId, range?.from ?? null, range?.to ?? null],
    queryFn: ({ signal }) => fetchEntries(spaceId, metricId, range, signal),
    enabled,
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/** A space's metrics the person sees, closed ones too; none asked for while not `enabled`. */
export function useMetrics(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...wealthKey(spaceId), "metrics"],
    queryFn: ({ signal }) => fetchMetrics(spaceId, signal),
    enabled,
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/**
 * The groups whose Wealth the person may open: each group they own, and
 * each other group with an account, Spending or Income they see. Answers
 * the groups, in the session's order, as each becomes known.
 */
export function useWealthGroups(spaces: readonly Space[]): Space[] {
  const groups = spaces.filter((space) => space.kind === "group");
  const asked = groups.filter((space) => space.role !== "owner");
  const answers = useQueries({
    queries: asked.map((space) => ({
      queryKey: [...wealthKey(space.id), "metrics"],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchMetrics(space.id, signal),
      retry: worthRetrying,
      retryDelay: 600,
    })),
  });
  const seen = new Set(
    asked
      .filter((_space, index) => answers[index]?.data?.some((metric) => (WEALTH_KINDS as readonly string[]).includes(metric.kind)))
      .map((space) => space.id),
  );
  return groups.filter((space) => space.role === "owner" || seen.has(space.id));
}

/** A change to a space's Wealth; it counts as finished once the space's Wealth is loaded again. */
export function useWealthChange<Input, Result = void>(spaceId: string, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => client.invalidateQueries({ queryKey: wealthKey(spaceId) }),
  });
}
