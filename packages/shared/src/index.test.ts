import { describe, expect, expectTypeOf, it } from "vitest";
import {
  API_ERROR_CODES,
  addMemberRequestSchema,
  addMemberResponseSchema,
  apiErrorSchema,
  assistantLevelRequestSchema,
  chatEntrySchema,
  chatEventSchema,
  chatRequestSchema,
  chatSchema,
  createMetricRequestSchema,
  createSpaceRequestSchema,
  currencyOf,
  dayValuesQuerySchema,
  dayValuesSchema,
  deleteMetricRequestSchema,
  entryListQuerySchema,
  entryPatchSchema,
  entrySchema,
  KINDS,
  METRIC_KINDS,
  metricPatchSchema,
  metricSchema,
  newEntryRequestSchema,
  WEALTH_KINDS,
  leaveGroupRequestSchema,
  memberPatchSchema,
  preferencesPatchSchema,
  sessionSchema,
  spacePatchSchema,
  spacePeopleSchema,
  spaceSchema,
  timeZoneOf,
  userSchema,
  withdrawInvitationRequestSchema,
  type Json,
  type Session,
} from "./index";

const accepts = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

const space: Session["spaces"][number] = {
  id: "space-1",
  kind: "group",
  name: "Family",
  role: "member",
  assistant: "none",
  members: [
    { id: "user-1", name: "Sam Example", role: "owner" },
    { id: "user-2", name: "Lin Example", role: "member" },
  ],
};

const session: Session = {
  user: {
    id: "user-2",
    email: "lin@example.com",
    name: "Lin Example",
    locale: "zh",
    theme: "system",
    timeZone: "Asia/Shanghai",
    units: "metric",
    jin: true,
    currency: null,
  },
  spaces: [space],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "a1b2c3d",
};

const without = <T extends object>(value: T, key: keyof T) => {
  const copy = { ...value };
  delete copy[key];
  return copy;
};

describe("the session", () => {
  it("accepts a full session and returns it unchanged", () => {
    expect(sessionSchema.parse(session)).toEqual(session);
  });

  it.each(["canCreateGroups", "canInvitePeople", "spaces"] as const)(
    "needs %s",
    (key) => {
      expect(accepts(sessionSchema, without(session, key))).toBe(false);
    },
  );

  it.each(["timeZone", "units", "jin", "currency"] as const)("needs the person's %s", (key) => {
    expect(accepts(userSchema, without(session.user, key))).toBe(false);
  });

  it("gives the person's zone, units and currency, the zone and the currency null until they are set", () => {
    const unset = { ...session.user, timeZone: null, currency: null };
    expect(userSchema.parse(unset)).toEqual(unset);
    expect(userSchema.parse({ ...session.user, units: "us", jin: false, currency: "USD" })).toMatchObject({ units: "us", jin: false, currency: "USD" });
    for (const wrong of [{ units: "imperial" }, { jin: 1 }, { currency: "EUR" }, { currency: "usd" }, { timeZone: 8 }]) {
      expect(accepts(userSchema, { ...session.user, ...wrong }), JSON.stringify(wrong)).toBe(false);
    }
  });

  it("names no apps, nor a right to add them: Hearth has none, and what an older server sent is dropped", () => {
    const parsed = sessionSchema.parse({ ...session, apps: [], spaces: [{ ...space, canAddApps: false }] });
    expect(parsed).toEqual(session);
  });

  it.each(["members", "role", "assistant"] as const)("needs %s on every space", (key) => {
    expect(accepts(spaceSchema, without(space, key))).toBe(false);
  });

  it("gives each member a role, and lets a space have several owners", () => {
    const twoOwners = { ...space, members: space.members.map((m) => ({ ...m, role: "owner" })) };
    expect(accepts(spaceSchema, twoOwners)).toBe(true);
    expect(accepts(spaceSchema, { ...space, members: [{ id: "user-1", name: "Sam Example" }] })).toBe(false);
    expect(accepts(spaceSchema, { ...space, members: [{ id: "user-1", name: "Sam", role: "guest" }] })).toBe(false);
  });

  it("tells a group's owners how many invitations wait, as a whole number", () => {
    expect(accepts(spaceSchema, { ...space, pendingInvitations: 2 })).toBe(true);
    expect(accepts(spaceSchema, { ...space, pendingInvitations: 0 })).toBe(true);
    expect(accepts(spaceSchema, { ...space, pendingInvitations: -1 })).toBe(false);
    expect(accepts(spaceSchema, { ...space, pendingInvitations: 1.5 })).toBe(false);
  });

  it("says what a space holds of the deleted apps' data, kept for what brings it back", () => {
    for (const held of [["money"], ["trending"], ["money", "trending"]]) {
      expect(spaceSchema.parse({ ...space, held })).toEqual({ ...space, held });
    }
    expect(accepts(spaceSchema, { ...space, held: ["ideas"] })).toBe(false);
    expect(accepts(spaceSchema, { ...space, held: "money" })).toBe(false);
  });

  it("drops what it does not name, such as a member's email address", () => {
    const parsed = spaceSchema.parse({
      ...space,
      members: [{ id: "user-1", name: "Sam Example", role: "owner", email: "sam@example.com" }],
    });
    expect(parsed.members[0]).toEqual({ id: "user-1", name: "Sam Example", role: "owner" });
  });
});

