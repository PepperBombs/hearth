import { describe, expect, expectTypeOf, it } from "vitest";
import {
  API_ERROR_CODES,
  GITHUB_FULL_NAME,
  GITHUB_LANGUAGES,
  githubHideRequestSchema,
  githubPrefsPatchSchema,
  githubRunRequestSchema,
  githubSchema,
  githubSettingsRequestSchema,
  addMemberRequestSchema,
  addMemberResponseSchema,
  apiErrorSchema,
  assistantLevelRequestSchema,
  chatEntrySchema,
  chatEventSchema,
  NUMBER_ACTIONS,
  numberActionSchema,
  type NumberAction,
  chatRequestSchema,
  chatSchema,
  createMetricRequestSchema,
  createSpaceRequestSchema,
  currencyOf,
  dayValuesQuerySchema,
  dayValuesSchema,
  deleteMetricRequestSchema,
  deleteNumbersRequestSchema,
  entryListQuerySchema,
  entryPatchSchema,
  entrySchema,
  KINDS,
  METRIC_KINDS,
  metricPatchSchema,
  metricSchema,
  newEntryRequestSchema,
  WEALTH_KINDS,
  balancesOnDaySchema,
  balancesQuerySchema,
  balancesRequestSchema,
  budgetCategorySchema,
  budgetRequestSchema,
  INCOME_CATEGORIES,
  SPENDING_CATEGORIES,
  leaveGroupRequestSchema,
  isLeaderboardKind,
  LEADERBOARD_KINDS,
  LEADERBOARD_PERIODS,
  leaderboardConfirmRequestSchema,
  leaderboardPlaceRequestSchema,
  leaderboardQuerySchema,
  leaderboardSchema,
  myLeaderboardsSchema,
  MAX_REST_DAYS,
  MAX_REST_RUNS,
  myEntriesSchema,
  newRestDaysRequestSchema,
  NUMBERS_CSV_COLUMNS,
  numbersCsvName,
  REST_REASONS,
  restDayListSchema,
  todaySchema,
  rateRequestSchema,
  wealthQuerySchema,
  wealthSchema,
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
    leaderboardsHidden: false,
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

  it.each(["timeZone", "units", "jin", "currency", "leaderboardsHidden"] as const)("needs the person's %s", (key) => {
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

  it("says whether the person is hidden from every leaderboard, as a switch", () => {
    expect(userSchema.parse({ ...session.user, leaderboardsHidden: true }).leaderboardsHidden).toBe(true);
    for (const wrong of [1, "true", null]) expect(accepts(userSchema, { ...session.user, leaderboardsHidden: wrong }), String(wrong)).toBe(false);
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

  it("names nothing held of the deleted apps' data, since Money and GitHub Trending came back: an older server's word for it is dropped", () => {
    expect(spaceSchema.parse({ ...space, held: ["trending"] })).toEqual(space);
    expect(spaceSchema.parse({ ...space, held: ["trending"] })).not.toHaveProperty("held");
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
      [leaveGroupRequestSchema, { deleteMyEntries: true }],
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

  it("leave a group taking one's entries in its Wealth, or leaving them with it", () => {
    expect(leaveGroupRequestSchema.parse({ deleteMyEntries: true })).toEqual({ deleteMyEntries: true });
    expect(leaveGroupRequestSchema.parse({ deleteMyEntries: false })).toEqual({ deleteMyEntries: false });
    expect(leaveGroupRequestSchema.parse({ confirm: "Family", deleteMyEntries: true })).toEqual({ confirm: "Family", deleteMyEntries: true });
    for (const value of ["yes", 1, null]) {
      expect(accepts(leaveGroupRequestSchema, { deleteMyEntries: value }), JSON.stringify(value)).toBe(false);
    }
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
    const all = { name: "Lin", locale: "zh", theme: "dark", timeZone: "Asia/Shanghai", units: "us", jin: true, currency: "CNY", leaderboardsHidden: true };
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

  it("hides the person from every leaderboard, or shows them again, by a switch", () => {
    for (const leaderboardsHidden of [true, false]) expect(preferencesPatchSchema.parse({ leaderboardsHidden })).toEqual({ leaderboardsHidden });
    for (const wrong of [1, "true", null]) expect(accepts(preferencesPatchSchema, { leaderboardsHidden: wrong }), String(wrong)).toBe(false);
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

  it("keeps no change made in an app, nor sends one: the apps are gone", () => {
    const change = { action: "row_added", appId: "app-1", appName: "List" };
    expect(accepts(chatEntrySchema, { kind: "action", ...change })).toBe(false);
    expect(accepts(chatEventSchema, { type: "action", ...change })).toBe(false);
  });

  it("keeps and sends what the model did with numbers, each action with what it names, and no other", () => {
    const sleep = { metricId: "k-3f9x2q7ab4", metricName: null, metricKind: "sleep" };
    const actions = [
      { action: "metric_added", metricId: "k-water00001", metricName: "Water", metricKind: "own", unit: "glasses" },
      { action: "number_logged", ...sleep, unit: null, currency: null, entryId: "e-0000000001", day: "2026-12-01", value: 450, at: "2026-11-30T23:05:00.000Z" },
      {
        action: "number_changed",
        ...sleep,
        unit: null,
        currency: null,
        entryId: "e-0000000001",
        day: "2026-12-01",
        value: 390,
        note: null,
        previousDay: "2026-12-01",
        previous: 450,
        previousNote: null,
        at: "2026-11-30T23:06:00.000Z",
      },
      {
        action: "numbers_read",
        metrics: [sleep, { metricId: "k-steps00001", metricName: "Steps", metricKind: "steps" }],
        from: "2026-11-23",
        to: "2026-11-29",
        by: "day",
      },
    ];
    expect(new Set(actions.map((action) => action.action))).toEqual(new Set(NUMBER_ACTIONS));
    for (const action of actions) {
      expect(chatEntrySchema.parse({ kind: "action", ...action })).toEqual({ kind: "action", ...action });
      expect(chatEventSchema.parse({ type: "action", ...action })).toEqual({ type: "action", ...action });
      // Each holds what it names: without its metric, or as another action, it is refused.
      const unnamed = Object.fromEntries(Object.entries(action).filter(([field]) => field !== "metricId"));
      if ("metricId" in action) expect(accepts(chatEntrySchema, { kind: "action", ...unnamed })).toBe(false);
    }
    expect(accepts(chatEntrySchema, { kind: "action", ...actions[1], action: "numbers_read" })).toBe(false);
    expect(accepts(chatEntrySchema, { kind: "action", ...actions[1], action: "number_deleted" })).toBe(false);
    expect(accepts(chatEventSchema, { type: "action", ...actions[3], by: "year" })).toBe(false);
    // An entry is no event, and an event no entry.
    expect(accepts(chatEntrySchema, { type: "action", ...actions[0] })).toBe(false);
    expect(accepts(chatEventSchema, { kind: "action", ...actions[0] })).toBe(false);
    expectTypeOf<NumberAction["action"]>().toEqualTypeOf<(typeof NUMBER_ACTIONS)[number]>();
    expect(numberActionSchema.parse(actions[2])).toEqual(actions[2]);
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
    metrics: 3,
  };

  it("lists members with their addresses, people still to arrive, and how many metrics it holds", () => {
    expect(spacePeopleSchema.parse(people)).toEqual(people);
    expect(spacePeopleSchema.parse({ ...people, metrics: 0 })).toEqual({ ...people, metrics: 0 });
    // Money's data, held until Wealth came, is counted no more: it is the group's metrics now.
    expect(spacePeopleSchema.strict().safeParse({ ...people, held: 3 }).success).toBe(false);
  });

  it("refuses a negative or fractional count of its metrics, and a list without it", () => {
    expect(accepts(spacePeopleSchema, { ...people, metrics: -1 })).toBe(false);
    expect(accepts(spacePeopleSchema, { ...people, metrics: 1.5 })).toBe(false);
    expect(accepts(spacePeopleSchema, without(people, "metrics"))).toBe(false);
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
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
  };
  const entry = {
    id: "e-7k2m9p4q1x",
    metricId: "k-3f9x2q7ab4",
    day: "2026-12-01",
    at: "2026-12-01T07:05:00+08:00",
    value: 390,
    currency: null,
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

  it("read a group's account with its currency, type, who sees it and who logs it", () => {
    const account = {
      ...metric,
      kind: "balance",
      name: "Sample savings",
      daily: "last",
      currency: "CNY",
      account: "savings",
      seenBy: "listed",
      loggers: "owners",
      people: [{ userId: "user-2", mayLog: true }],
    };
    expect(metricSchema.parse(account)).toEqual(account);
    for (const change of [{ currency: "EUR" }, { account: "wallet" }, { seenBy: "everyone" }, { loggers: "listed" }, { people: [{ userId: "user-2" }] }]) {
      expect(accepts(metricSchema, { ...account, ...change }), JSON.stringify(change)).toBe(false);
    }
    for (const key of ["currency", "account", "seenBy", "loggers", "people"] as const) {
      expect(accepts(metricSchema, without(account, key)), key).toBe(false);
    }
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
      { kind: "steps", via: "space-family" },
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

  it("define an account with its currency and type, and in a group who sees it and who logs it", () => {
    const account = { kind: "balance", name: " Sample savings ", currency: "CNY", account: "savings" };
    expect(createMetricRequestSchema.parse(account)).toEqual({ ...account, name: "Sample savings" });
    const shared = { ...account, seenBy: "listed", loggers: "owners", people: [{ userId: "user-2", mayLog: true }, { userId: "user-3", mayLog: false }] };
    expect(createMetricRequestSchema.parse(shared)).toEqual({ ...shared, name: "Sample savings" });
    for (const change of [
      { currency: "EUR" },
      { account: "wallet" },
      { seenBy: "everyone" },
      { loggers: "listed" },
      { people: [{ userId: "user-2" }] },
      { people: [{ userId: "user-2", mayLog: true }, { userId: "user-2", mayLog: false }] },
      { people: [{ userId: "", mayLog: true }] },
      { people: [{ userId: "user-2", mayLog: true, role: "owner" }] },
    ]) {
      expect(accepts(createMetricRequestSchema, { ...shared, ...change }), JSON.stringify(change)).toBe(false);
    }
  });

  it("change a metric's name, target, colour, level, place, archive, an account's type and who sees and logs it, never its kind, currency or way of adding up a day", () => {
    expect(metricPatchSchema.parse({})).toEqual({});
    expect(metricPatchSchema.parse({ name: null, target: null, archived: true })).toEqual({ name: null, target: null, archived: true });
    const audience = { account: "loan", seenBy: "owners", loggers: "owners", people: [] };
    expect(metricPatchSchema.parse(audience)).toEqual(audience);
    for (const body of [{ kind: "steps" }, { daily: "mean" }, { unit: "h" }, { position: -1 }, { name: "Night\u0000" }, { currency: "CNY" }, { seenBy: null }]) {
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
    // Spending and Income keep each entry's currency, dollars or yuan.
    expect(newEntryRequestSchema.parse({ ...log, currency: "CNY", tag: "food" })).toEqual({ ...log, currency: "CNY", tag: "food" });
    for (const change of [
      { day: "2026-02-30" },
      { day: "2026-12-1" },
      { at: "2026-12-01T07:05:00" },
      { key: "" },
      { key: "x".repeat(101) },
      { value: "390" },
      { currency: "EUR" },
      { currency: null },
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
      summary: { average: 450, days: 7, daysMet: 5 },
      streak: { per: "day", current: 9, best: 12 },
    };
    expect(dayValuesSchema.parse(values)).toEqual(values);
    expect(accepts(dayValuesSchema, { ...values, periods: [{ ...values.periods[0], days: -1 }] })).toBe(false);
    // Streaks and the days added up whole came with step 10, by the target's period.
    for (const key of ["summary", "streak"] as const) expect(accepts(dayValuesSchema, without(values, key)), key).toBe(false);
    expect(accepts(dayValuesSchema, { ...values, summary: { average: null, days: 0, daysMet: null } })).toBe(true);
    for (const streak of [{ per: "year", current: 1, best: 1 }, { per: "week", current: -1, best: 0 }, { per: "month", current: 1.5, best: 2 }]) {
      expect(accepts(dayValuesSchema, { ...values, streak }), JSON.stringify(streak)).toBe(false);
    }
  });
});

describe("today and rest days", () => {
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
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
  };
  const day = (start: string, value: number) => ({ start, value, mean: value, days: 1, met: value >= 450, daysMet: value >= 450 ? 1 : 0 });
  const today = {
    today: "2026-12-06",
    spaceId: "space-1",
    tiles: [
      {
        metric,
        value: null,
        days: [day("2026-12-04", 480), day("2026-12-05", 420)],
        period: null,
        last: 420,
        streak: { per: "day", current: 0, best: 9 },
      },
    ],
    notLogged: ["k-3f9x2q7ab4"],
    wealth: {
      accounts: 2,
      rate: 7.2,
      worth: { currency: "CNY", assets: 1_920_00, debts: 0, total: 1_920_00, approximate: true },
      line: { range: "3m", currency: "CNY", points: [{ day: "2026-12-06", value: 1_920_00 }] },
    },
    thisWeek: [
      { kind: "average", metricId: "k-3f9x2q7ab4", mean: 414, lastWeek: 438 },
      { kind: "onTarget", metricId: "k-3f9x2q7ab4", daysMet: 5, days: 7 },
    ],
  };

  it("reads Today in one answer: the tiles, those not logged today, net worth and This week", () => {
    expect(todaySchema.parse(today)).toEqual(today);
    // Nothing yet: no account, and net worth 0 in the person's currency with no points.
    const none = {
      ...today,
      tiles: [],
      notLogged: [],
      wealth: {
        accounts: 0,
        rate: null,
        worth: { currency: "USD", assets: 0, debts: 0, total: 0, approximate: false },
        line: { range: "3m", currency: "USD", points: [] },
      },
      thisWeek: [],
    };
    expect(todaySchema.parse(none)).toEqual(none);
    // Two currencies and no rate: no total, and no line.
    const unadded = { ...today, wealth: { accounts: 2, rate: null, worth: null, line: null } };
    expect(todaySchema.parse(unadded)).toEqual(unadded);
    for (const key of ["value", "days", "period", "last", "streak"] as const) {
      expect(accepts(todaySchema, { ...today, tiles: [without(today.tiles[0]!, key)] }), key).toBe(false);
    }
    for (const line of [
      { kind: "best", metricId: "k-3f9x2q7ab4", mean: 1, lastWeek: null },
      { kind: "average", metricId: "k-3f9x2q7ab4", mean: 1 },
      { kind: "onTarget", metricId: "k-3f9x2q7ab4", daysMet: 1, days: 0 },
    ]) {
      expect(accepts(todaySchema, { ...today, thisWeek: [line] }), JSON.stringify(line)).toBe(false);
    }
    // At most three lines.
    const line = today.thisWeek[0]!;
    expect(accepts(todaySchema, { ...today, thisWeek: [line, line, line] })).toBe(true);
    expect(accepts(todaySchema, { ...today, thisWeek: [line, line, line, line] })).toBe(false);
    expect(accepts(todaySchema, { ...today, wealth: without(today.wealth, "accounts") })).toBe(false);
  });

  it("adds a run of rest days for every metric or one, with a reason or none, on days that exist", () => {
    expect(newRestDaysRequestSchema.parse({ from: "2026-12-04", to: "2026-12-05" })).toEqual({ from: "2026-12-04", to: "2026-12-05" });
    const ill = { from: "2026-12-04", to: "2026-12-05", metricId: "k-3f9x2q7ab4", reason: "ill" };
    expect(newRestDaysRequestSchema.parse(ill)).toEqual(ill);
    expect(REST_REASONS).toEqual(["ill", "travel"]);
    for (const body of [
      { from: "2026-12-04" },
      { from: "2026-12-04", to: "2026-02-30" },
      { ...ill, reason: "holiday" },
      { ...ill, reason: null },
      { ...ill, metricId: "" },
      { ...ill, metricId: null },
      { ...ill, days: 2 },
    ]) {
      expect(accepts(newRestDaysRequestSchema, body), JSON.stringify(body)).toBe(false);
    }
    const kept = { id: "r-4h8k2m9q1x", from: "2026-12-04", to: "2026-12-05", metricId: null, reason: null, createdAt: "2026-12-06T04:00:00.000Z" };
    expect(restDayListSchema.parse({ restDays: [kept] })).toEqual({ restDays: [kept] });
    expect(accepts(restDayListSchema, { restDays: [{ ...kept, reason: "holiday" }] })).toBe(false);
    expect([MAX_REST_RUNS, MAX_REST_DAYS]).toEqual([50, 366]);
  });
});

describe("your data", () => {
  it("names the columns of the file of one's numbers, and the file by the person's today", () => {
    expect(NUMBERS_CSV_COLUMNS).toEqual([
      "day",
      "time",
      "metric",
      "kind",
      "value",
      "unit",
      "category",
      "note",
      "source",
      "created_at",
      "updated_at",
      "entry_id",
      "metric_id",
    ]);
    expect(numbersCsvName("2026-12-03")).toBe("hearth-numbers-2026-12-03.csv");
  });

  it("deletes all of a person's numbers only when told so, and asks for nothing else", () => {
    expect(deleteNumbersRequestSchema.parse({ confirm: true })).toEqual({ confirm: true });
    // Left out or false, the route answers 409 confirm_required, which the schema leaves to it.
    expect(deleteNumbersRequestSchema.parse({})).toEqual({});
    expect(deleteNumbersRequestSchema.parse({ confirm: false })).toEqual({ confirm: false });
    for (const body of [{ confirm: "true" }, { confirm: 1 }, { confirm: null }, { confirm: true, also: 1 }, { confirm: true, spaceId: "space-1" }]) {
      expect(accepts(deleteNumbersRequestSchema, body), JSON.stringify(body)).toBe(false);
    }
  });
});

describe("the leaderboard", () => {
  const lin = { id: "user-2", name: "Lin Example" };
  const kim = { id: "user-3", name: "Kim Example" };
  const place = { kind: "steps", metricId: "k-3f9x2q7ab4", name: null, today: false, heldBack: [kim] };
  const line = { userId: "user-2", name: "Lin Example", total: 55500, days: 6, withToday: false, rank: 1, shown: "all", metricId: "k-3f9x2q7ab4" };

  it("takes the kinds whose days add up and compare between people, in the order of its cards, and no other", () => {
    expect(LEADERBOARD_KINDS).toEqual(["steps", "distance", "exercise", "workout", "mindful_minutes", "focus", "study"]);
    for (const kind of LEADERBOARD_KINDS) {
      expect(KINDS[kind].daily, kind).toBe("sum");
      expect(KINDS[kind].better, kind).toBe("higher");
    }
    expect(METRIC_KINDS.filter((kind) => !isLeaderboardKind(kind))).toEqual([
      "sleep",
      "weight",
      "mood",
      "active_energy",
      "resting_heart_rate",
      "heart_rate_variability",
      "spending",
      "income",
      "balance",
      "own",
    ]);
  });

  it("reads this week, the last or this month, and nothing older", () => {
    expect(LEADERBOARD_PERIODS).toEqual(["this_week", "last_week", "this_month"]);
    for (const period of LEADERBOARD_PERIODS) expect(leaderboardQuerySchema.parse({ period })).toEqual({ period });
    expect(leaderboardQuerySchema.parse({})).toEqual({});
    for (const query of [{ period: "last_month" }, { period: "this_year" }, { period: "" }, { period: "this_week", from: "2026-11-01" }]) {
      expect(accepts(leaderboardQuerySchema, query), JSON.stringify(query)).toBe(false);
    }
  });

  it("reads a group's leaderboard: cards of lines, the viewer's own places, who is held back and who is in the group", () => {
    const board = {
      period: "this_week",
      from: "2026-11-30",
      to: "2026-12-06",
      cards: [
        {
          kind: "steps",
          lines: [
            line,
            { userId: "user-1", name: "Sam Example", total: 37500, days: 6, withToday: false, rank: 2, shown: "all" },
            { userId: "user-3", name: "Kim Example", total: 0, days: 6, withToday: false, rank: null, shown: "all" },
          ],
        },
      ],
      places: [place],
      heldBack: [kim],
      members: [{ id: "user-1", name: "Sam Example" }, kim],
    };
    expect(leaderboardSchema.parse(board)).toEqual(board);
    // A line names its person and their total, and drops what it does not name, as an entry's note or a metric's name.
    const more = { ...board, cards: [{ kind: "steps", lines: [{ ...line, note: "A note", source: "hand", entries: [] }] }] };
    expect(leaderboardSchema.parse(more).cards[0]?.lines[0]).toEqual(line);
    for (const shown of ["all", "hidden", "yours"]) {
      expect(accepts(leaderboardSchema, { ...board, cards: [{ kind: "steps", lines: [{ ...line, shown }] }] }), shown).toBe(true);
    }
    for (const wrong of [
      { ...board, period: "last_month" },
      { ...board, cards: [{ kind: "weight", lines: [line] }] },
      { ...board, cards: [{ kind: "own", lines: [line] }] },
      { ...board, cards: [{ kind: "steps", lines: [{ ...line, rank: 0 }] }] },
      { ...board, cards: [{ kind: "steps", lines: [{ ...line, days: -1 }] }] },
      { ...board, cards: [{ kind: "steps", lines: [{ ...line, shown: "members" }] }] },
      { ...board, places: [{ ...place, kind: "sleep" }] },
      { ...board, places: [{ ...place, today: 1 }] },
      without(board, "members"),
      without(board, "heldBack"),
    ]) {
      expect(accepts(leaderboardSchema, wrong), JSON.stringify(wrong)).toBe(false);
    }
  });

  it("puts a metric on with the tick and the other members named, each once, and nothing more", () => {
    const body = { today: false, members: ["user-1", "user-3"] };
    expect(leaderboardPlaceRequestSchema.parse(body)).toEqual(body);
    // Nobody else in the group: nobody is named.
    expect(leaderboardPlaceRequestSchema.parse({ today: true, members: [] })).toEqual({ today: true, members: [] });
    for (const wrong of [
      { today: false },
      { members: [] },
      { today: "yes", members: [] },
      { today: false, members: ["user-1", "user-1"] },
      { today: false, members: [""] },
      { today: false, members: [7] },
      { today: false, members: "user-1" },
      { today: false, members: [], metricId: "k-3f9x2q7ab4" },
      { today: false, members: [], confirmedAt: "2026-12-01T00:00:00.000Z" },
    ]) {
      expect(accepts(leaderboardPlaceRequestSchema, wrong), JSON.stringify(wrong)).toBe(false);
    }
  });

  it("shows a person's places to the members held back, as named, each once", () => {
    expect(leaderboardConfirmRequestSchema.parse({ members: ["user-3"] })).toEqual({ members: ["user-3"] });
    for (const wrong of [{}, { members: ["user-3", "user-3"] }, { members: [null] }, { members: ["user-3"], today: true }]) {
      expect(accepts(leaderboardConfirmRequestSchema, wrong), JSON.stringify(wrong)).toBe(false);
    }
  });

  it("lists a person's places by group, with who is held back in each", () => {
    const mine = { groups: [{ spaceId: "space-1", name: "Family", places: [place, { ...place, kind: "distance", name: "Walks", today: true, heldBack: [] }], heldBack: [kim] }] };
    expect(myLeaderboardsSchema.parse(mine)).toEqual(mine);
    expect(myLeaderboardsSchema.parse({ groups: [] })).toEqual({ groups: [] });
    expect(accepts(myLeaderboardsSchema, { groups: [{ spaceId: "space-1", places: [place], heldBack: [lin] }] })).toBe(false);
  });
});

describe("wealth", () => {
  const account = {
    id: "k-3f9x2q7ab4",
    kind: "balance",
    name: "Sample checking",
    unit: null,
    daily: "last",
    better: "higher",
    target: null,
    targetPer: "day",
    color: "teal",
    model: "log",
    position: 0,
    archivedAt: null,
    createdAt: "2026-12-01T04:00:00.000Z",
    updatedAt: "2026-12-01T04:00:00.000Z",
    currency: "USD",
    account: "checking",
    seenBy: "members",
    loggers: "members",
    people: [],
  };
  const wealth = {
    today: "2026-12-01",
    rate: 7.2,
    accounts: [{ metric: account, balance: 123456, day: "2026-11-30" }],
    byCurrency: [{ currency: "USD", assets: 123456, debts: 0, total: 123456 }],
    worth: { currency: "CNY", assets: 888883, debts: 0, total: 888883, approximate: true },
    line: { range: "3m", currency: "CNY", points: [{ day: "2026-09-01", value: 800000 }, { day: "2026-12-01", value: 888883 }] },
    notices: [
      {
        movedAt: "2026-12-02T03:00:00.000Z",
        accounts: 2,
        entries: 40,
        upcoming: 1,
        notes: 3,
        later: 0,
        after: "2026-12-03",
        unread: 0,
        shortened: 1,
        dates: 0,
        rateDropped: false,
        seenBy: "listed",
        listed: ["user-2"],
      },
    ],
    month: { from: "2026-12-01", to: "2026-12-31", flows: [] as unknown[] },
  };
  const spending = { ...account, id: "k-spending01", kind: "spending", name: null, daily: "sum", better: "lower", currency: null, account: null };
  const yuan = (amount: number) => ({ byCurrency: [{ currency: "CNY", amount }], sum: { currency: "CNY", amount, approximate: false } });
  const flow = {
    metric: spending,
    total: { byCurrency: [{ currency: "USD", amount: 1200 }, { currency: "CNY", amount: 15500 }], sum: { currency: "CNY", amount: 24140, approximate: true } },
    categories: [
      { category: "food", spent: yuan(3500), budget: { category: "food", amount: 100000, currency: "CNY" } },
      { category: "Board games", spent: yuan(12000), budget: null },
      { category: null, spent: { byCurrency: [{ currency: "USD", amount: 1200 }], sum: { currency: "CNY", amount: 8640, approximate: true } }, budget: null },
    ],
    budgets: { limit: yuan(100000), spent: yuan(3500) },
    outside: { byCurrency: [{ currency: "USD", amount: 1200 }, { currency: "CNY", amount: 12000 }], sum: null },
  };

  it("reads a space's Wealth: accounts with today's balances, totals by currency and in one, the line and the move's notices", () => {
    expect(wealthSchema.parse(wealth)).toEqual(wealth);
    // Without a rate, dollars and yuan are not added together: no total in one currency, and no line.
    expect(wealthSchema.parse({ ...wealth, rate: null, worth: null, line: null })).toEqual({ ...wealth, rate: null, worth: null, line: null });
    expect(accepts(wealthSchema, { ...wealth, accounts: [{ metric: account, balance: null, day: null }] })).toBe(true);
    for (const change of [{ line: { ...wealth.line, range: "5y" } }, { worth: { ...wealth.worth, currency: "EUR" } }, { notices: [{ ...wealth.notices[0], accounts: -1 }] }]) {
      expect(accepts(wealthSchema, { ...wealth, ...change }), JSON.stringify(change)).toBe(false);
    }
    // The month: what was spent, by category against its budget, and outside budgets.
    const withMonth = { ...wealth, month: { ...wealth.month, flows: [flow] } };
    expect(wealthSchema.parse(withMonth)).toEqual(withMonth);
    expect(accepts(wealthSchema, { ...wealth, month: undefined })).toBe(false);
    for (const change of [{ total: { byCurrency: [{ currency: "EUR", amount: 1 }], sum: null } }, { budgets: { limit: yuan(1) } }, { categories: [{ category: "food", spent: yuan(1) }] }]) {
      expect(accepts(wealthSchema, { ...wealth, month: { ...wealth.month, flows: [{ ...flow, ...change }] } }), JSON.stringify(change)).toBe(false);
    }
    expect(wealthQuerySchema.parse({})).toEqual({});
    expect(wealthQuerySchema.parse({ range: "all" })).toEqual({ range: "all" });
    expect(accepts(wealthQuerySchema, { range: "6m" })).toBe(false);
  });

  it("updates balances on a day that exists, each account once, each with its device's key", () => {
    const update = { day: "2026-12-01", balances: [{ metricId: "k-3f9x2q7ab4", value: -2500, key: "device-1" }] };
    expect(balancesRequestSchema.parse(update)).toEqual(update);
    const twice = { ...update, balances: [update.balances[0], { ...update.balances[0], key: "device-2" }] };
    for (const body of [
      twice,
      { ...update, balances: [] },
      { ...update, balances: Array.from({ length: 101 }, (_, n) => ({ metricId: `k-${n}`, value: 1, key: `key-${n}` })) },
      { ...update, day: "2026-02-30" },
      { ...update, balances: [{ ...update.balances[0], key: "\u0000" }] },
      { ...update, balances: [{ ...update.balances[0], value: "12" }] },
      { ...update, note: "Sunday" },
    ]) {
      expect(accepts(balancesRequestSchema, body), JSON.stringify(body).slice(0, 80)).toBe(false);
    }
    expect(balancesQuerySchema.parse({ day: "2026-12-01" })).toEqual({ day: "2026-12-01" });
    expect(accepts(balancesQuerySchema, {})).toBe(false);
    expect(accepts(balancesOnDaySchema, { day: "2026-12-01", balances: [{ metricId: "k-1", value: null }] })).toBe(true);
  });

  it("sets a rate between 0.01 and 1000 yuan to a dollar, or none", () => {
    for (const cnyPerUsd of [0.01, 7.2, 1000, null]) expect(rateRequestSchema.parse({ cnyPerUsd })).toEqual({ cnyPerUsd });
    for (const cnyPerUsd of [0, 0.009, 1000.5, -7.2, "7.2"]) expect(accepts(rateRequestSchema, { cnyPerUsd }), String(cnyPerUsd)).toBe(false);
    expect(accepts(rateRequestSchema, {})).toBe(false);
  });

  it("sets a month's budget in whole cents or fen of a currency, for a category of 1 to 40 characters", () => {
    expect(budgetRequestSchema.parse({ amount: 100000, currency: "CNY" })).toEqual({ amount: 100000, currency: "CNY" });
    expect(budgetRequestSchema.parse({ amount: 0, currency: "USD" })).toEqual({ amount: 0, currency: "USD" });
    for (const body of [{ amount: 12.5, currency: "USD" }, { amount: -1, currency: "USD" }, { amount: 1e12, currency: "USD" }, { amount: 100, currency: "EUR" }, { amount: 100 }, { amount: 100, currency: "USD", category: "food" }]) {
      expect(accepts(budgetRequestSchema, body), JSON.stringify(body)).toBe(false);
    }
    expect(budgetCategorySchema.parse(" food ")).toBe("food");
    for (const category of ["", "   ", "x".repeat(41), "food\u0000"]) expect(accepts(budgetCategorySchema, category), category).toBe(false);
    // Money's categories, 15 for spending and 7 for income, each once.
    expect([SPENDING_CATEGORIES.length, INCOME_CATEGORIES.length]).toEqual([15, 7]);
    expect(new Set([...SPENDING_CATEGORIES, ...INCOME_CATEGORIES]).size).toBe(22);
  });

  it("counts the entries a person wrote in a group", () => {
    expect(myEntriesSchema.parse({ count: 12 })).toEqual({ count: 12 });
    expect(accepts(myEntriesSchema, { count: -1 })).toBe(false);
  });
});

describe("GitHub Trending", () => {
  const github = {
    on: true,
    off: false,
    languages: ["typescript", "rust"],
    range: "week",
    hideDescriptions: false,
    lists: [
      {
        range: "week",
        language: "",
        repos: [{ githubId: 9001, fullName: "sample-org/quill", description: null, language: "TypeScript", stars: 4321, forks: 120, createdAt: "2026-11-30T08:00:00.000Z" }],
      },
    ],
    hidden: [{ githubId: 9002, fullName: "sample-org/lantern", hiddenAt: "2026-12-01T08:00:00.000Z" }],
    run: { running: false, done: 9, total: 9, startedAt: "2026-12-01T08:00:00.000Z", updatedAt: "2026-12-01T08:01:00.000Z", failedAt: null, due: false },
  };

  it("answers the lists, the Hide list and the run, and lists only Trending's ten languages", () => {
    expect(githubSchema.parse(github)).toEqual(github);
    expect(GITHUB_LANGUAGES).toHaveLength(10);
    for (const lists of [[{ ...github.lists[0], language: "cobol" }], [{ ...github.lists[0], range: "today" }]]) {
      expect(accepts(githubSchema, { ...github, lists }), JSON.stringify(lists).slice(0, 60)).toBe(false);
    }
  });

  it("turns it on or off with the languages followed, each once, none but Trending's", () => {
    for (const body of [{ on: true, languages: [] }, { on: false, languages: ["rust", "go"] }, { on: true, languages: [...GITHUB_LANGUAGES] }]) {
      expect(githubSettingsRequestSchema.parse(body)).toEqual(body);
    }
    for (const body of [{ on: true, languages: ["rust", "rust"] }, { on: true, languages: ["cobol"] }, { on: true }, { languages: [] }, { on: "yes", languages: [] }, { on: true, languages: [], range: "day" }]) {
      expect(accepts(githubSettingsRequestSchema, body), JSON.stringify(body)).toBe(false);
    }
  });

  it("asks for a run, or Refresh now", () => {
    expect(githubRunRequestSchema.parse({})).toEqual({});
    expect(githubRunRequestSchema.parse({ now: true })).toEqual({ now: true });
    expect(accepts(githubRunRequestSchema, { now: "yes" })).toBe(false);
  });

  it("hides a repository by an owner/name GitHub could have given, which a link can only lead into github.com from", () => {
    for (const fullName of ["sample-org/quill", "a/b", "sample/quill.js", "x/with_under-score"]) {
      expect(githubHideRequestSchema.parse({ fullName })).toEqual({ fullName });
    }
    for (const fullName of ["quill", "-org/quill", "org_x/quill", "org/qu ill", "org/quill/extra", "evil.com/quill", "org/", "/quill", `${"o".repeat(40)}/q`, "org/quill\u0000"]) {
      expect(GITHUB_FULL_NAME.test(fullName), fullName).toBe(false);
      expect(accepts(githubHideRequestSchema, { fullName }), fullName).toBe(false);
    }
  });

  it("changes the person's range, descriptions or both, and nothing else", () => {
    for (const patch of [{ range: "day" }, { hideDescriptions: true }, { range: "month", hideDescriptions: false }]) {
      expect(githubPrefsPatchSchema.parse(patch)).toEqual(patch);
    }
    for (const patch of [{}, { range: "today" }, { range: "day", languages: [] }, { hideDescriptions: "yes" }]) {
      expect(accepts(githubPrefsPatchSchema, patch), JSON.stringify(patch)).toBe(false);
    }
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
