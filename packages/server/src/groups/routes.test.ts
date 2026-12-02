/**
 * Groups and the people in them, through the routes and as the session
 * shows them (docs/architecture.md, "Groups, people and access", and the
 * owner's decisions 3 and 4): creating and renaming a group, its people for
 * its owners, adding someone who is on the server or inviting someone who
 * is not, changing a member's role, removing a member, leaving (which
 * deletes a group nobody else is in, with its metrics and what it holds of
 * the deleted apps' data; or takes what one logged in its Wealth along,
 * when asked), taking an invitation back, and what of that data each space
 * holds, as the session marks it.
 */
import {
  addMemberResponseSchema,
  apiErrorSchema,
  sessionSchema,
  spaceMemberSchema,
  spacePeopleSchema,
  spaceSchema,
  type ApiErrorCode,
  type Session,
} from "@hearth/shared";
import { beforeEach, describe, expect, it } from "vitest";
import type { Config } from "../config";
import { hasInvitation } from "../db/people";
import { family, KIM, LIN, NOA, NOW, SAM } from "../test-world";
import { as, testApp, testConfig } from "../testing";

const BASE = "http://hearth.example.com";

let world: ReturnType<typeof family>;
let app: ReturnType<typeof testApp>["app"];
let errors: unknown[];

function serverWith(config: Config = testConfig()) {
  return testApp({ db: world.db, config });
}

beforeEach(() => {
  world = family();
  ({ app, errors } = serverWith());
});