describe("error codes", () => {
  it("include forbidden, conflict and confirm_required", () => {
    expect(API_ERROR_CODES).toEqual(
      expect.arrayContaining([
        "unauthenticated",
        "not_a_member",
        "forbidden",
        "invalid_request",
        "not_found",
        "conflict",
        "confirm_required",
        "internal",
      ]),
    );
    expect(API_ERROR_CODES).toHaveLength(8);
    for (const code of ["forbidden", "conflict", "confirm_required"]) {
      expect(accepts(apiErrorSchema, { error: { code, message: "Sample failure" } })).toBe(true);
    }
    expect(accepts(apiErrorSchema, { error: { code: "teapot", message: "Sample failure" } })).toBe(false);
  });

  it("may say where in the request a refusal is, for a page to word it", () => {
    const refusal = { error: { code: "invalid_request", message: "day: A day is at most one day after the writer's today.", place: "day" } };
    expect(apiErrorSchema.parse(refusal)).toEqual(refusal);
    expect(accepts(apiErrorSchema, { error: { code: "conflict", message: "Sample failure", place: 3 } })).toBe(false);
  });
});

describe("request bodies", () => {
  it("refuse a property they do not know", () => {
    const cases: [{ safeParse(value: unknown): { success: boolean } }, object][] = [
      [createSpaceRequestSchema, { name: "Family" }],
      [spacePatchSchema, { name: "Family" }],
      [addMemberRequestSchema, { email: "lin@example.com" }],
      [memberPatchSchema, { role: "owner" }],
      [withdrawInvitationRequestSchema, { email: "kim@example.com" }],
      [leaveGroupRequestSchema, { confirm: "Family" }],
      [assistantLevelRequestSchema, { level: "view" }],
    ];
    for (const [schema, body] of cases) {
      expect(accepts(schema, body), JSON.stringify(body)).toBe(true);
      expect(accepts(schema, { ...body, spaceId: "space-9" }), JSON.stringify(body)).toBe(false);
    }
  });

  it("trim a group's name and refuse an empty or overlong one", () => {
    expect(createSpaceRequestSchema.parse({ name: "  Family  " })).toEqual({ name: "Family" });
    expect(accepts(createSpaceRequestSchema, { name: "   " })).toBe(false);
    expect(accepts(createSpaceRequestSchema, {})).toBe(false);
    expect(accepts(createSpaceRequestSchema, { name: "x".repeat(81) })).toBe(false);
    expect(spacePatchSchema.parse({ name: " Team " })).toEqual({ name: "Team" });
    expect(accepts(spacePatchSchema, { name: "" })).toBe(false);
  });

  it("add a member by address, as a member or an owner, and nothing more", () => {
    expect(addMemberRequestSchema.parse({ email: " lin@example.com " })).toEqual({ email: "lin@example.com" });
    expect(accepts(addMemberRequestSchema, { email: "lin@example.com", role: "owner" })).toBe(true);
    // The right to add apps went with the apps.
    expect(accepts(addMemberRequestSchema, { email: "lin@example.com", role: "owner", canAddApps: true })).toBe(false);
    expect(accepts(addMemberRequestSchema, { email: "lin@example.com", role: "admin" })).toBe(false);
    expect(accepts(addMemberRequestSchema, { email: "" })).toBe(false);
    expect(accepts(addMemberRequestSchema, { role: "member" })).toBe(false);
    expect(accepts(addMemberResponseSchema, { outcome: "invited" })).toBe(true);
    expect(accepts(addMemberResponseSchema, { outcome: "ignored" })).toBe(false);
  });

  it("take back an invitation by address", () => {
    expect(withdrawInvitationRequestSchema.parse({ email: " kim@example.com " })).toEqual({ email: "kim@example.com" });
    expect(accepts(withdrawInvitationRequestSchema, { email: "" })).toBe(false);
    expect(accepts(withdrawInvitationRequestSchema, {})).toBe(false);
  });

  it("leave a group with or without its name to confirm", () => {
    expect(leaveGroupRequestSchema.parse({})).toEqual({});
    // Kept as typed: the server compares it trimmed with the group's name.
    expect(leaveGroupRequestSchema.parse({ confirm: " Family " })).toEqual({ confirm: " Family " });
    expect(accepts(leaveGroupRequestSchema, { confirm: "x".repeat(200) })).toBe(true);
    expect(accepts(leaveGroupRequestSchema, { confirm: "x".repeat(201) })).toBe(false);
    expect(accepts(leaveGroupRequestSchema, { confirm: 1 })).toBe(false);
  });

  it("change a member's role, and nothing else: the right to add apps went with the apps", () => {
    expect(accepts(memberPatchSchema, { role: "owner" })).toBe(true);
    expect(accepts(memberPatchSchema, {})).toBe(true);
    expect(accepts(memberPatchSchema, { role: "guest" })).toBe(false);
    expect(accepts(memberPatchSchema, { canAddApps: false })).toBe(false);
    expect(accepts(memberPatchSchema, { role: "owner", canAddApps: false })).toBe(false);
  });

  it("set what an assistant may do in a space", () => {
    for (const level of ["none", "view", "edit"]) {
      expect(assistantLevelRequestSchema.parse({ level })).toEqual({ level });
    }
    for (const body of [{}, { level: "admin" }, { level: null }, { level: true }]) {
      expect(accepts(assistantLevelRequestSchema, body), JSON.stringify(body)).toBe(false);
    }
  });
});

