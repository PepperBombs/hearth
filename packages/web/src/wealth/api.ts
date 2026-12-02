/**
 * The calls Wealth makes (docs/quantified.md, "Wealth" and "Routes"): a
 * space's Wealth, the balances of a day, "Update balances", the rate, the
 * move's notice, and an account's own: defining, changing and deleting it,
 * reading its balances and deleting one. Shapes are in @hearth/shared;
 * answers that carry a body are checked against them.
 */
import {
  balancesOnDaySchema,
  createMetricResponseSchema,
  entryListSchema,
  metricListSchema,
  metricSchema,
  myEntriesSchema,
  wealthSchema,
  type BalancesOnDay,
  type BalancesRequest,
  type CreateMetricRequest,
  type Entry,
  type Metric,
  type MetricPatch,
  type MyEntries,
  type Wealth,
  type WealthRange,
} from "@hearth/shared";
import type { z } from "zod";
import { ApiRequestError, request } from "../session/api";

const JSON_HEADERS = { "Content-Type": "application/json" };

const spaceAddress = (spaceId: string, rest: string) => `/api/spaces/${encodeURIComponent(spaceId)}/${rest}`;

async function parsed<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const result = schema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new ApiRequestError("invalid_response", response.status, `${what} did not match the expected shape.`);
  return result.data;
}

/** GET .../wealth: a space's accounts, net worth and its line over `range`, as the person sees them. */
export async function fetchWealth(spaceId: string, range: WealthRange, signal?: AbortSignal): Promise<Wealth> {
  const response = await request(spaceAddress(spaceId, `wealth?range=${range}`), { signal });
  return parsed(response, wealthSchema, "Wealth");
}

/** GET .../balances?day=: what each account held at the end of a day. */
export async function fetchBalancesOn(spaceId: string, day: string, signal?: AbortSignal): Promise<BalancesOnDay> {
  const response = await request(spaceAddress(spaceId, `balances?day=${encodeURIComponent(day)}`), { signal });
  return parsed(response, balancesOnDaySchema, "The balances of a day");
}

/** POST .../balances: "Update balances", all of them or none. */
export async function postBalances(spaceId: string, body: BalancesRequest): Promise<void> {
  await request(spaceAddress(spaceId, "balances"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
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

/** POST .../metrics: a new account. */
export async function createAccount(spaceId: string, body: CreateMetricRequest): Promise<string> {
  const response = await request(spaceAddress(spaceId, "metrics"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  return (await parsed(response, createMetricResponseSchema, "The new account")).id;
}

/** PATCH .../metrics/:metricId: an account's name, type, archive, who sees and logs it. */
export async function patchAccount(spaceId: string, metricId: string, patch: MetricPatch): Promise<Metric> {
  const response = await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}`), {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
  return parsed(response, metricSchema, "The account");
}

/** DELETE .../metrics/:metricId: an account with its whole history, its name (or its kind) sent to confirm. */
export async function deleteAccount(spaceId: string, metric: Pick<Metric, "id" | "name" | "kind">): Promise<void> {
  await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metric.id)}`), {
    method: "DELETE",
    headers: JSON_HEADERS,
    body: JSON.stringify({ confirm: metric.name ?? metric.kind }),
  });
}

/** GET .../metrics/:metricId/entries: an account's balances, the newest first. */
export async function fetchAccountEntries(spaceId: string, metricId: string, signal?: AbortSignal): Promise<Entry[]> {
  const response = await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}/entries`), { signal });
  return (await parsed(response, entryListSchema, "An account's balances")).entries;
}

/** DELETE .../entries/:entryId: one balance, by its writer or an owner. */
export async function deleteEntry(spaceId: string, entryId: string): Promise<void> {
  await request(spaceAddress(spaceId, `entries/${encodeURIComponent(entryId)}`), { method: "DELETE" });
}

/** GET .../my-entries: how many entries the person wrote in a group, which leaving may take along. */
export async function fetchMyEntries(spaceId: string, signal?: AbortSignal): Promise<MyEntries> {
  const response = await request(spaceAddress(spaceId, "my-entries"), { signal });
  return parsed(response, myEntriesSchema, "The count of one's entries");
}
