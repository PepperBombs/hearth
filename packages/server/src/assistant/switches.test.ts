/**
 * What an assistant may do in a space, as its owners decide it (docs/chat.md,
 * "The assistant's switches"): the space's level, set by its owners alone,
 * and given to every member in the session. The chat reads it
 * (src/model/chat.test.ts).
 */
import { apiErrorSchema, sessionSchema, type ApiErrorCode, type MemberAccess } from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { family, KIM, LIN, NOA, SAM } from "../test-world";
import { as, testApp } from "../testing";

const BASE = "http://hearth.example.com";

let world: ReturnType<typeof family>;
let app: ReturnType<typeof testApp>["app"];

beforeEach(() => {
  world = family();
  ({ app } = testApp({ db: world.db }));
});

function call(who: string, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = as(who);
  if (body !== undefined) headers["content-type"] = "application/json";
  return app.request(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

const setLevel = (who: string, spaceId: string, level: unknown) =>
  call(who, "PUT", `/api/spaces/${spaceId}/assistant`, { level });

async function expectDone(response: Response) {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
}

async function expectError(response: Response, status: number, code: ApiErrorCode) {
  expect(response.status).toBe(status);
  expect(apiErrorSchema.parse(await response.json()).error.code).toBe(code);
}

const levelIn = (spaceId: string) =>
  (world.db.prepare("SELECT assistant FROM spaces WHERE id = ?").get(spaceId) as { assistant: MemberAccess }).assistant;

async function sessionLevels(who: string): Promise<Record<string, MemberAccess>> {
  const response = await call(who, "GET", "/api/session");
  expect(response.status).toBe(200);
  const session = sessionSchema.parse(await response.json());
  return Object.fromEntries(session.spaces.map((space) => [space.id, space.assistant]));
}

describe("PUT /api/spaces/:spaceId/assistant", () => {
  it("lets an owner set the level, which every member then sees in the session", async () => {
    await expectDone(await setLevel(SAM, world.family, "view"));
    expect(levelIn(world.family)).toBe("view");
    expect((await sessionLevels(LIN))[world.family]).toBe("view");
    await expectDone(await setLevel(SAM, world.family, "edit"));
    await expectDone(await setLevel(SAM, world.family, "edit"));
    expect((await sessionLevels(KIM))[world.family]).toBe("edit");
    await expectDone(await setLevel(SAM, world.family, "none"));
    expect((await sessionLevels(SAM))[world.family]).toBe("none");
  });

  it("lets everyone switch their own personal space, and starts every space Off", async () => {
    expect(await sessionLevels(LIN)).toEqual({ [world.linsSpace]: "none", [world.family]: "none" });
    await expectDone(await setLevel(LIN, world.linsSpace, "edit"));
    expect(await sessionLevels(LIN)).toEqual({ [world.linsSpace]: "edit", [world.family]: "none" });
  });

  it("refuses a member, anyone outside the space, and a level that is not one", async () => {
    await expectError(await setLevel(KIM, world.family, "edit"), 403, "forbidden");
    await expectError(await setLevel(NOA, world.family, "edit"), 404, "not_found");
    await expectError(await setLevel(SAM, world.linsSpace, "edit"), 404, "not_found");
    await expectError(await setLevel(SAM, "nowhere", "edit"), 404, "not_found");
    for (const level of ["admin", "", null, 1]) {
      await expectError(await setLevel(SAM, world.family, level), 400, "invalid_request");
    }
    await expectError(await call(SAM, "PUT", `/api/spaces/${world.family}/assistant`, { level: "view", app: "m-checklist0" }), 400, "invalid_request");
    expect(levelIn(world.family)).toBe("none");
    expect(levelIn(world.linsSpace)).toBe("none");
  });
});