describe("a person's own preferences (PATCH /api/me)", () => {
  it("takes any of them, alone or together, and nothing is a change of nothing", () => {
    const all = { name: "Lin", locale: "zh", theme: "dark", timeZone: "Asia/Shanghai", units: "us", jin: true, currency: "CNY" };
    expect(preferencesPatchSchema.parse(all)).toEqual(all);
    for (const [key, value] of Object.entries(all)) {
      expect(preferencesPatchSchema.parse({ [key]: value }), key).toEqual({ [key]: value });
    }
    expect(preferencesPatchSchema.parse({})).toEqual({});
  });

  it.each(["Asia/Shanghai", "America/Los_Angeles", "America/Argentina/Buenos_Aires", "America/Port-au-Prince", "Etc/GMT+8", "UTC"])(
    "takes the zone %s by its name",
    (timeZone) => {
      expect(preferencesPatchSchema.parse({ timeZone })).toEqual({ timeZone });
    },
  );

  it.each([
    ["an offset", "+08:00"],
    ["nothing", ""],
    ["a space around it", " Asia/Shanghai"],
    ["a space inside it", "Asia/Shang hai"],
    ["a name too long", `Asia/${"x".repeat(60)}`],
    ["null, which would unset it", null],
    ["a number", 8],
  ])("refuses as a zone %s", (_label, timeZone) => {
    expect(accepts(preferencesPatchSchema, { timeZone })).toBe(false);
  });

  it("takes metric or US units, jin as a switch, and dollars or yuan", () => {
    for (const units of ["metric", "us"]) expect(accepts(preferencesPatchSchema, { units }), units).toBe(true);
    for (const currency of ["USD", "CNY"]) expect(accepts(preferencesPatchSchema, { currency }), currency).toBe(true);
    for (const wrong of [{ units: "imperial" }, { units: "US" }, { jin: 1 }, { jin: "true" }, { currency: "EUR" }, { currency: "cny" }, { currency: null }]) {
      expect(accepts(preferencesPatchSchema, wrong), JSON.stringify(wrong)).toBe(false);
    }
  });
});