function call(who: string | null, method: string, path: string, body?: unknown, on = app) {
  const headers: Record<string, string> = who ? as(who) : {};
  if (body !== undefined) headers["content-type"] = "application/json";
  return on.request(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

const createGroup = (who: string, body: unknown, on = app) => call(who, "POST", "/api/spaces", body, on);
const rename = (who: string, spaceId: string, body: unknown) => call(who, "PATCH", `/api/spaces/${spaceId}`, body);
const addMember = (who: string, spaceId: string, body: unknown, on = app) =>
  call(who, "POST", `/api/spaces/${spaceId}/members`, body, on);
const changeMember = (who: string, spaceId: string, memberId: string, body: unknown) =>
  call(who, "PATCH", `/api/spaces/${spaceId}/members/${memberId}`, body);
const removeMember = (who: string, spaceId: string, memberId: string, body?: unknown) =>
  call(who, "DELETE", `/api/spaces/${spaceId}/members/${memberId}`, body);
const withdraw = (who: string, spaceId: string, email: string) =>
  call(who, "DELETE", `/api/spaces/${spaceId}/invitations`, { email });
const peopleOf = (who: string, spaceId: string) => call(who, "GET", `/api/spaces/${spaceId}/people`);

async function expectDone(response: Response) {
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
}

async function expectError(response: Response, status: number, code: ApiErrorCode) {
  expect(response.status).toBe(status);
  expect(apiErrorSchema.parse(await response.json()).error.code).toBe(code);
}

async function expectOutcome(response: Response, outcome: "added" | "invited") {
  expect(response.status).toBe(200);
  expect(addMemberResponseSchema.strict().parse(await response.json())).toEqual({ outcome });
}

async function sessionOf(who: string, on = app): Promise<Session> {
  const response = await call(who, "GET", "/api/session", undefined, on);
  expect(response.status).toBe(200);
  return sessionSchema.parse(await response.json());
}

/** The spaces a person's session lists, as "name: role" ("personal" for their own). */
async function spacesSeenBy(who: string): Promise<string[]> {
  return (await sessionOf(who)).spaces.map((space) => `${space.kind === "personal" ? "personal" : space.name}: ${space.role}`);
}

/** Who is in the family, as "email role". */
const familyMembers = () =>
  (
    world.db
      .prepare(
        `SELECT u.email, m.role
           FROM space_members m JOIN users u ON u.id = m.user_id
          WHERE m.space_id = 'family' ORDER BY m.created_at, u.id`,
      )
      .all() as { email: string; role: string }[]
  ).map((row) => `${row.email} ${row.role}`);

const spaceInvitations = () =>
  world.db.prepare("SELECT space_id AS spaceId, email, role, invited_by AS invitedBy FROM space_invitations ORDER BY space_id, email").all();

/** What held_apps names: Money's, moved by migration 15 but kept until 18, or GitHub Trending's. */
type HeldApp = "money" | "trending";

/**
 * What a space holds of the apps deleted in December 2026, kept until
 * Hearth's own pages take it in (docs/quantified.md, "Held until moved"),
 * written as migration 11 leaves it: the install and its line in held_apps,
 * an exception for the person, a row, the space's settings and theirs.
 */
function hold(spaceId: string, appId: string, what: HeldApp, userId: string, key: string, options: { removed?: boolean } = {}) {
  const db = world.db;
  db.prepare(
    "INSERT OR IGNORE INTO space_apps (space_id, app_id, member_access, created_by, created_at, removed_at) VALUES (?, ?, 'view', ?, ?, ?)",
  ).run(spaceId, appId, userId, NOW, options.removed ? NOW : null);
  db.prepare("INSERT OR IGNORE INTO held_apps (space_id, app_id, what, created_by) VALUES (?, ?, ?, ?)").run(spaceId, appId, what, userId);
  db.prepare(
    "INSERT INTO app_access (space_id, app_id, user_id, level, created_by, updated_at) VALUES (?, ?, ?, 'edit', ?, ?)",
  ).run(spaceId, appId, userId, userId, NOW);
  db.prepare(
    `INSERT INTO app_rows (id, space_id, app_id, collection, data, created_by, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, 'accounts', '{"name":"Sample account"}', ?, ?, ?, ?)`,
  ).run(`row-${key}`, spaceId, appId, userId, userId, NOW, NOW);
  // The space's settings once per app, whoever holds more of it.
  const setting = db.prepare(
    `INSERT OR IGNORE INTO app_settings (space_id, app_id, user_id, data, created_by, updated_by, updated_at)
     VALUES (?, ?, ?, '{}', ?, ?, ?)`,
  );
  setting.run(spaceId, appId, null, userId, userId, NOW);
  setting.run(spaceId, appId, userId, userId, userId, NOW);
}

const groupCount = () => (world.db.prepare("SELECT count(*) AS n FROM spaces WHERE kind = 'group'").get() as { n: number }).n;
const all = (sql: string) => world.db.prepare(sql).all();

describe("creating a group", () => {
  it("makes the server's owner its one owner and answers with it as the session lists it", async () => {
    const response = await createGroup(SAM, { name: "  Book club  " });
    expect(response.status).toBe(201);
    // Strict, so that a field the contract does not name would fail too.
    const space = spaceSchema
      .extend({ members: spaceMemberSchema.strict().array() })
      .strict()
      .parse(await response.json());
    expect(space).toEqual({
      id: expect.any(String),
      kind: "group",
      name: "Book club",
      role: "owner",
      members: [{ id: world.sam.id, name: world.sam.name, role: "owner" }],
      assistant: "none",
      pendingInvitations: 0,
    });
    // Groups come after the personal space, oldest first.
    expect((await sessionOf(SAM)).spaces.map((entry) => entry.name)).toEqual(["", "Family", "Book club"]);
    expect((await sessionOf(SAM)).spaces.at(-1)).toEqual(space);
    // Nobody else hears of it.
    expect(await spacesSeenBy(LIN)).toEqual(["personal: owner", "Family: member"]);
  });

  it("is the server's owner's alone, unless the server opens it to everyone", async () => {
    await expectError(await createGroup(LIN, { name: "Lin's friends" }), 403, "forbidden");
    expect(groupCount()).toBe(1);

    const open = serverWith(testConfig({ groupPolicy: "everyone" })).app;
    const response = await createGroup(LIN, { name: "Lin's friends" }, open);
    expect(response.status).toBe(201);
    expect(await spacesSeenBy(LIN)).toEqual(["personal: owner", "Family: member", "Lin's friends: owner"]);
  });

  it.each([
    ["an empty name", { name: "   " }],
    ["a name that is too long", { name: "x".repeat(81) }],
    ["no name", {}],
    ["a property the contract does not name", { name: "Team", kind: "personal" }],
    ["text that is not JSON", "{ name: Team"],
  ])("refuses %s", async (_label, body) => {
    await expectError(await createGroup(SAM, body), 400, "invalid_request");
    expect(groupCount()).toBe(1);
  });

  it("needs sign-in", async () => {
    await expectError(await call(null, "POST", "/api/spaces", { name: "Team" }), 401, "unauthenticated");
    await expectError(await call("stranger@example.com", "POST", "/api/spaces", { name: "Team" }), 403, "not_a_member");
    expect(groupCount()).toBe(1);
  });
});

describe("renaming a group", () => {
  it("is for its owners, and everyone in the group sees the new name", async () => {
    await expectDone(await rename(SAM, world.family, { name: " The Examples " }));
    expect(await spacesSeenBy(LIN)).toEqual(["personal: owner", "The Examples: member"]);
    // Nothing to change is not an error.
    await expectDone(await rename(SAM, world.family, {}));
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "The Examples: owner"]);
  });

  it("is refused to a member, to anyone outside the group, and for a personal space", async () => {
    await expectError(await rename(LIN, world.family, { name: "Mine" }), 403, "forbidden");
    await expectError(await rename(NOA, world.family, { name: "Mine" }), 404, "not_found");
    await expectError(await rename(SAM, "nowhere", { name: "Mine" }), 404, "not_found");
    await expectError(await rename(SAM, world.samsSpace, { name: "Mine" }), 409, "conflict");
    await expectError(await rename(SAM, world.family, { name: "" }), 400, "invalid_request");
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "Family: owner"]);
  });
});

