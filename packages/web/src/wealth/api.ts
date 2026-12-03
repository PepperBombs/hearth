/**
 * The calls Wealth makes (docs/quantified.md, "Wealth" and "Routes"): a
 * space's Wealth, the balances of a day, "Update balances", the rate, the
 * move's notice, a metric's own (an account, Spending or Income): defining,
 * changing and deleting it, logging to it, reading its entries and deleting
 * one, and Spending's budgets. Shapes are in @hearth/shared; answers that
 * carry a body are checked against them.
 */
import {
  balancesOnDaySchema,
  balancesResponseSchema,
  createMetricResponseSchema,
  entryListSchema,
  metricListSchema,
  metricSchema,
  myEntriesSchema,
  wealthSchema,
  entrySchema,
  LOGGED_BY_HEADER,
  type BalancesOnDay,
  type BalancesRequest,
  type BudgetRequest,
  type CreateMetricRequest,
  type Entry,
  type Metric,
  type MetricPatch,
  type MyEntries,
  type NewEntryRequest,
  type Wealth,
  type WealthRange,
} from "@hearth/shared";
import type { z } from "zod";
import { ApiRequestError, request } from "../session/api";

const JSON_HEADERS = { "Content-Type": "application/json" };

/** A log's headers, naming the person it was kept for when the device's queue sends it: the server keeps it for them alone. */
const logHeaders = (loggedBy: string | undefined): Record<string, string> =>
  loggedBy === undefined ? JSON_HEADERS : { ...JSON_HEADERS, [LOGGED_BY_HEADER]: loggedBy };

const spaceAddress = (spaceId: string, rest: string) => `/api/spaces/${encodeURIComponent(spaceId)}/${rest}`;

async function parsed<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const result = schema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new ApiRequestError("invalid_response", response.status, `${what} did not match the expected shape.`);
  return result.data;
}

/**
 * GET .../wealth: a space's accounts, net worth and its line over `range`, as the person sees them, with its
 * Spending and Income over the person's month, or over `month` ("2026-11") where one is asked.
 */
export async function fetchWealth(spaceId: string, range: WealthRange, signal?: AbortSignal, month: string | null = null): Promise<Wealth> {
  const query = month === null ? `range=${range}` : `range=${range}&month=${encodeURIComponent(month)}`;
  const response = await request(spaceAddress(spaceId, `wealth?${query}`), { signal });
  return parsed(response, wealthSchema, "Wealth");
}

/** GET .../balances?day=: what each account held at the end of a day. */
export async function fetchBalancesOn(spaceId: string, day: string, signal?: AbortSignal): Promise<BalancesOnDay> {
  const response = await request(spaceAddress(spaceId, `balances?day=${encodeURIComponent(day)}`), { signal });
  return parsed(response, balancesOnDaySchema, "The balances of a day");
}

/**
 * POST .../balances: "Update balances", all of them or none; the same keys again are the same entries. Answers the
 * entries, which say the server took them: an answer of another shape came from something in front of it. Sent by
 * the queue, they carry the person they were logged by (`loggedBy`).
 */
export async function postBalances(spaceId: string, body: BalancesRequest, signal?: AbortSignal, loggedBy?: string): Promise<Entry[]> {
  const response = await request(spaceAddress(spaceId, "balances"), { method: "POST", headers: logHeaders(loggedBy), body: JSON.stringify(body), signal });
  return (await parsed(response, balancesResponseSchema, "The balances")).entries;
}

/** PUT .../rate: yuan to a dollar, or none. Owners only. */
export async function putRate(spaceId: string, cnyPerUsd: number | null): Promise<void> {
  await request(spaceAddress(spaceId, "rate"), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ cnyPerUsd }) });
}

/** DELETE .../wealth/notices: closes what a move of Money's data said, for every owner. */
export async function closeNotices(spaceId: string): Promise<void> {
  await request(spaceAddress(spaceId, "wealth/notices"), { method: "DELETE" });
}

/** GET .../metrics: the space's metrics the person sees, of which Wealth's switch wants the accounts. */
export async function fetchMetrics(spaceId: string, signal?: AbortSignal): Promise<Metric[]> {
  const response = await request(spaceAddress(spaceId, "metrics"), { signal });
  return (await parsed(response, metricListSchema, "The space's metrics")).metrics;
}

/** POST .../metrics: a new account, Spending or Income. */
export async function createMetric(spaceId: string, body: CreateMetricRequest): Promise<string> {
  const response = await request(spaceAddress(spaceId, "metrics"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  return (await parsed(response, createMetricResponseSchema, "The new metric")).id;
}

/** PATCH .../metrics/:metricId: a metric's name, an account's type, its archive, who sees and logs it. */
export async function patchMetric(spaceId: string, metricId: string, patch: MetricPatch): Promise<Metric> {
  const response = await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}`), {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
  return parsed(response, metricSchema, "The metric");
}

/** DELETE .../metrics/:metricId: a metric with its whole history, its name (or its kind) sent to confirm. */
export async function deleteMetric(spaceId: string, metric: Pick<Metric, "id" | "name" | "kind">): Promise<void> {
  await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metric.id)}`), {
    method: "DELETE",
    headers: JSON_HEADERS,
    body: JSON.stringify({ confirm: metric.name ?? metric.kind }),
  });
}

/**
 * POST .../metrics/:metricId/entries: one value logged by hand; the same key again is the same entry. Sent by the
 * queue, it carries the person it was logged by (`loggedBy`).
 */
export async function postEntry(spaceId: string, metricId: string, body: NewEntryRequest, signal?: AbortSignal, loggedBy?: string): Promise<Entry> {
  const response = await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}/entries`), {
    method: "POST",
    headers: logHeaders(loggedBy),
    body: JSON.stringify(body),
    signal,
  });
  return parsed(response, entrySchema, "The entry");
}

/** GET .../metrics/:metricId/entries: a metric's entries, from and to two days when given, the newest first. */
export async function fetchEntries(spaceId: string, metricId: string, range: { from: string; to: string } | null, signal?: AbortSignal): Promise<Entry[]> {
  const query = range ? `?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}` : "";
  const response = await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}/entries${query}`), { signal });
  return (await parsed(response, entryListSchema, "A metric's entries")).entries;
}

/** PUT .../metrics/:metricId/budgets/:category: the most to spend on a category each month. */
export async function putBudget(spaceId: string, metricId: string, category: string, body: BudgetRequest): Promise<void> {
  await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}/budgets/${encodeURIComponent(category)}`), {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

/** DELETE .../metrics/:metricId/budgets/:category: a category's budget taken away. */
export async function deleteBudget(spaceId: string, metricId: string, category: string): Promise<void> {
  await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}/budgets/${encodeURIComponent(category)}`), { method: "DELETE" });
}

/** DELETE .../entries/:entryId: one entry, by its writer or an owner. */
export async function deleteEntry(spaceId: string, entryId: string): Promise<void> {
  await request(spaceAddress(spaceId, `entries/${encodeURIComponent(entryId)}`), { method: "DELETE" });
}

/** GET .../my-entries: how many entries the person wrote in a group, which leaving may take along. */
export async function fetchMyEntries(spaceId: string, signal?: AbortSignal): Promise<MyEntries> {
  const response = await request(spaceAddress(spaceId, "my-entries"), { signal });
  return parsed(response, myEntriesSchema, "The count of one's entries");
}