describe("what follows from a person's preferences", () => {
  it("dates their days in UTC until their zone is set", () => {
    expect(timeZoneOf({ timeZone: null })).toBe("UTC");
    expect(timeZoneOf({ timeZone: "Asia/Shanghai" })).toBe("Asia/Shanghai");
  });

  it("shows their totals in yuan in Chinese and in dollars in English, until they choose", () => {
    expect(currencyOf({ currency: null, locale: "zh" })).toBe("CNY");
    expect(currencyOf({ currency: null, locale: "en" })).toBe("USD");
    expect(currencyOf({ currency: "USD", locale: "zh" })).toBe("USD");
    expect(currencyOf({ currency: "CNY", locale: "en" })).toBe("CNY");
  });
});

describe("the chat", () => {
  it("takes one new message, trimmed, in a conversation or a new one, and no history", () => {
    expect(chatRequestSchema.parse({ spaceId: "space-1", message: "  Hello  " })).toEqual({ spaceId: "space-1", message: "Hello" });
    expect(accepts(chatRequestSchema, { spaceId: "space-1", chatId: "chat-1", message: "Hello" })).toBe(true);
    expect(accepts(chatRequestSchema, { spaceId: "space-1", message: "   " })).toBe(false);
    expect(accepts(chatRequestSchema, { spaceId: "space-1", message: "x".repeat(20_001) })).toBe(false);
    expect(accepts(chatRequestSchema, { spaceId: "space-1", chatId: "", message: "Hello" })).toBe(false);
    expect(accepts(chatRequestSchema, { spaceId: "space-1", message: "Hello", messages: [{ role: "user", content: "Hello" }] })).toBe(false);
  });

  it("keeps each kind of entry, and only what that kind holds", () => {
    const entries = [
      { kind: "user", text: "Plan the week" },
      { kind: "model", text: "Here is a plan." },
      { kind: "failure", failure: "model_failed", detail: "Cut off." },
    ];
    const chat = { chat: { id: "chat-1", title: "Plan the week", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }, entries };
    expect(chatSchema.parse(chat)).toEqual(chat);
    expect(accepts(chatEntrySchema, { kind: "assistant", text: "Hi" })).toBe(false);
    expect(accepts(chatEntrySchema, { kind: "failure", failure: "network", detail: "" })).toBe(false);
  });

  it("keeps no change made in an app, nor sends one: the chat only talks", () => {
    const change = { action: "row_added", appId: "app-1", appName: "List" };
    expect(accepts(chatEntrySchema, { kind: "action", ...change })).toBe(false);
    expect(accepts(chatEventSchema, { type: "action", ...change })).toBe(false);
  });

  it("names a new conversation in the first event", () => {
    expect(chatEventSchema.parse({ type: "chat", chatId: "chat-1", title: "Make a list" })).toEqual({ type: "chat", chatId: "chat-1", title: "Make a list" });
    expect(accepts(chatEventSchema, { type: "chat", title: "Make a list" })).toBe(false);
  });
});