describe("adding someone who is on the server", () => {
  it("makes them a member at once, as a plain member", async () => {
    await expectOutcome(await addMember(SAM, world.family, { email: " Noa@Example.COM " }), "added");
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`, `${NOA} member`]);
    const noa = await sessionOf(NOA);
    expect(noa.spaces.map((space) => [space.name, space.role])).toEqual([
      ["", "owner"],
      ["Family", "member"],
    ]);
    // Everyone in the group sees them, last, by name.
    expect((await sessionOf(LIN)).spaces[1]?.members.at(-1)).toEqual({ id: world.noa.id, name: "noa", role: "member" });
  });

  it("may make them an owner from the start", async () => {
    await expectOutcome(await addMember(SAM, world.family, { email: NOA, role: "owner" }), "added");
    expect(familyMembers().at(-1)).toBe(`${NOA} owner`);
    expect((await sessionOf(NOA)).spaces[1]).toMatchObject({ name: "Family", role: "owner" });
  });

  it("is for any owner of the group, also one who is not the server's owner", async () => {
    await changeMember(SAM, world.family, world.lin.id, { role: "owner" });
    await expectOutcome(await addMember(LIN, world.family, { email: NOA }), "added");
    expect(familyMembers().at(-1)).toBe(`${NOA} member`);
  });

  it("is refused for someone who is already in the group", async () => {
    await expectError(await addMember(SAM, world.family, { email: LIN }), 409, "conflict");
    await expectError(await addMember(SAM, world.family, { email: SAM }), 409, "conflict");
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`]);
  });
});

describe("inviting someone who is not on the server yet", () => {
  const PAT = "pat@example.com";

  it("lets them in, and makes them a member with what was asked for when they first arrive", async () => {
    await expectOutcome(await addMember(SAM, world.family, { email: "Pat@Example.com", role: "member" }), "invited");
    expect(spaceInvitations()).toEqual([{ spaceId: world.family, email: PAT, role: "member", invitedBy: world.sam.id }]);
    expect(hasInvitation(world.db, PAT)).toBe(true);
    // Not a member until they arrive: the group lists the people in it.
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`]);

    const pat = await sessionOf(PAT);
    expect(pat.spaces.map((space) => [space.kind, space.name, space.role])).toEqual([
      ["personal", "", "owner"],
      ["group", "Family", "member"],
    ]);
    expect(familyMembers().at(-1)).toBe(`${PAT} member`);
    // Both invitations are used up.
    expect(spaceInvitations()).toEqual([]);
    expect(hasInvitation(world.db, PAT)).toBe(false);
  });

  it("joins every group that invited them, as an owner where asked", async () => {
    const book = (await (await createGroup(SAM, { name: "Book club" })).json()) as { id: string };
    await expectOutcome(await addMember(SAM, world.family, { email: PAT }), "invited");
    await expectOutcome(await addMember(SAM, book.id, { email: PAT, role: "owner" }), "invited");
    expect(await spacesSeenBy(PAT)).toEqual(["personal: owner", "Family: member", "Book club: owner"]);
  });

  it("is refused to a group owner who is not the server's owner, unless the server opens it to everyone", async () => {
    await changeMember(SAM, world.family, world.lin.id, { role: "owner" });
    await expectError(await addMember(LIN, world.family, { email: PAT }), 403, "forbidden");
    expect(spaceInvitations()).toEqual([]);
    expect(hasInvitation(world.db, PAT)).toBe(false);
    await expectError(await call(PAT, "GET", "/api/session"), 403, "not_a_member");

    const open = serverWith(testConfig({ groupPolicy: "everyone" })).app;
    await expectOutcome(await addMember(LIN, world.family, { email: PAT }, open), "invited");
    expect(await spacesSeenBy(PAT)).toEqual(["personal: owner", "Family: member"]);
  });

  it("is refused for an address already invited to the group", async () => {
    await addMember(SAM, world.family, { email: PAT });
    await expectError(await addMember(SAM, world.family, { email: "PAT@example.com", role: "owner" }), 409, "conflict");
    expect(spaceInvitations()).toEqual([expect.objectContaining({ email: PAT, role: "member" })]);
  });

  it.each([
    ["text that is not an address", "pat"],
    ["an address with a character that only looks like a letter", "paKt@example.com"],
  ])("refuses %s", async (_label, email) => {
    await expectError(await addMember(SAM, world.family, { email }), 400, "invalid_request");
    expect(spaceInvitations()).toEqual([]);
  });
});

describe("who may add people", () => {
  it.each([
    ["a member", KIM, (): string => world.family, 403, "forbidden"],
    ["someone outside the group", NOA, (): string => world.family, 404, "not_found"],
    ["anyone, to a space that does not exist", SAM, (): string => "nowhere", 404, "not_found"],
    ["the owner of a personal space, which is for one person", SAM, (): string => world.samsSpace, 409, "conflict"],
  ] as const)("not %s", async (_label, who, space, status, code) => {
    await expectError(await addMember(who, space(), { email: NOA }), status, code);
    await expectError(await addMember(who, space(), { email: "pat@example.com" }), status, code);
    expect(spaceInvitations()).toEqual([]);
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`]);
  });

  it.each([
    ["no address", {}],
    ["an empty address", { email: "" }],
    ["a role that does not exist", { email: NOA, role: "admin" }],
    ["a property the contract does not name", { email: NOA, spaceId: "nowhere" }],
    ["the right to add apps, which went with the apps", { email: NOA, canAddApps: true }],
  ])("refuses %s", async (_label, body) => {
    await expectError(await addMember(SAM, world.family, body), 400, "invalid_request");
    expect(familyMembers()).toHaveLength(3);
  });
});

