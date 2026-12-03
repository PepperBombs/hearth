/**
 * A person's rest days, `/api/me/rest-days` (docs/quantified.md, "Rest
 * days" on Me, "Routes" and "Limits", step 10): runs of days kept in their
 * own space, for one metric of it or every one, with a reason or none,
 * before or after today; at most 50 runs, each at most 366 days; a metric
 * of anyone else's space, a group's among them, is not there; deleted by
 * their person alone, and with the metric they are for. What they do to
 * streaks is in streaks.test.ts, where the database keeps them in
 * db/numbers-schema.test.ts. Sample people and numbers only.
 */
import { MAX_REST_DAYS, MAX_REST_RUNS, restDayListSchema, restDaySchema, type RestDay } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../days";
import { LIN, SAM } from "../test-world";
import { expectRefusal, numbersWorld, type NumbersWorld } from "./test-numbers";

let w: NumbersWorld;

beforeEach(() => {
  w = numbersWorld();
});

const add = (who: string, body: unknown) => w.call(who, "POST", "/api/me/rest-days", body);

/** Adds a run of rest days, and gives it as the route answers it. */
async function added(who: string, body: object): Promise<RestDay> {
  const response = await add(who, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return restDaySchema.strict().parse(await response.json());
}

/** The person's rest days, as the route lists them. */
async function listOf(who: string): Promise<RestDay[]> {
  const response = await w.call(who, "GET", "/api/me/rest-days");
  expect(response.status).toBe(200);
  return restDayListSchema.strict().parse(await response.json()).restDays.map((run) => restDaySchema.strict().parse(run));
}

const rows = () => w.db.prepare("SELECT space_id, id, created_by, metric_id, from_day, to_day, reason FROM rest_days ORDER BY id").all();

describe("rest days", () => {
  it("keeps a person's runs in their own space, for every metric or one, with a reason or none, the latest first", async () => {
    expect(await listOf(LIN)).toEqual([]);
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const ill = await added(LIN, { from: "2026-11-25", to: "2026-11-26", reason: "ill" });
    expect(ill).toEqual({ id: expect.stringMatching(/^r-[0-9a-z]{10}$/) as string, from: "2026-11-25", to: "2026-11-26", metricId: null, reason: "ill", createdAt: "2026-12-01T04:00:00.000Z" });
    // After today too: a trip planned for later in December.
    w.setNow("2026-12-01T05:00:00.000Z");
    const trip = await added(LIN, { from: "2026-12-20", to: "2026-12-27", metricId: sleep, reason: "travel" });
    expect(trip).toMatchObject({ metricId: sleep, reason: "travel" });
    const none = await added(LIN, { from: "2026-11-01", to: "2026-11-01" });
    expect(none.reason).toBeNull();
    // A second run from the same first day comes before the first, as written later.
    w.setNow("2026-12-01T06:00:00.000Z");
    const again = await added(LIN, { from: "2026-11-25", to: "2026-11-25" });

    expect((await listOf(LIN)).map((run) => run.id)).toEqual([trip.id, again.id, ill.id, none.id]);
    expect(rows()).toEqual(
      expect.arrayContaining([{ space_id: w.linsSpace, id: trip.id, created_by: w.lin.id, metric_id: sleep, from_day: "2026-12-20", to_day: "2026-12-27", reason: "travel" }]),
    );
    expect(rows()).toHaveLength(4);
    // Each person's own: Sam has none of Lin's.
    expect(await listOf(SAM)).toEqual([]);
  });

  it(`refuses a last day before the first, more than ${MAX_REST_DAYS} days, a day that does not exist and a reason it does not know`, async () => {
    await expectRefusal(await add(LIN, { from: "2026-12-05", to: "2026-12-04" }), 400, "invalid_request", "to");
    // 366 days, a leap year's whole, is the most.
    expect((await add(LIN, { from: "2024-01-01", to: "2024-12-31" })).status).toBe(201);
    expect((await add(LIN, { from: "2026-12-01", to: addDays("2026-12-01", MAX_REST_DAYS - 1) })).status).toBe(201);
    await expectRefusal(await add(LIN, { from: "2026-12-01", to: addDays("2026-12-01", MAX_REST_DAYS) }), 400, "invalid_request", "to");
    await expectRefusal(await add(LIN, { from: "2026-02-29", to: "2026-03-01" }), 400, "invalid_request", "from");
    await expectRefusal(await add(LIN, { from: "2026-12-01", to: "2026-12-02", reason: "holiday" }), 400, "invalid_request", "reason");
    await expectRefusal(await add(LIN, { from: "2026-12-01", to: "2026-12-02", days: 2 }), 400, "invalid_request");
    await expectRefusal(await add(LIN, "not JSON"), 400, "invalid_request");
    expect(rows()).toHaveLength(2);
  });

  it("is for a metric of the person's own space alone: a group's, anyone else's or one not there is not there", async () => {
    const reading = await w.define(LIN, w.linsSpace, { kind: "own", name: "Reading", unit: "pages" });
    expect((await w.call(LIN, "PATCH", `/api/spaces/${w.linsSpace}/metrics/${reading}`, { archived: true })).status).toBe(200);
    const samsSleep = await w.define(SAM, w.samsSpace, { kind: "sleep" });
    const joint = await w.define(SAM, w.family, { kind: "balance", name: "Joint account", currency: "USD" });
    for (const metricId of [samsSleep, joint, "k-0000000000"]) {
      await expectRefusal(await add(LIN, { from: "2026-12-01", to: "2026-12-02", metricId }), 404, "not_found");
    }
    expect(rows()).toEqual([]);
    // One of her own, archived or not.
    expect(await added(LIN, { from: "2026-12-01", to: "2026-12-02", metricId: reading })).toMatchObject({ metricId: reading });
  });

  it(`keeps at most ${MAX_REST_RUNS} runs for a person, a run deleted making room`, async () => {
    const runs: RestDay[] = [];
    for (let n = 0; n < MAX_REST_RUNS; n += 1) runs.push(await added(LIN, { from: addDays("2026-01-01", n * 2), to: addDays("2026-01-01", n * 2) }));
    await expectRefusal(await add(LIN, { from: "2026-12-01", to: "2026-12-01" }), 409, "conflict");
    // Sam keeps his own fifty.
    expect((await add(SAM, { from: "2026-12-01", to: "2026-12-01" })).status).toBe(201);
    expect((await w.call(LIN, "DELETE", `/api/me/rest-days/${runs[0]?.id}`)).status).toBe(204);
    expect((await add(LIN, { from: "2026-12-01", to: "2026-12-01" })).status).toBe(201);
    expect(await listOf(LIN)).toHaveLength(MAX_REST_RUNS);
  });

  it("is deleted by its person alone, once; anyone else's is not there", async () => {
    const ill = await added(LIN, { from: "2026-12-04", to: "2026-12-05", reason: "ill" });
    await expectRefusal(await w.call(SAM, "DELETE", `/api/me/rest-days/${ill.id}`), 404, "not_found");
    expect(await listOf(LIN)).toEqual([ill]);
    expect((await w.call(LIN, "DELETE", `/api/me/rest-days/${ill.id}`)).status).toBe(204);
    expect(await listOf(LIN)).toEqual([]);
    await expectRefusal(await w.call(LIN, "DELETE", `/api/me/rest-days/${ill.id}`), 404, "not_found");
    await expectRefusal(await w.call(LIN, "DELETE", "/api/me/rest-days"), 404, "not_found");
  });

  it("goes with the metric it is for, those for every metric staying", async () => {
    const sleep = await w.define(LIN, w.linsSpace, { kind: "sleep" });
    const forSleep = await added(LIN, { from: "2026-12-04", to: "2026-12-05", metricId: sleep });
    const forAll = await added(LIN, { from: "2026-12-06", to: "2026-12-06" });
    expect((await w.call(LIN, "DELETE", `/api/spaces/${w.linsSpace}/metrics/${sleep}`, { confirm: "sleep" })).status).toBe(204);
    expect((await listOf(LIN)).map((run) => run.id)).toEqual([forAll.id]);
    expect(rows()).not.toContainEqual(expect.objectContaining({ id: forSleep.id }));
  });
});