describe("what the owners of a group see", () => {
  const people = {
    members: [
      { id: "user-1", name: "Sam Example", role: "owner", email: "sam@example.com" },
      { id: "user-2", name: "Lin Example", role: "member", email: "lin@example.com" },
    ],
    invitations: [{ email: "kim@example.com", role: "member" }],
    held: 3,
  };

  it("lists members with their addresses, people still to arrive, and how much of Money's it holds", () => {
    expect(spacePeopleSchema.parse(people)).toEqual(people);
    expect(spacePeopleSchema.parse({ ...people, held: 0 })).toEqual({ ...people, held: 0 });
  });

  it("refuses a negative or fractional count of what it holds, and a list without it", () => {
    expect(accepts(spacePeopleSchema, { ...people, held: -1 })).toBe(false);
    expect(accepts(spacePeopleSchema, { ...people, held: 1.5 })).toBe(false);
    expect(accepts(spacePeopleSchema, without(people, "held"))).toBe(false);
  });
});

describe("numbers", () => {
  const metric = {
    id: "k-3f9x2q7ab4",
    kind: "sleep",
    name: null,
    unit: null,
    daily: "sum",
    better: "higher",
    target: 450,
    targetPer: "day",
    color: "purple",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2026-12-01T04:00:00.000Z",
    updatedAt: "2026-12-01T04:00:00.000Z",
  };
  const entry = {
    id: "e-7k2m9p4q1x",
    metricId: "k-3f9x2q7ab4",
    day: "2026-12-01",
    at: "2026-12-01T07:05:00+08:00",
    value: 390,
    tag: null,
    note: "Woke at six",
    source: "hand",
    createdBy: "user-2",
    createdAt: "2026-12-01T04:00:00.000Z",
    updatedAt: "2026-12-01T04:00:00.000Z",
  };

  it("give every kind its rules: a stored unit and a way to add up a day but for one's own, a range, and Wealth's three among them", () => {
    expect(Object.keys(KINDS).sort()).toEqual([...METRIC_KINDS].sort());
    for (const kind of METRIC_KINDS) {
      const rules = KINDS[kind];
      expect(rules.min, kind).toBeLessThan(rules.max);
      expect(rules.stored === null, kind).toBe(kind === "own");
      expect(rules.daily === null, kind).toBe(kind === "own");
    }
    expect(WEALTH_KINDS.every((kind) => KINDS[kind].stored === "cents" && KINDS[kind].whole)).toBe(true);
    expect([KINDS.weight.daily, KINDS.mood.daily, KINDS.sleep.daily, KINDS.resting_heart_rate.better]).toEqual(["last", "mean", "sum", "lower"]);
  });

  it("read a metric and an entry as the server answers them", () => {
    expect(metricSchema.parse(metric)).toEqual(metric);
    expect(entrySchema.parse(entry)).toEqual(entry);
    expect(accepts(metricSchema, { ...metric, kind: "temperature" })).toBe(false);
    expect(accepts(metricSchema, { ...metric, color: "red" })).toBe(false);
  });

  it("define a metric by its kind alone, or with the person's choices, and nothing more", () => {
    expect(createMetricRequestSchema.parse({ kind: "steps" })).toEqual({ kind: "steps" });
    expect(createMetricRequestSchema.parse({ kind: "own", name: "  Cups of tea ", unit: " cups ", daily: "sum", target: 8 })).toEqual({
      kind: "own",
      name: "Cups of tea",
      unit: "cups",
      daily: "sum",
      target: 8,
    });
    for (const body of [
      {},
      { kind: "steps", seenBy: "owners" },
      { kind: "steps", name: "" },
      { kind: "steps", target: -1 },
      { kind: "steps", color: "red" },
      // SQLite's length() stops at a NUL character, which the database would then measure wrong.
      { kind: "own", name: "\u0000" },
      { kind: "own", name: "Tea", unit: "c\u0000ups" },
    ]) {
      expect(accepts(createMetricRequestSchema, body), JSON.stringify(body)).toBe(false);
    }
  });

  it("change a metric's name, target, colour, level, place or archive, never its kind or its way of adding up a day", () => {
    expect(metricPatchSchema.parse({})).toEqual({});
    expect(metricPatchSchema.parse({ name: null, target: null, archived: true })).toEqual({ name: null, target: null, archived: true });
    for (const body of [{ kind: "steps" }, { daily: "mean" }, { unit: "h" }, { position: -1 }, { name: "Night\u0000" }]) {
      expect(accepts(metricPatchSchema, body), JSON.stringify(body)).toBe(false);
    }
    expect(deleteMetricRequestSchema.parse({})).toEqual({});
    expect(accepts(deleteMetricRequestSchema, { confirm: "Night", also: 1 })).toBe(false);
  });

  it("log on a day that exists, with a time only with its offset, and a key the device made", () => {
    const log = { key: "device-1", day: "2026-12-01", value: 390 };
    expect(newEntryRequestSchema.parse({ ...log, tag: " Nap ", note: "  " })).toEqual({ ...log, tag: "Nap", note: "" });
    expect(accepts(newEntryRequestSchema, { ...log, at: "2026-12-01T07:05:00+08:00" })).toBe(true);
    expect(accepts(newEntryRequestSchema, { ...log, at: "2026-12-01T23:05:00Z" })).toBe(true);
    for (const change of [
      { day: "2026-02-30" },
      { day: "2026-12-1" },
      { at: "2026-12-01T07:05:00" },
      { key: "" },
      { key: "x".repeat(101) },
      { value: "390" },
      { currency: "USD" },
      { key: "\u0000" },
      { tag: "\u0000Nap" },
      { note: "Woke\u0000" },
    ]) {
      expect(accepts(newEntryRequestSchema, { ...log, ...change }), JSON.stringify(change)).toBe(false);
    }
    expect(entryPatchSchema.parse({ at: null, tag: null, note: null })).toEqual({ at: null, tag: null, note: null });
    expect(accepts(entryPatchSchema, { metricId: "k-other00001" })).toBe(false);
    expect(accepts(entryPatchSchema, { tag: "Nap\u0000" })).toBe(false);
    expect(accepts(entryPatchSchema, { note: "\u0000" })).toBe(false);
  });

  it("read entries and day values between days that exist, by day, week or month", () => {
    expect(entryListQuerySchema.parse({})).toEqual({});
    expect(dayValuesQuerySchema.parse({ from: "2026-11-01", to: "2026-11-30", by: "week" })).toEqual({ from: "2026-11-01", to: "2026-11-30", by: "week" });
    for (const query of [{ from: "2026-11-01" }, { from: "2026-11-01", to: "2026-11-31" }, { from: "2026-11-01", to: "2026-11-30", by: "year" }]) {
      expect(accepts(dayValuesQuerySchema, query), JSON.stringify(query)).toBe(false);
    }
    const values = {
      by: "week",
      from: "2026-11-30",
      to: "2026-12-06",
      periods: [{ start: "2026-11-30", value: 3150, mean: 450, days: 7, met: null, daysMet: 5 }],
    };
    expect(dayValuesSchema.parse(values)).toEqual(values);
    expect(accepts(dayValuesSchema, { ...values, periods: [{ ...values.periods[0], days: -1 }] })).toBe(false);
  });
});

describe("Json", () => {
  it("holds what JSON holds, and nothing it would lose on the way", () => {
    const row = { id: "row-1", name: "Sample item", done: false, tags: ["a"], note: null, count: 2 };
    expectTypeOf(row).toExtend<Json>();
    expectTypeOf<readonly string[]>().toExtend<Json>();
    expectTypeOf<{ left: string | undefined }>().toExtend<Json>();
    expectTypeOf<Date>().not.toExtend<Json>();
    expectTypeOf<undefined>().not.toExtend<Json>();
    expectTypeOf<() => void>().not.toExtend<Json>();
    expect(JSON.parse(JSON.stringify(row))).toEqual(row);
  });
});