describe("changing a member", () => {
  it("lets an owner make a member an owner", async () => {
    await expectDone(await changeMember(SAM, world.family, world.lin.id, { role: "owner" }));
    expect((await sessionOf(LIN)).spaces[1]).toMatchObject({ role: "owner" });
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} owner`, `${KIM} member`]);
    // What is left out stays as it is.
    await expectDone(await changeMember(SAM, world.family, world.kim.id, {}));
    await expectDone(await changeMember(SAM, world.family, world.kim.id, { role: "member" }));
    expect(familyMembers().at(-1)).toBe(`${KIM} member`);
  });

  it("lets the new owner manage the group, and an owner step down while another remains", async () => {
    await changeMember(SAM, world.family, world.lin.id, { role: "owner" });
    await expectDone(await changeMember(LIN, world.family, world.kim.id, { role: "member" }));
    await expectDone(await changeMember(SAM, world.family, world.sam.id, { role: "member" }));
    expect(familyMembers()).toEqual([`${SAM} member`, `${LIN} owner`, `${KIM} member`]);
    await expectError(await changeMember(SAM, world.family, world.kim.id, { role: "owner" }), 403, "forbidden");
  });

  it("never leaves a group without an owner", async () => {
    await expectError(await changeMember(SAM, world.family, world.sam.id, { role: "member" }), 409, "conflict");
    expect(familyMembers()[0]).toBe(`${SAM} owner`);
    // Nothing of a refused request is kept, its role included: the right to add apps went with the apps.
    await expectError(await changeMember(SAM, world.family, world.lin.id, { role: "owner", canAddApps: true }), 400, "invalid_request");
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`]);
  });

  it.each([
    ["a member", KIM, (): string => world.family, (): string => world.lin.id, 403, "forbidden"],
    ["someone outside the group", NOA, (): string => world.family, (): string => world.lin.id, 404, "not_found"],
    ["an owner, about someone outside the group", SAM, (): string => world.family, (): string => world.noa.id, 404, "not_found"],
    ["an owner, about nobody", SAM, (): string => world.family, (): string => "nobody", 404, "not_found"],
    ["the owner of a personal space", SAM, (): string => world.samsSpace, (): string => world.sam.id, 409, "conflict"],
  ] as const)("is refused to %s", async (_label, who, space, member, status, code) => {
    await expectError(await changeMember(who, space(), member(), { role: "owner" }), status, code);
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`]);
  });

  it.each([
    ["a role that does not exist", { role: "admin" }],
    ["the right to add apps, which went with the apps", { canAddApps: false }],
    ["a property the contract does not name", { name: "Lin" }],
  ])("refuses %s", async (_label, body) => {
    await expectError(await changeMember(SAM, world.family, world.lin.id, body), 400, "invalid_request");
  });
});

describe("removing a member, and leaving", () => {
  it("lets anyone leave a group, and an owner remove another owner", async () => {
    await expectDone(await removeMember(KIM, world.family, world.kim.id));
    await changeMember(SAM, world.family, world.lin.id, { role: "owner" });
    await expectDone(await removeMember(LIN, world.family, world.sam.id));
    expect(familyMembers()).toEqual([`${LIN} owner`]);
  });

  it("never leaves a group without an owner", async () => {
    await expectError(await removeMember(SAM, world.family, world.sam.id), 409, "conflict");
    expect(familyMembers()[0]).toBe(`${SAM} owner`);
  });

  it.each([
    ["a member, about someone else", KIM, (): string => world.family, (): string => world.lin.id, 403, "forbidden"],
    ["someone outside the group", NOA, (): string => world.family, (): string => world.lin.id, 404, "not_found"],
    ["someone outside the group, about themselves", NOA, (): string => world.family, (): string => world.noa.id, 404, "not_found"],
    ["an owner, about someone outside the group", SAM, (): string => world.family, (): string => world.noa.id, 404, "not_found"],
    ["the owner of a personal space, leaving it", SAM, (): string => world.samsSpace, (): string => world.sam.id, 409, "conflict"],
  ] as const)("is refused to %s", async (_label, who, space, member, status, code) => {
    await expectError(await removeMember(who, space(), member()), status, code);
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`, `${KIM} member`]);
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "Family: owner"]);
  });
});

