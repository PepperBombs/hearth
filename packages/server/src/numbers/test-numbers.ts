/**
 * Helpers for the tests of numbers (src/numbers/*.test.ts): the family of
 * src/test-world.ts and the application, with a clock that moves only when
 * told, and calls to the routes as one of them. Not part of the running
 * server, and no SQL: a test writes what it needs itself.
 */
import { apiErrorSchema, type ApiError, type ApiErrorCode } from "@hearth/shared";
import { expect } from "vitest";
import type { Db } from "../db/database";
import { family } from "../test-world";
import { as, testApp, testConfig } from "../testing";

const BASE = "http://hearth.example.com";

/** The secret a world with a model seals its people's keys with. */
export const MODEL_SECRET = "a-secret-for-tests-only-32-chars!!";

/**
 * Sam owns the server and Family, Lin and Kim are in Family, Noa is on the
 * server alone. The clock reads `start` until told otherwise. The database
 * is a new one in memory, unless a test gives its own, migrated. With
 * `modelFetch`, what answers in place of anyone's model, the server has a
 * secret to seal their keys with, and so a chat (src/model/test-chat.ts).
 */
export function numbersWorld(start = "2026-12-01T04:00:00.000Z", db?: Db, options: { modelFetch?: typeof fetch } = {}) {
  const world = family(db);
  let instant = new Date(start);
  const { app, errors } = testApp({
    db: world.db,
    now: () => new Date(instant),
    ...(options.modelFetch ? { modelFetch: options.modelFetch, config: testConfig({ secret: MODEL_SECRET }) } : {}),
  });

  /** A request as a person, with a JSON body when one is given (a string is sent as it is), and any other headers. */
  const call = (who: string, method: string, path: string, body?: unknown, more: Record<string, string> = {}) => {
    const headers: Record<string, string> = as(who, more);
    if (body !== undefined) headers["content-type"] = "application/json";
    return app.request(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  };

  /** Defines a metric through the route, and gives its ID. */
  const define = async (who: string, spaceId: string, body: Record<string, unknown>): Promise<string> => {
    const response = await call(who, "POST", `/api/spaces/${spaceId}/metrics`, body);
    expect(response.status, await response.clone().text()).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };

  /** Logs a value through the route, and gives the entry. */
  const log = async (who: string, spaceId: string, metricId: string, body: Record<string, unknown>) => {
    const response = await call(who, "POST", `/api/spaces/${spaceId}/metrics/${metricId}/entries`, body);
    expect(response.status, await response.clone().text()).toBe(201);
    return (await response.json()) as { id: string; day: string; value: number; createdAt: string };
  };

  return {
    ...world,
    app,
    errors,
    call,
    define,
    log,
    /** Moves the clock to an instant. */
    setNow: (iso: string) => {
      instant = new Date(iso);
    },
    /** Sets a person's time zone, as `PATCH /api/me` would. */
    setZone: async (who: string, timeZone: string) => {
      const response = await call(who, "PATCH", "/api/me", { timeZone });
      expect(response.status).toBe(200);
    },
  };
}

export type NumbersWorld = ReturnType<typeof numbersWorld>;

/** Checks a refusal's status, code and place, and gives its body. */
export async function expectRefusal(
  response: Response,
  status: number,
  code: ApiErrorCode,
  place?: string,
): Promise<ApiError["error"]> {
  expect(response.status).toBe(status);
  const { error } = apiErrorSchema.parse(await response.json());
  expect(error.code).toBe(code);
  expect(error.place).toBe(place);
  return error;
}
