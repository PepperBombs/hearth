/**
 * The calls of Today, Trends and a metric's page (docs/quantified.md,
 * "Routes", step 10): Today in one answer, a metric's values by day, week
 * or month with its streaks, an entry changed, and the person's rest days;
 * and "Your data" on Me (step 12): the file of their own numbers, and all
 * of them deleted. A metric defined, changed, deleted or logged to, and its
 * entries read or deleted, are Wealth's calls already (`../wealth/api.ts`),
 * which these pages use too. Answers that carry a body are checked against
 * the shapes in @hearth/shared.
 */
import {
  dayValuesSchema,
  entrySchema,
  restDayListSchema,
  restDaySchema,
  todaySchema,
  type DayValues,
  type DeleteNumbersRequest,
  type Entry,
  type EntryPatch,
  type NewRestDaysRequest,
  type Period,
  type RestDay,
  type Today,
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

/** GET /api/today: the person's tiles, those not logged today, their net worth and "This week", in their own zone. */
export async function fetchToday(signal?: AbortSignal): Promise<Today> {
  const response = await request("/api/today", { signal });
  return parsed(response, todaySchema, "Today");
}

/** The days a metric's values are read over, and what they are added up by. */
export type DaysAsked = { from: string; to: string; by: Period };

/** GET .../metrics/:metricId/days: the values from and to two days by day, week or month, with the days added up whole and the streaks. */
export async function fetchDays(spaceId: string, metricId: string, asked: DaysAsked, signal?: AbortSignal): Promise<DayValues> {
  const query = `from=${encodeURIComponent(asked.from)}&to=${encodeURIComponent(asked.to)}&by=${asked.by}`;
  const response = await request(spaceAddress(spaceId, `metrics/${encodeURIComponent(metricId)}/days?${query}`), { signal });
  return parsed(response, dayValuesSchema, "A metric's values");
}

/** PATCH .../entries/:entryId: an entry changed by its writer or an owner, as a new one is checked. */
export async function patchEntry(spaceId: string, entryId: string, patch: EntryPatch): Promise<Entry> {
  const response = await request(spaceAddress(spaceId, `entries/${encodeURIComponent(entryId)}`), {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
  return parsed(response, entrySchema, "The entry");
}

/** GET /api/me/rest-days: the person's rest days, the latest first. */
export async function fetchRestDays(signal?: AbortSignal): Promise<RestDay[]> {
  const response = await request("/api/me/rest-days", { signal });
  return (await parsed(response, restDayListSchema, "Rest days")).restDays;
}

/** POST /api/me/rest-days: days the person rests, for one metric of their own space or every one. */
export async function postRestDays(body: NewRestDaysRequest): Promise<RestDay> {
  const response = await request("/api/me/rest-days", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  return parsed(response, restDaySchema, "The rest days");
}

/** DELETE /api/me/rest-days/:restDayId: a run of rest days taken away. */
export async function deleteRestDays(restDayId: string): Promise<void> {
  await request(`/api/me/rest-days/${encodeURIComponent(restDayId)}`, { method: "DELETE" });
}

/** A file the server sent: its bytes, and the name it gave it, or null when it gave none. */
export type SentFile = { file: Blob; name: string | null };

/** The name a file is given in an answer's Content-Disposition, or null. */
export function fileNameOf(disposition: string | null): string | null {
  return /filename="([^"]+)"/.exec(disposition ?? "")?.[1] ?? null;
}

/**
 * GET /api/me/numbers.csv: every entry of the person's own space as one CSV
 * file, read whole before it is saved, as bytes: the byte order mark that
 * tells a spreadsheet the file is UTF-8 included. A file cut short on its
 * way is no file: reading it fails.
 */
export async function fetchNumbersFile(): Promise<SentFile> {
  const response = await request("/api/me/numbers.csv", { headers: { Accept: "text/csv" } });
  return { file: await response.blob(), name: fileNameOf(response.headers.get("Content-Disposition")) };
}

/** DELETE /api/me/numbers: every metric of the person's own space with its history, and their rest days; not what they logged in a group. */
export async function deleteAllMyNumbers(): Promise<void> {
  const body: DeleteNumbersRequest = { confirm: true };
  await request("/api/me/numbers", { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify(body) });
}