describe("leaving a group nobody else is in", () => {
  const PAT = "pat@example.com";
  const RIA = "ria@example.com";
  let book: string;

  /** Every table of the database, and the rows of each. */
  const dump = () =>
    Object.fromEntries(
      (world.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(
        ({ name }) => [name, world.db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all() as Record<string, unknown>[]],
      ),
    );
  /** The tables with a space_id column: everything that belongs to one space. */
  const scopedTables = () =>
    (
      world.db
        .prepare(
          `SELECT m.name FROM sqlite_master m
            WHERE m.type = 'table' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'space_id')
            ORDER BY m.name`,
        )
        .all() as { name: string }[]
    ).map(({ name }) => name);
  const rowsIn = (table: string, spaceId: string) =>
    (world.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE space_id = ?`).get(spaceId) as { n: number }).n;

  /**
   * What a space holds of the deleted apps' data, as `hold` writes it, a
   * conversation of the person's there, and a metric of Wealth's, the only
   * kind a group keeps, with an entry the person logged, the person named on
   * it, a budget, and what a move of Money's data did there.
   */
  function fill(spaceId: string, appId: string, what: HeldApp, userId: string, key: string, options: { removed?: boolean } = {}) {
    hold(spaceId, appId, what, userId, key, options);
    world.db
      .prepare("INSERT INTO chats (id, space_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, 'Sample', ?, ?)")
      .run(`chat-${key}`, spaceId, userId, NOW, NOW);
    world.db
      .prepare(
        "INSERT INTO chat_entries (chat_id, seq, space_id, user_id, kind, data, created_at) VALUES (?, 1, ?, ?, 'user', '{\"text\":\"Hello\"}', ?)",
      )
      .run(`chat-${key}`, spaceId, userId, NOW);
    world.db
      .prepare(
        `INSERT INTO metrics (space_id, id, created_by, kind, name, currency, daily, better, color, created_at, updated_at)
         VALUES (?, ?, ?, 'balance', 'Sample account', 'USD', 'last', 'higher', 'green', ?, ?)`,
      )
      .run(spaceId, `k-${key}`, userId, NOW, NOW);
    world.db
      .prepare(
        `INSERT INTO entries (space_id, id, metric_id, created_by, day, value, currency, source, source_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, '2026-01-01', 12345, 'USD', 'hand', ?, ?, ?)`,
      )
      .run(spaceId, `e-${key}`, `k-${key}`, userId, key, NOW, NOW);
    // Named on it, as an owner names who sees or logs a group's money.
    world.db
      .prepare("INSERT INTO metric_people (space_id, metric_id, user_id, may_log, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)")
      .run(spaceId, `k-${key}`, userId, userId, NOW);
    world.db
      .prepare("INSERT INTO budgets (space_id, metric_id, category, amount, currency, created_by, updated_at) VALUES (?, ?, 'food', 30000, 'USD', ?, ?)")
      .run(spaceId, `k-${key}`, userId, NOW);
    world.db
      .prepare(
        `INSERT OR IGNORE INTO moves (space_id, source_app_id, what, created_by, counts, moved_at)
         VALUES (?, ?, 'money', ?, '{"accounts":1}', ?)`,
      )
      .run(spaceId, appId, userId, NOW);
  }

  beforeEach(async () => {
    // Sam alone in a book club that holds Money's data and an old GitHub Trending's, removed, and
    // two invitations: Pat's only one, and Ria's, who is invited to the family too.
    book = ((await (await createGroup(SAM, { name: "Book club" })).json()) as { id: string }).id;
    fill(book, "m-bookmoney1", "money", world.sam.id, "b1");
    fill(book, "trending", "trending", world.sam.id, "b2", { removed: true });
    await expectOutcome(await addMember(SAM, book, { email: PAT }), "invited");
    await expectOutcome(await addMember(SAM, book, { email: RIA }), "invited");
    await expectOutcome(await addMember(SAM, world.family, { email: RIA }), "invited");
    // The family, which must not be touched, with a Money of its own, and Lin's in it.
    fill(world.family, "m-famimoney1", "money", world.sam.id, "f1");
    fill(world.family, "m-famimoney1", "money", world.lin.id, "f2");
  });

  it("tells the session how many invitations wait, to the group's owners alone", async () => {
    const sams = (await sessionOf(SAM)).spaces;
    expect(sams.map((space) => [space.name, space.members.length, space.pendingInvitations])).toEqual([
      ["", 1, undefined],
      ["Family", 3, 1],
      ["Book club", 1, 2],
    ]);
    expect((await sessionOf(LIN)).spaces.map((space) => space.pendingInvitations)).toEqual([undefined, undefined]);
  });

  it("asks for the group's name, and changes nothing without it", async () => {
    for (const table of scopedTables()) expect(rowsIn(table, book), table).toBeGreaterThan(0);
    const before = dump();
    for (const body of [undefined, {}, { confirm: "" }, { confirm: "   " }, { confirm: "book club" }, { confirm: "Family" }, { confirm: "Book club!" }]) {
      await expectError(await removeMember(SAM, book, world.sam.id, body), 409, "confirm_required");
    }
    await expectError(await removeMember(SAM, book, world.sam.id, { confirm: "x".repeat(201) }), 400, "invalid_request");
    await expectError(await removeMember(SAM, book, world.sam.id, { confirm: "Book club", extra: 1 }), 400, "invalid_request");
    await expectError(await removeMember(SAM, book, world.sam.id, "not json"), 400, "invalid_request");
    expect(dump()).toEqual(before);
    expect(errors).toEqual([]);
  });

  it("deletes the group and everything in it once its name is typed, and nothing else", async () => {
    const notTheBooks = (table: string, row: Record<string, unknown>) =>
      !(row["space_id"] === book || (table === "spaces" && row["id"] === book) || (table === "invitations" && row["email"] === PAT));
    const before = dump();

    await expectDone(await removeMember(SAM, book, world.sam.id, { confirm: "  Book club " }));

    for (const table of scopedTables()) expect(rowsIn(table, book), table).toBe(0);
    const after = dump();
    expect(after["spaces"]?.some((row) => row["id"] === book)).toBe(false);
    // Everything else is as it was: the family, what it holds and its people, and Ria's way in.
    expect(after).toEqual(Object.fromEntries(Object.entries(before).map(([table, rows]) => [table, rows.filter((row) => notTheBooks(table, row))])));
    expect(all("PRAGMA foreign_key_check")).toEqual([]);
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "Family: owner"]);
    await expectError(await peopleOf(SAM, book), 404, "not_found");
    await expectError(await removeMember(SAM, book, world.sam.id, { confirm: "Book club" }), 404, "not_found");
    // Pat was let in by that invitation alone; Ria still has the family's.
    expect(hasInvitation(world.db, PAT)).toBe(false);
    await expectError(await call(PAT, "GET", "/api/session"), 403, "not_a_member");
    expect(await spacesSeenBy(RIA)).toEqual(["personal: owner", "Family: member"]);
    expect(errors).toEqual([]);
  });

  it("deletes a group once everyone else has left it", async () => {
    await expectDone(await removeMember(LIN, world.family, world.lin.id));
    await expectDone(await removeMember(SAM, world.family, world.kim.id));
    await expectError(await removeMember(SAM, world.family, world.sam.id), 409, "confirm_required");
    await expectDone(await removeMember(SAM, world.family, world.sam.id, { confirm: "Family" }));
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "Book club: owner"]);
    for (const table of scopedTables()) expect(rowsIn(table, world.family), table).toBe(0);
  });

  it("refuses the name while anyone else is in the group, and leaves without it", async () => {
    const before = dump();
    // The last owner, with others still in the group, cannot leave, name or no name.
    await expectError(await removeMember(SAM, world.family, world.sam.id, { confirm: "Family" }), 409, "conflict");
    expect(dump()).toEqual(before);
    // Anyone else leaves as before without a name, and an empty one counts as none.
    await expectDone(await removeMember(KIM, world.family, world.kim.id, { confirm: "  " }));
    expect(familyMembers()).toEqual([`${SAM} owner`, `${LIN} member`]);
    // A name sent asks to delete the group, which is not this person's alone: refused, even when it matches.
    const withLin = dump();
    for (const confirm of ["Family", "Not the name"]) {
      await expectError(await removeMember(LIN, world.family, world.lin.id, { confirm }), 409, "conflict");
    }
    expect(dump()).toEqual(withLin);
    // An owner removing the only other member leaves the group in place.
    await expectDone(await removeMember(SAM, world.family, world.lin.id, { confirm: "Family" }));
    expect(familyMembers()).toEqual([`${SAM} owner`]);
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "Family: owner", "Book club: owner"]);
  });

  it("does not turn a confirmed deletion into a plain leave when an owner has arrived meanwhile", async () => {
    const JO = "jo@example.com";
    await expectOutcome(await addMember(SAM, book, { email: JO, role: "owner" }), "invited");
    // Sam's screen still says Sam is alone and asks for the name; Jo signs in and joins as an owner.
    expect(await spacesSeenBy(JO)).toEqual(["personal: owner", "Book club: owner"]);
    const before = dump();
    await expectError(await removeMember(SAM, book, world.sam.id, { confirm: "Book club" }), 409, "conflict");
    // Nothing changed: the group, its data, and Sam in it.
    expect(dump()).toEqual(before);
    expect(await spacesSeenBy(SAM)).toEqual(["personal: owner", "Family: owner", "Book club: owner"]);
    // Leaving without a name is the plain leave Sam can now be offered: the group stays with Jo.
    await expectDone(await removeMember(SAM, book, world.sam.id));
    expect(await spacesSeenBy(JO)).toEqual(["personal: owner", "Book club: owner"]);
    expect(errors).toEqual([]);
  });

  it("never deletes a personal space", async () => {
    const before = dump();
    await expectError(await removeMember(SAM, world.samsSpace, world.sam.id), 409, "conflict");
    await expectError(await removeMember(SAM, world.samsSpace, world.sam.id, { confirm: "" }), 409, "conflict");
    expect(dump()).toEqual(before);
  });

  it("is refused to anyone outside the group, name or no name", async () => {
    const before = dump();
    await expectError(await removeMember(NOA, book, world.sam.id, { confirm: "Book club" }), 404, "not_found");
    await expectError(await removeMember(NOA, book, world.noa.id, { confirm: "Book club" }), 404, "not_found");
    await expectError(await removeMember(LIN, book, world.sam.id, { confirm: "Book club" }), 404, "not_found");
    expect(dump()).toEqual(before);
  });
});

describe("leaving a group whose Wealth holds what one logged", () => {
  let account: string;
  const entriesOf = (userId: string) =>
    (world.db.prepare("SELECT id FROM entries WHERE space_id = ? AND created_by = ? ORDER BY id").all(world.family, userId) as { id: string }[]).map(
      (row) => row.id,
    );
  const log = async (who: string, key: string) => {
    const response = await call(who, "POST", `/api/spaces/${world.family}/metrics/${account}/entries`, { key, day: "2026-01-01", value: 120_000 });
    expect(response.status).toBe(201);
  };

  beforeEach(async () => {
    // Family's joint account, which Lin and Kim see and log beside Sam, each with balances of their own.
    const created = await call(SAM, "POST", `/api/spaces/${world.family}/metrics`, {
      kind: "balance",
      name: "Joint account",
      currency: "USD",
      seenBy: "listed",
      people: [
        { userId: world.lin.id, mayLog: true },
        { userId: world.kim.id, mayLog: true },
      ],
    });
    expect(created.status).toBe(201);
    account = ((await created.json()) as { id: string }).id;
    await log(LIN, "lin-1");
    await log(LIN, "lin-2");
    await log(KIM, "kim-1");
    await log(SAM, "sam-1");
  });

  it("counts what each person wrote there, for the dialog that offers to take it", async () => {
    for (const [who, count] of [[LIN, 2], [KIM, 1], [SAM, 1]] as const) {
      expect(await (await call(who, "GET", `/api/spaces/${world.family}/my-entries`)).json()).toEqual({ count });
    }
    await expectError(await call(NOA, "GET", `/api/spaces/${world.family}/my-entries`), 404, "not_found");
    await expectError(await call(LIN, "GET", `/api/spaces/${world.linsSpace}/my-entries`), 409, "conflict");
  });

  it("takes Lin's entries in its Wealth with her when she ticks it, and nobody else's", async () => {
    const kims = entriesOf(world.kim.id);
    const sams = entriesOf(world.sam.id);
    await expectDone(await removeMember(LIN, world.family, world.lin.id, { deleteMyEntries: true }));
    expect(entriesOf(world.lin.id)).toEqual([]);
    expect([entriesOf(world.kim.id), entriesOf(world.sam.id)]).toEqual([kims, sams]);
    // Leaving took her off the account too; Kim stays named.
    expect(all(`SELECT user_id AS userId FROM metric_people WHERE space_id = '${world.family}'`)).toEqual([{ userId: world.kim.id }]);
    expect(errors).toEqual([]);
  });

  it("leaves them with the group without it, as a former member's, for whoever sees the account", async () => {
    const lins = entriesOf(world.lin.id);
    await expectDone(await removeMember(LIN, world.family, world.lin.id));
    expect(entriesOf(world.lin.id)).toEqual(lins);
    // Sam still reads them, written by someone no longer among the group's members.
    const read = await call(SAM, "GET", `/api/spaces/${world.family}/metrics/${account}/entries`);
    const { entries } = (await read.json()) as { entries: { id: string; createdBy: string }[] };
    expect(entries.filter((entry) => entry.createdBy === world.lin.id).map((entry) => entry.id).sort()).toEqual(lins);
    expect((await sessionOf(SAM)).spaces.find((space) => space.id === world.family)?.members.map((member) => member.id)).not.toContain(world.lin.id);
    // And Lin sees nothing of the group any more.
    await expectError(await call(LIN, "GET", `/api/spaces/${world.family}/metrics/${account}/entries`), 404, "not_found");
  });

  it("keeps what someone logged when an owner removes them, whatever the owner sends", async () => {
    const kims = entriesOf(world.kim.id);
    await expectDone(await removeMember(SAM, world.family, world.kim.id, { deleteMyEntries: true }));
    expect(entriesOf(world.kim.id)).toEqual(kims);
    expect(entriesOf(world.sam.id).length).toBe(1);
  });

  it("deletes nothing when leaving is refused", async () => {
    const before = all("SELECT id FROM entries ORDER BY id");
    // The last owner cannot leave while others are in the group, with or without the tick.
    await expectError(await removeMember(SAM, world.family, world.sam.id, { deleteMyEntries: true }), 409, "conflict");
    await expectError(await removeMember(LIN, world.family, world.lin.id, { deleteMyEntries: "yes" }), 400, "invalid_request");
    expect(all("SELECT id FROM entries ORDER BY id")).toEqual(before);
  });
});

describe("the people of a group, for its owners", () => {
  it("lists everyone in it with their address, the invitations, and how many metrics it holds", async () => {
    await addMember(SAM, world.family, { email: "pat@example.com", role: "owner" });
    const response = await peopleOf(SAM, world.family);
    expect(response.status).toBe(200);
    expect(spacePeopleSchema.strict().parse(await response.json())).toEqual({
      members: [
        { id: world.sam.id, name: world.sam.name, role: "owner", email: SAM },
        { id: world.lin.id, name: world.lin.name, role: "member", email: LIN },
        { id: world.kim.id, name: world.kim.name, role: "member", email: KIM },
      ],
      invitations: [{ email: "pat@example.com", role: "owner" }],
      metrics: 0,
    });

    // Its Wealth's metrics count, an archived one and one its owners alone see among them. What the deleted apps
    // left there is not counted: Money's was moved into Wealth, and GitHub Trending's does not come back to a group.
    const define = async (body: object) => ((await (await call(SAM, "POST", `/api/spaces/${world.family}/metrics`, body)).json()) as { id: string }).id;
    await define({ kind: "balance", name: "Joint account", currency: "USD" });
    const closed = await define({ kind: "balance", name: "Old savings", currency: "CNY", seenBy: "owners" });
    expect((await call(SAM, "PATCH", `/api/spaces/${world.family}/metrics/${closed}`, { archived: true })).status).toBe(200);
    hold(world.family, "m-famimoney1", "money", world.sam.id, "f1");
    hold(world.family, "trending", "trending", world.sam.id, "f4");
    expect(spacePeopleSchema.parse(await (await peopleOf(SAM, world.family)).json()).metrics).toBe(2);
  });

  it("is for any owner of the group, and refused to a member, anyone outside it, and a personal space", async () => {
    await changeMember(SAM, world.family, world.lin.id, { role: "owner" });
    expect((await peopleOf(LIN, world.family)).status).toBe(200);
    await expectError(await peopleOf(KIM, world.family), 403, "forbidden");
    await expectError(await peopleOf(NOA, world.family), 404, "not_found");
    await expectError(await peopleOf(SAM, "nowhere"), 404, "not_found");
    await expectError(await peopleOf(SAM, world.samsSpace), 409, "conflict");
    await expectError(await peopleOf(SAM, world.linsSpace), 404, "not_found");
    expect(errors).toEqual([]);
  });
});

describe("what a space holds of the deleted apps' data, in the session", () => {
  it("names GitHub Trending's to the person whose own space holds it, and Money's to nobody, since Wealth took it in", async () => {
    hold(world.family, "m-famimoney1", "money", world.sam.id, "f1", { removed: true });
    hold(world.family, "trending", "trending", world.sam.id, "f2");
    hold(world.linsSpace, "m-linsmoney1", "money", world.lin.id, "l1");
    hold(world.linsSpace, "m-linstrend1", "trending", world.lin.id, "l2");
    hold(world.kimsSpace, "trending", "trending", world.kim.id, "k1");
    const held = async (who: string) => (await sessionOf(who)).spaces.map((space) => [space.kind, space.held]);
    // A group's GitHub Trending, which does not come back, is never named; Money's rows, kept until migration 18, neither.
    expect(await held(SAM)).toEqual([
      ["personal", undefined],
      ["group", undefined],
    ]);
    expect(await held(LIN)).toEqual([
      ["personal", ["trending"]],
      ["group", undefined],
    ]);
    expect(await held(KIM)).toEqual([
      ["personal", ["trending"]],
      ["group", undefined],
    ]);
    expect(await held(NOA)).toEqual([["personal", undefined]]);
  });

  it("leaves a space out once it holds nothing", async () => {
    expect((await sessionOf(SAM)).spaces.every((space) => !("held" in space))).toBe(true);
  });
});

describe("taking an invitation back", () => {
  const PAT = "pat@example.com";

  it("is for the group's owners, and stops the person getting in when it was their only one", async () => {
    await addMember(SAM, world.family, { email: PAT });
    await expectError(await withdraw(LIN, world.family, PAT), 403, "forbidden");
    await expectError(await withdraw(NOA, world.family, PAT), 404, "not_found");
    await expectDone(await withdraw(SAM, world.family, " Pat@Example.com "));
    expect(spaceInvitations()).toEqual([]);
    expect(hasInvitation(world.db, PAT)).toBe(false);
    await expectError(await call(PAT, "GET", "/api/session"), 403, "not_a_member");
  });

  it("leaves the person's invitations to other groups, and with them their way in", async () => {
    const book = (await (await createGroup(SAM, { name: "Book club" })).json()) as { id: string };
    await addMember(SAM, world.family, { email: PAT });
    await addMember(SAM, book.id, { email: PAT });
    await expectDone(await withdraw(SAM, world.family, PAT));
    expect(hasInvitation(world.db, PAT)).toBe(true);
    expect(await spacesSeenBy(PAT)).toEqual(["personal: owner", "Book club: member"]);
  });

  it("answers 404 for an address the group has not invited", async () => {
    await expectError(await withdraw(SAM, world.family, PAT), 404, "not_found");
    await expectError(await withdraw(SAM, world.family, "not an address"), 404, "not_found");
    await expectError(await withdraw(SAM, world.samsSpace, PAT), 409, "conflict");
    await expectError(await call(SAM, "DELETE", `/api/spaces/${world.family}/invitations`, {}), 400, "invalid_request");
  });
});

it("logs nothing for the requests it turns down", async () => {
  await createGroup(LIN, { name: "Mine" });
  await addMember(KIM, world.family, { email: NOA });
  await changeMember(SAM, world.family, world.sam.id, { role: "member" });
  await removeMember(SAM, world.family, world.sam.id);
  const book = ((await (await createGroup(SAM, { name: "Book club" })).json()) as { id: string }).id;
  await removeMember(SAM, book, world.sam.id, { confirm: "Family" });
  await withdraw(SAM, world.family, "pat@example.com");
  expect(errors).toEqual([]);
});
