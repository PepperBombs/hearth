/**
 * Shared set-up for the end-to-end tests.
 *
 * `api` stands in for the server: it answers GET /api/session and
 * PATCH /api/me from memory, checks both against the shared contract, and
 * remembers what was saved, so a reload sees it: a person's own time zone,
 * units, jin and currency among it. Hearth has no apps since December 2026
 * (docs/quantified.md): the session names none. The person's own GitHub
 * Trending is answered as a test sets it (`github`), turned off and never
 * run where none did. It keeps groups: creating one, renaming it, adding, changing and removing
 * people, invitations, and a group's people as its owners read them
 * (`groups`, `people`), a person leaving with or without what they logged
 * in its Wealth (`myEntries`), and its only member leaving it, which
 * deletes it once its name is sent. The session tells a group's owners how
 * many invitations it has pending. The people of a group no test set up
 * are drawn from the session. Each space's Wealth is answered as a test
 * sets it (`wealth`), with no account, Spending or Income where none did,
 * an earlier month as `wealthMonths` holds it, the balances of a day from
 * each account's own, and the entries of its metrics as `entries` holds
 * them (none where a test set none). The person's numbers (step 10) are
 * the metrics a test puts in `numbers`, with their entries in `entries`
 * and the person's rest days in `restDays`: Today in one answer, in their
 * own zone, a metric's days with its streaks, a metric made, changed,
 * archived and deleted, an entry logged (once for a key sent twice; the
 * answer lost after it was kept, as `loseEntryAnswers` says), changed and
 * deleted, and rest days added and taken away, worked out as
 * ./numbers-stand-in.ts says; and "Your data" (step 12): the file of the
 * entries of their own space, and all of their numbers there deleted, with
 * their rest days, once `confirm` is true. `numberChanges` holds what was
 * asked of them. It answers for the chat too: the person's model (`model`), their
 * conversations in each space (`chats`), read, listed and deleted, and a
 * message, which its own made-up model answers with "Noted: " and the
 * message, but for "slept " and a number (step 13; "睡了" too), which it
 * logs to the space's Sleep as the real server's stand-in model does, with
 * the action the page draws as a card. All names and addresses are made up.
 */
import { expect, test as base, type Page, type Route } from "@playwright/test";
import {
  FLOW_KINDS,
  KINDS,
  MAX_REST_DAYS,
  MAX_REST_RUNS,
  WEALTH_KINDS,
  addMemberRequestSchema,
  balancesOnDaySchema,
  chatListSchema,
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
  entryListSchema,
  entryPatchSchema,
  entrySchema,
  githubSchema,
  leaveGroupRequestSchema,
  memberPatchSchema,
  metricListSchema,
  metricPatchSchema,
  metricSchema,
  modelSettingsSchema,
  newEntryRequestSchema,
  newRestDaysRequestSchema,
  numbersCsvName,
  preferencesPatchSchema,
  restDayListSchema,
  restDaySchema,
  sessionSchema,
  spacePatchSchema,
  spacePeopleSchema,
  timeZoneOf,
  wealthSchema,
  withdrawInvitationRequestSchema,
  type ApiErrorCode,
  type Chat,
  type ChatEvent,
  type ChatRequest,
  type Currency,
  type Entry,
  type Github,
  type Metric,
  type MetricKind,
  type ModelSettings,
  type NumberAction,
  type PreferencesPatch,
  type RestDay,
  type Session,
  type SpaceMember,
  type SpacePeople,
  type Wealth,
  type WealthMonth,
} from "../packages/shared/src/index.ts";
import { addDays, dayIn, dayValuesOf, freeColor, numbersFileOf, sampleNumbers, todayOf, type SampleNumbers } from "./numbers-stand-in.ts";

export const PERSONAL_SPACE = "space-personal";
export const FAMILY_SPACE = "space-family";

/**
 * A member with nothing but their own space: what the shell looks like on a
 * new server. Their days follow UTC, the zone every test's browser is in
 * (playwright.config.ts), so that no test is asked about its device's zone.
 */
export function emptySession(overrides: Partial<Session["user"]> = {}): Session {
  const user: Session["user"] = {
    id: "user-1",
    email: "sam@example.com",
    name: "Sam Example",
    locale: "en",
    theme: "light",
    timeZone: "UTC",
    units: "metric",
    jin: false,
    currency: null,
    leaderboardsHidden: false,
    ...overrides,
  };
  return {
    user,
    spaces: [
      {
        id: PERSONAL_SPACE,
        kind: "personal",
        name: "",
        role: "owner",
        assistant: "none",
        members: [{ id: user.id, name: user.name, role: "owner" }],
      },
    ],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "a1b2c3d",
  };
}

/** A member with a family besides their own space, which they own, with Lin as a member. */
export function sessionWithFamily(overrides: Partial<Session["user"]> = {}): Session {
  const session = emptySession(overrides);
  return {
    ...session,
    spaces: [
      ...session.spaces,
      {
        id: FAMILY_SPACE,
        kind: "group",
        name: "Family",
        role: "owner",
        assistant: "none",
        members: [
          { id: session.user.id, name: session.user.name, role: "owner" },
          { id: "user-2", name: "Lin Example", role: "member" },
        ],
      },
    ],
  };
}

type Failure = { status: number; code: ApiErrorCode; message: string };

/** What a route answers: a body, a status, or both; or a refusal. */
type Answer = { json?: unknown; status?: number } | Failure;

const refused = (status: number, code: ApiErrorCode): Failure => ({ status, code, message: "Sample failure" });

/** Someone the stand-in server knows by address: adding them to a group adds them at once. */
export type KnownPerson = { id: string; name: string; email: string };

export class FakeApi {
  /** What GET /api/session returns. Checked against the contract when set. */
  private current: Session = sessionSchema.parse(emptySession());
  private sessionFailure: Failure | null = null;
  /** Make PATCH /api/me fail with a server error. */
  failSaves = false;
  /** Every body accepted by PATCH /api/me, in order. */
  readonly saved: PreferencesPatch[] = [];
  sessionRequests = 0;

  /**
   * The people of each group the session's person owns, as
   * GET /api/spaces/:spaceId/people answers them, by space ID, and the
   * people on the server besides them. Groups and their members are the
   * session's; this holds what only owners see: addresses, invitations, and
   * how many metrics the group holds (`metrics`).
   */
  groups: Record<string, SpacePeople> = {};
  /** How many entries the person logged in each group's Wealth, by space ID: none where a test set none. */
  myEntries: Record<string, number> = {};
  /** What GET /api/spaces/:spaceId/wealth answers, by space ID: a Wealth with no account, Spending or Income where a test set none. Checked against the contract. */
  wealth: Record<string, Wealth> = {};
  /**
   * Other months of a space's Spending and Income than its Wealth's own, by space ID and month ("2026-11"), as
   * GET .../wealth?month= answers them: where a test set none, nothing spent or earned, against the budgets as they are.
   */
  wealthMonths: Record<string, Record<string, WealthMonth>> = {};
  /** What GET /api/spaces/:spaceId/metrics/:metricId/entries answers, by metric ID, the newest first: none where a test set none. */
  entries: Record<string, Entry[]> = {};
  /**
   * The metrics of each space that are not Wealth's (sleep, steps, a count
   * of one's own), by space ID, archived ones too, in their order: none
   * where a test set none. GET .../metrics answers them before the space's
   * Wealth's, and Today and Trends draw them. Checked against the contract.
   */
  numbers: Record<string, Metric[]> = {};
  /** The person's rest days, as GET /api/me/rest-days answers them, the latest first. Checked against the contract. */
  restDays: RestDay[] = [];
  /** Every change asked of the routes of metrics, entries and rest days, and "Delete all my numbers", as "METHOD path body". */
  readonly numberChanges: string[] = [];
  /** How many answers to an entry logged are lost once it was kept, as a connection that drops on the way back. */
  loseEntryAnswers = 0;
  /** The entry kept for each key sent, by metric ID and key: the same key again is the same entry. */
  private readonly keys = new Map<string, Entry>();
  /** How many metrics, entries and rest days the stand-in made, for their IDs. */
  private made = 0;
  /** What GET /api/spaces/:spaceId/github answers for a personal space, by space ID: turned off and never run where a test set none. Checked against the contract. */
  github: Record<string, Github> = {};
  people: KnownPerson[] = [];
  /** Every change asked of the routes for groups, as "METHOD path body". */
  readonly groupChanges: string[] = [];

  /** What GET /api/me/model answers: the person's own model, or null when they chose none. Checked against the contract. */
  model: ModelSettings | null = null;
  /**
   * The person's own conversations, by space ID, each whole: what
   * GET /api/spaces/:spaceId/chats lists (the one used last first) and
   * GET .../chats/:chatId reads, and what POST /api/chat adds to.
   */
  chats: Record<string, Chat[]> = {};
  /** Every message POST /api/chat accepted, in order. */
  readonly chatRequests: ChatRequest[] = [];
  /** What the model says to the next messages, each in place of its own words: sample content, in the language a test draws. */
  readonly modelSays: string[] = [];

  get session(): Session {
    return this.current;
  }

  setSession(session: Session): void {
    this.current = sessionSchema.parse(session);
    this.sessionFailure = null;
  }

  /** Make GET /api/session fail, for example `failSession(403, "not_a_member")`. */
  failSession(status: number, code: ApiErrorCode, message = "Sample failure"): void {
    this.sessionFailure = { status, code, message };
  }

  async install(page: Page): Promise<void> {
    await page.route("**/api/**", (route) => this.handle(route));
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body: unknown = request.postDataJSON();
    const fail = (failure: Failure) =>
      route.fulfill({ status: failure.status, json: { error: { code: failure.code, message: failure.message } } });
    const answer = (result: Answer) => {
      if ("code" in result) return fail(result);
      return result.json === undefined ? route.fulfill({ status: result.status ?? 204 }) : route.fulfill({ status: result.status ?? 200, json: result.json });
    };

    if (path === "/api/session" && method === "GET") {
      this.sessionRequests += 1;
      if (this.sessionFailure) return fail(this.sessionFailure);
      return route.fulfill({ json: this.sessionWithCounts() });
    }

    if (path === "/api/me" && method === "PATCH") {
      if (this.failSaves) return fail({ status: 500, code: "internal", message: "Sample failure" });
      const parsed = preferencesPatchSchema.safeParse(body);
      if (!parsed.success) return fail({ status: 400, code: "invalid_request", message: "Sample failure" });
      this.saved.push(parsed.data);
      this.current = { ...this.current, user: { ...this.current.user, ...parsed.data } };
      return route.fulfill({ json: this.current.user });
    }

    if (path === "/api/me/model" && method === "GET") {
      return route.fulfill({ json: this.model === null ? null : modelSettingsSchema.parse(this.model) });
    }

    const forChats = /^\/api\/spaces\/([^/]+)\/chats(?:\/([^/]+))?$/.exec(path);
    if (forChats) {
      const [, spaceId = "", chatId] = forChats;
      return answer(this.answerForChats(spaceId, chatId, method));
    }

    if (path === "/api/chat" && method === "POST") {
      const result = this.answerChat(body);
      if ("code" in result) return fail(result);
      const stream = result.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: stream });
    }

    const forWealth = /^\/api\/spaces\/([^/]+)\/(wealth|my-entries)$/.exec(path);
    if (forWealth && method === "GET") return answer(this.answerForWealth(forWealth[1] ?? "", forWealth[2] ?? "", url.searchParams.get("month")));
    const forBalances = /^\/api\/spaces\/([^/]+)\/balances$/.exec(path);
    if (forBalances && method === "GET") return answer(this.answerBalancesOn(forBalances[1] ?? "", url.searchParams.get("day")));

    // Today, in one answer, for the person's own space (step 10).
    if (path === "/api/today" && method === "GET") {
      const own = this.current.spaces.find((space) => space.kind === "personal");
      if (!own) return fail(refused(404, "not_found"));
      const today = todayOf({ user: this.current.user, spaceId: own.id, metrics: this.numbers[own.id] ?? [], entries: this.entries, rest: this.restDays, wealth: this.wealth[own.id] });
      return route.fulfill({ json: today });
    }
    const forRest = /^\/api\/me\/rest-days(?:\/([^/]+))?$/.exec(path);
    if (forRest) return answer(this.answerForRestDays(forRest[1], method, body));
    // "Your data" (step 12): the file of the person's own numbers, named by their today, and all of them deleted.
    if (path === "/api/me/numbers.csv" && method === "GET") {
      const own = this.current.spaces.find((space) => space.kind === "personal");
      if (!own) return fail(refused(404, "not_found"));
      return route.fulfill({
        status: 200,
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${numbersCsvName(this.today())}"` },
        body: numbersFileOf(this.metricsIn(own.id), this.entries),
      });
    }
    if (path === "/api/me/numbers" && method === "DELETE") return answer(this.deleteAllNumbers(body));
    const forNumbers = this.answerForNumbers(path, url.searchParams, method, body);
    if (forNumbers && method === "POST" && path.endsWith("/entries") && this.loseEntryAnswers > 0) {
      this.loseEntryAnswers -= 1;
      return route.abort("connectionreset");
    }
    if (forNumbers) return answer(forNumbers);

    // GitHub Trending, in a person's own space alone: 404 for a group, as the server answers.
    const forGithub = /^\/api\/spaces\/([^/]+)\/github$/.exec(path);
    if (forGithub && method === "GET") {
      const space = this.current.spaces.find((candidate) => candidate.id === forGithub[1]);
      if (space?.kind !== "personal") return fail({ status: 404, code: "not_found", message: "Sample failure" });
      return route.fulfill({ json: githubSchema.parse(this.github[space.id] ?? GITHUB_OFF) });
    }

    const forGroups = this.answerForGroups(path, method, body);
    if (forGroups) {
      if ("status" in forGroups) return fail(forGroups);
      return forGroups.json === undefined ? route.fulfill({ status: 204 }) : route.fulfill({ status: forGroups.created ? 201 : 200, json: forGroups.json });
    }

    return fail({ status: 404, code: "not_found", message: "No such route" });
  }

  /**
   * A space's Wealth, and how many entries the person logged in a group's,
   * as the server answers them: 404 for a space not theirs, 409 for the
   * entries of a personal one. With `month` asked ("2026-11", as a
   * Spending's page reads earlier months), a month other than the one set
   * is the test's (`wealthMonths`), or holds nothing but its budgets.
   */
  private answerForWealth(spaceId: string, part: string, month: string | null): Answer {
    const space = this.current.spaces.find((candidate) => candidate.id === spaceId);
    if (!space) return refused(404, "not_found");
    if (part === "wealth") {
      const wealth = this.wealthOf(spaceId);
      if (month === null || month === wealth.month.from.slice(0, 7)) return { json: wealthSchema.parse(wealth) };
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return refused(400, "invalid_request");
      const set = this.wealthMonths[spaceId]?.[month];
      if (set) return { json: wealthSchema.parse({ ...wealth, month: set }) };
      return { json: wealthSchema.parse({ ...wealth, month: emptyMonth(wealth.month, month, currencyOf(this.current.user)) }) };
    }
    if (space.kind !== "group") return refused(409, "conflict");
    return { json: { count: this.myEntries[spaceId] ?? 0 } };
  }

  /**
   * What each account held at the end of a day, for "Update balances", as the
   * server answers it: 404 for a space not theirs. The stand-in keeps one
   * balance an account, held from its day on, and none before it.
   */
  private answerBalancesOn(spaceId: string, day: string | null): Answer {
    if (!this.current.spaces.some((space) => space.id === spaceId)) return refused(404, "not_found");
    if (day === null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return refused(400, "invalid_request");
    const balances = this.wealthOf(spaceId).accounts.map((account) => ({
      metricId: account.metric.id,
      value: account.day !== null && account.day <= day ? account.balance : null,
    }));
    return { json: balancesOnDaySchema.parse({ day, balances }) };
  }

  /** A space's Wealth as set, or one with no account, Spending or Income. */
  private wealthOf(spaceId: string): Wealth {
    const today = dayIn(timeZoneOf(this.current.user));
    return (
      this.wealth[spaceId] ?? {
        today,
        rate: null,
        accounts: [],
        byCurrency: [],
        worth: null,
        line: null,
        notices: [],
        month: { ...monthOf(today), flows: [] },
      }
    );
  }

  /** A space's metrics the person sees, archived ones too: its numbers, then its Wealth's accounts, Spending and Income. */
  private metricsIn(spaceId: string): Metric[] {
    const wealth = this.wealth[spaceId];
    return [...(this.numbers[spaceId] ?? []), ...(wealth?.accounts.map((account) => account.metric) ?? []), ...(wealth?.month.flows.map((flow) => flow.metric) ?? [])];
  }

  /** The person's today, in their own zone, as the server works it out. */
  private today(): string {
    return dayIn(timeZoneOf(this.current.user));
  }

  /** A new ID of the server's shape: its prefix and ten letters and digits. */
  private newId(prefix: "k" | "e" | "r"): string {
    this.made += 1;
    return `${prefix}-made${String(this.made).padStart(6, "0")}`;
  }

  /**
   * The routes of a space's metrics and entries and of a metric's days, as
   * the server answers them for the session's person: 404 for a space not
   * theirs, or a metric or entry not in it; 403 for a member of a group
   * changing its metrics. A metric made here is one of the person's own
   * space, of any kind but Wealth's, which are made on Wealth's page and
   * which no test here makes: that is no route of the stand-in's.
   * Undefined for any other address.
   */
  private answerForNumbers(path: string, query: URLSearchParams, method: string, body: unknown): Answer | undefined {
    const match = /^\/api\/spaces\/([^/]+)\/(metrics|entries)(?:\/([^/]+)(?:\/(entries|days))?)?$/.exec(path);
    if (!match) return undefined;
    const [, spaceId = "", part, id, sub] = match;
    if (part === "entries" && (id === undefined || sub !== undefined)) return undefined;
    const space = this.current.spaces.find((candidate) => candidate.id === spaceId);
    if (!space) return refused(404, "not_found");
    const owner = space.kind === "personal" || space.role === "owner";
    const record = () => this.numberChanges.push(`${method} ${path} ${JSON.stringify(body ?? null)}`);
    const now = new Date().toISOString();

    if (part === "entries") {
      const metric = this.metricsIn(spaceId).find((candidate) => (this.entries[candidate.id] ?? []).some((entry) => entry.id === id));
      const list = metric ? (this.entries[metric.id] ?? []) : [];
      const entry = list.find((candidate) => candidate.id === id);
      // Another person's entry is not there, but for a group's owners.
      if (!metric || !entry || (entry.createdBy !== this.current.user.id && !(space.kind === "group" && space.role === "owner"))) {
        return method === "PATCH" || method === "DELETE" ? refused(404, "not_found") : undefined;
      }
      if (method === "DELETE") {
        record();
        this.entries[metric.id] = list.filter((candidate) => candidate.id !== id);
        return { status: 204 };
      }
      if (method !== "PATCH") return undefined;
      record();
      const parsed = entryPatchSchema.safeParse(body);
      if (!parsed.success) return refused(400, "invalid_request");
      const patch = parsed.data;
      if (patch.currency !== undefined && !(FLOW_KINDS as readonly MetricKind[]).includes(metric.kind)) return refused(400, "invalid_request");
      if (patch.value !== undefined && !holds(metric.kind, patch.value)) return refused(400, "invalid_request");
      if (patch.day !== undefined && patch.day > addDays(this.today(), 1)) return refused(400, "invalid_request");
      const changed: Entry = entrySchema.parse({
        ...entry,
        ...patch,
        note: patch.note === undefined ? entry.note : patch.note === null || patch.note.trim() === "" ? null : patch.note.trim(),
        updatedAt: now,
      });
      this.entries[metric.id] = newestFirst(list.map((candidate) => (candidate.id === id ? changed : candidate)));
      return { json: changed };
    }

    const metrics = this.metricsIn(spaceId);
    if (id === undefined) {
      if (method === "GET") return { json: metricListSchema.parse({ metrics }) };
      if (method !== "POST") return undefined;
      record();
      const parsed = createMetricRequestSchema.safeParse(body);
      if (!parsed.success) return refused(400, "invalid_request");
      const asked = parsed.data;
      if ((WEALTH_KINDS as readonly MetricKind[]).includes(asked.kind)) return undefined;
      if (!owner) return refused(403, "forbidden");
      if (space.kind === "group") return refused(400, "invalid_request");
      const own = asked.kind === "own";
      if (own ? asked.name === undefined : asked.unit !== undefined || asked.daily !== undefined) return refused(400, "invalid_request");
      if (metrics.length >= 100) return refused(409, "conflict");
      const made = metricSchema.parse({
        id: this.newId("k"),
        kind: asked.kind,
        name: asked.name ?? null,
        unit: own ? (asked.unit ?? null) : null,
        daily: asked.daily ?? KINDS[asked.kind].daily ?? "sum",
        better: asked.better ?? KINDS[asked.kind].better,
        target: asked.target ?? null,
        targetPer: asked.targetPer ?? "day",
        color: asked.color ?? freeColor(metrics),
        model: asked.model ?? "log",
        position: metrics.length,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
        currency: null,
        account: null,
        seenBy: "members",
        loggers: "members",
        people: [],
      });
      this.numbers[spaceId] = [...(this.numbers[spaceId] ?? []), made];
      return { status: 201, json: { id: made.id } };
    }

    const metric = metrics.find((candidate) => candidate.id === id);
    if (!metric) return refused(404, "not_found");
    if (sub === "days") {
      if (method !== "GET") return undefined;
      const parsed = dayValuesQuerySchema.safeParse(Object.fromEntries(query));
      if (!parsed.success || parsed.data.to < parsed.data.from) return refused(400, "invalid_request");
      // Rest days are the person's own, in their own space: a group's metric has none.
      const rest = space.kind === "personal" ? this.restDays : [];
      const values = dayValuesOf(metric, this.entries[metric.id] ?? [], { ...parsed.data, by: parsed.data.by ?? "day" }, rest, this.today());
      return { json: dayValuesSchema.parse(values) };
    }
    if (sub === "entries") {
      if (method === "GET") {
        const parsed = entryListQuerySchema.safeParse(Object.fromEntries(query));
        if (!parsed.success) return refused(400, "invalid_request");
        const { from = "0000-01-01", to = "9999-12-31" } = parsed.data;
        const entries = (this.entries[metric.id] ?? []).filter((entry) => entry.day >= from && entry.day <= to).slice(0, 1000);
        return { json: entryListSchema.parse({ entries }) };
      }
      if (method !== "POST") return undefined;
      record();
      const parsed = newEntryRequestSchema.safeParse(body);
      if (!parsed.success) return refused(400, "invalid_request");
      const asked = parsed.data;
      const kept = this.keys.get(`${metric.id} ${asked.key}`);
      if (kept) return kept.createdBy === this.current.user.id ? { json: kept } : refused(409, "conflict");
      const flow = (FLOW_KINDS as readonly MetricKind[]).includes(metric.kind);
      if (asked.day > addDays(this.today(), 1) || !holds(metric.kind, asked.value) || (asked.currency !== undefined && !flow)) {
        return refused(400, "invalid_request");
      }
      const entry = entrySchema.parse({
        id: this.newId("e"),
        metricId: metric.id,
        day: asked.day,
        at: asked.at ?? null,
        value: asked.value,
        currency: flow ? (asked.currency ?? currencyOf(this.current.user)) : metric.kind === "balance" ? metric.currency : null,
        tag: asked.tag ?? null,
        note: asked.note === undefined || asked.note.trim() === "" ? null : asked.note.trim(),
        source: "hand",
        createdBy: this.current.user.id,
        createdAt: now,
        updatedAt: now,
      });
      this.keys.set(`${metric.id} ${asked.key}`, entry);
      this.entries[metric.id] = newestFirst([...(this.entries[metric.id] ?? []), entry]);
      return { status: 201, json: entry };
    }

    if (method !== "PATCH" && method !== "DELETE") return undefined;
    record();
    if (!owner) return refused(403, "forbidden");
    if (method === "DELETE") {
      const parsed = deleteMetricRequestSchema.safeParse(body ?? {});
      if (!parsed.success) return refused(400, "invalid_request");
      if (parsed.data.confirm?.trim() !== (metric.name ?? metric.kind)) return refused(409, "confirm_required");
      this.forgetMetric(spaceId, metric.id);
      return { status: 204 };
    }
    const parsed = metricPatchSchema.safeParse(body);
    if (!parsed.success) return refused(400, "invalid_request");
    const { archived, ...patch } = parsed.data;
    if (patch.name === null && (metric.kind === "own" || metric.kind === "balance")) return refused(400, "invalid_request");
    Object.assign(metric, metricSchema.parse({ ...metric, ...patch, archivedAt: archived === undefined ? metric.archivedAt : archived ? now : null, updatedAt: now }));
    return { json: metric };
  }

  /** A metric deleted with its history: from the space's numbers or its Wealth, with its entries. */
  private forgetMetric(spaceId: string, metricId: string): void {
    const numbers = this.numbers[spaceId];
    if (numbers) this.numbers[spaceId] = numbers.filter((metric) => metric.id !== metricId);
    const wealth = this.wealth[spaceId];
    if (wealth) {
      this.wealth[spaceId] = {
        ...wealth,
        accounts: wealth.accounts.filter((account) => account.metric.id !== metricId),
        month: { ...wealth.month, flows: wealth.month.flows.filter((flow) => flow.metric.id !== metricId) },
      };
    }
    delete this.entries[metricId];
    this.restDays = this.restDays.filter((run) => run.metricId !== metricId);
  }

  /**
   * The person's rest days, as the server answers them: listed, the latest
   * first; added, at most 366 days a run and 50 runs, for a metric of their
   * own space or every one; and taken away, 404 for one not theirs.
   */
  private answerForRestDays(id: string | undefined, method: string, body: unknown): Answer {
    if (id === undefined && method === "GET") {
      const listed = [...this.restDays].sort((a, b) => b.from.localeCompare(a.from) || b.createdAt.localeCompare(a.createdAt));
      return { json: restDayListSchema.parse({ restDays: listed }) };
    }
    this.numberChanges.push(`${method} /api/me/rest-days${id === undefined ? "" : `/${id}`} ${JSON.stringify(body ?? null)}`);
    if (id !== undefined) {
      if (method !== "DELETE") return refused(404, "not_found");
      const before = this.restDays.length;
      this.restDays = this.restDays.filter((run) => run.id !== id);
      return this.restDays.length === before ? refused(404, "not_found") : { status: 204 };
    }
    if (method !== "POST") return refused(404, "not_found");
    const parsed = newRestDaysRequestSchema.safeParse(body);
    if (!parsed.success) return refused(400, "invalid_request");
    const { from, to, metricId, reason } = parsed.data;
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days < 1 || days > MAX_REST_DAYS) return refused(400, "invalid_request");
    const own = this.current.spaces.find((space) => space.kind === "personal");
    if (metricId !== undefined && !(own && (this.numbers[own.id] ?? []).some((metric) => metric.id === metricId))) return refused(404, "not_found");
    if (this.restDays.length >= MAX_REST_RUNS) return refused(409, "conflict");
    const run = restDaySchema.parse({ id: this.newId("r"), from, to, metricId: metricId ?? null, reason: reason ?? null, createdAt: new Date().toISOString() });
    this.restDays = [...this.restDays, run];
    return { status: 201, json: run };
  }

  /**
   * "Delete all my numbers", as the server does it once `confirm` is true
   * (409 `confirm_required` without it): every metric of the person's own
   * space, Wealth's among them, with its entries and the rest days for it,
   * and Wealth's notices there; every run of their rest days. The space's
   * rate stays, and so does all they logged in a group.
   */
  private deleteAllNumbers(body: unknown): Answer {
    this.numberChanges.push(`DELETE /api/me/numbers ${JSON.stringify(body ?? null)}`);
    const parsed = deleteNumbersRequestSchema.safeParse(body ?? {});
    if (!parsed.success) return refused(400, "invalid_request");
    if (parsed.data.confirm !== true) return refused(409, "confirm_required");
    const own = this.current.spaces.find((space) => space.kind === "personal");
    if (!own) return refused(404, "not_found");
    for (const metric of this.metricsIn(own.id)) delete this.entries[metric.id];
    delete this.numbers[own.id];
    delete this.wealthMonths[own.id];
    const wealth = this.wealth[own.id];
    if (wealth) {
      this.wealth[own.id] = { ...wealth, accounts: [], byCurrency: [], worth: null, line: null, notices: [], month: { ...wealth.month, flows: [] } };
    }
    this.restDays = [];
    return { status: 204 };
  }

  /**
   * Two months of the person's numbers in their own space, to their today,
   * with their rest days (`sampleNumbers` in ./numbers-stand-in.ts): for
   * pages that should look lived in.
   */
  giveSampleNumbers(): SampleNumbers {
    const own = this.current.spaces.find((space) => space.kind === "personal");
    if (!own) throw new Error("The session has no space of the person's own.");
    const sample = sampleNumbers(this.today(), this.current.user.id);
    this.numbers[own.id] = sample.metrics;
    Object.assign(this.entries, sample.entries);
    this.restDays = sample.rest;
    return sample;
  }

  /** The person's conversations in a space of theirs, or undefined when they are not in it. */
  private chatsIn(spaceId: string): Chat[] | undefined {
    if (!this.current.spaces.some((space) => space.id === spaceId)) return undefined;
    return (this.chats[spaceId] ??= []);
  }

  /** The routes of the person's conversations in a space, as the server answers them: 404 for a space or conversation not theirs. */
  private answerForChats(spaceId: string, chatId: string | undefined, method: string): { json?: unknown; status?: number } | Failure {
    const missing: Failure = { status: 404, code: "not_found", message: "Sample failure" };
    const chats = this.chatsIn(spaceId);
    if (!chats) return missing;
    if (chatId === undefined) {
      if (method !== "GET") return missing;
      const listed = [...chats].sort((a, b) => b.chat.updatedAt.localeCompare(a.chat.updatedAt) || a.chat.id.localeCompare(b.chat.id));
      return { json: chatListSchema.parse({ chats: listed.map((entry) => entry.chat) }) };
    }
    const index = chats.findIndex((entry) => entry.chat.id === chatId);
    if (index < 0) return missing;
    if (method === "GET") return { json: chatSchema.parse(chats[index]) };
    if (method === "DELETE") {
      chats.splice(index, 1);
      return { status: 204 };
    }
    return missing;
  }

  /**
   * POST /api/chat, as the server answers it with a model that only takes
   * note: the events of its stream, the first being "chat" when the message
   * started a new conversation, titled after it. What is said is kept.
   * "slept " and a number it logs (`logSleep`), as the stand-in model of
   * the real server's copies does (./model-stand-in.ts): the action is
   * sent before what the model says of it, and kept with the conversation.
   * It answers in English whatever the person's language, as that one does,
   * unless a test gave it its words (`modelSays`).
   */
  private answerChat(body: unknown): ChatEvent[] | Failure {
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) return { status: 400, code: "invalid_request", message: "Sample failure" };
    const { spaceId, chatId, message } = parsed.data;
    const chats = this.chatsIn(spaceId);
    const known = chatId === undefined ? undefined : chats?.find((entry) => entry.chat.id === chatId);
    if (!chats || (chatId !== undefined && !known)) return { status: 404, code: "not_found", message: "Sample failure" };
    this.chatRequests.push(parsed.data);
    const now = new Date().toISOString();
    const events: ChatEvent[] = [];
    let chat = known;
    if (!chat) {
      // As the server titles it: the message on one line, cut at 80 characters.
      const line = message.replace(/\s+/g, " ").trim();
      const title = line.length > 80 ? `${line.slice(0, 80).trimEnd()}…` : line;
      chat = { chat: { id: `chat-${this.chatRequests.length}`, title, createdAt: now, updatedAt: now }, entries: [] };
      chats.push(chat);
      events.push({ type: "chat", chatId: chat.chat.id, title });
    }
    const logged = this.logSleep(spaceId, message, now);
    const answer = this.modelSays.shift() ?? (logged ? `Logged ${logged.hours} hours of sleep.` : `Noted: ${message}`);
    chat.entries.push({ kind: "user", text: message });
    if (logged) {
      chat.entries.push({ kind: "action", ...logged.action });
      events.push({ type: "action", ...logged.action });
    }
    chat.entries.push({ kind: "model", text: answer });
    chat.chat = { ...chat.chat, updatedAt: now };
    events.push({ type: "text", text: answer }, { type: "done" });
    return events;
  }

  /**
   * What "slept 7.5 hours" logs (step 13 of docs/quantified.md), and "睡了
   * 7.5 小时", the chat's example in Chinese: 450 minutes for the person's
   * today on the space's first open Sleep that its level lets the model
   * log to, kept as an entry from the chat. Nothing where the space does
   * not let the model change things, or keeps no such Sleep.
   */
  private logSleep(spaceId: string, message: string, now: string): { hours: number; action: Extract<NumberAction, { action: "number_logged" }> } | null {
    const slept = /(?:slept|睡了)\s*(\d+(?:\.\d+)?)/i.exec(message);
    const space = this.current.spaces.find((candidate) => candidate.id === spaceId);
    const sleep = (this.numbers[spaceId] ?? []).find((metric) => metric.kind === "sleep" && metric.archivedAt === null && metric.model !== "hidden");
    if (!slept || space?.assistant !== "edit" || !sleep) return null;
    const hours = Number(slept[1]);
    const value = Math.round(hours * 60);
    if (!holds("sleep", value)) return null;
    const entry = entrySchema.parse({
      id: this.newId("e"),
      metricId: sleep.id,
      day: this.today(),
      at: null,
      value,
      currency: null,
      tag: null,
      note: null,
      source: "chat",
      createdBy: this.current.user.id,
      createdAt: now,
      updatedAt: now,
    });
    this.entries[sleep.id] = newestFirst([...(this.entries[sleep.id] ?? []), entry]);
    return {
      hours,
      action: {
        action: "number_logged",
        metricId: sleep.id,
        metricName: sleep.name,
        metricKind: sleep.kind,
        unit: null,
        currency: null,
        entryId: entry.id,
        day: entry.day,
        value,
        at: now,
      },
    };
  }

  /**
   * What the routes for groups answer, as the server would for the
   * session's person; undefined for any other address. Requests are checked
   * against the shared contract, and so are a group's people.
   */
  private answerForGroups(path: string, method: string, body: unknown): { json?: unknown; created?: boolean } | Failure | undefined {
    const refuse = (status: number, code: ApiErrorCode): Failure => ({ status, code, message: "Sample failure" });
    const me = this.current.user;
    const record = () => this.groupChanges.push(`${method} ${path} ${JSON.stringify(body ?? null)}`);

    if (path === "/api/spaces" && method === "POST") {
      record();
      const parsed = createSpaceRequestSchema.safeParse(body);
      if (!parsed.success) return refuse(400, "invalid_request");
      if (!this.current.canCreateGroups) return refuse(403, "forbidden");
      const space = {
        id: `space-${parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${this.current.spaces.length}`,
        kind: "group" as const,
        name: parsed.data.name,
        role: "owner" as const,
        assistant: "none" as const,
        members: [{ id: me.id, name: me.name, role: "owner" as const }],
      };
      this.setSession({ ...this.current, spaces: [...this.current.spaces, space] });
      this.groups[space.id] = { members: [{ ...space.members[0]!, email: me.email }], invitations: [], metrics: 0 };
      return { json: space, created: true };
    }

    const match = /^\/api\/spaces\/([^/]+)(?:\/(members|invitations|people)(?:\/([^/]+))?)?$/.exec(path);
    if (!match) return undefined;
    const [, spaceId = "", part, id] = match;
    if (part === "people" && (id !== undefined || method !== "GET")) return undefined;
    if (method !== "GET") record();
    const space = this.current.spaces.find((candidate) => candidate.id === spaceId);
    const details = this.groups[spaceId];
    // As on the server: 404 for a space not theirs, 409 for a personal one, 403 for a member. One a test did not set up is drawn from the session.
    if (part === "people") {
      if (!space) return refuse(404, "not_found");
      if (space.kind !== "group") return refuse(409, "conflict");
      if (space.role !== "owner") return refuse(403, "forbidden");
      return { json: spacePeopleSchema.parse(details ?? this.peopleFromSession(space)) };
    }
    if (!space || space.kind !== "group") return refuse(404, "not_found");
    const owner = space.role === "owner";
    const changeSpace = (change: (members: SpaceMember[]) => SpaceMember[], name = space.name) => {
      const members = change(space.members);
      const stillIn = members.some((member) => member.id === me.id);
      this.setSession({
        ...this.current,
        spaces: stillIn
          ? this.current.spaces.map((candidate) =>
              candidate.id === spaceId ? { ...candidate, name, members, role: members.find((member) => member.id === me.id)!.role } : candidate,
            )
          : this.current.spaces.filter((candidate) => candidate.id !== spaceId),
      });
    };

    if (!part && method === "PATCH") {
      const parsed = spacePatchSchema.safeParse(body);
      if (!parsed.success) return refuse(400, "invalid_request");
      if (!owner) return refuse(403, "forbidden");
      changeSpace((members) => members, parsed.data.name ?? space.name);
      return {};
    }
    if (!owner && !(part === "members" && method === "DELETE" && id === me.id)) return refuse(403, "forbidden");
    if (!details) return refuse(404, "not_found");
    if (part === "members" && !id && method === "POST") {
      const parsed = addMemberRequestSchema.safeParse(body);
      if (!parsed.success) return refuse(400, "invalid_request");
      const email = parsed.data.email.toLowerCase();
      if (!email.includes("@")) return refuse(400, "invalid_request");
      const role = parsed.data.role ?? "member";
      const known = this.people.find((person) => person.email === email);
      if (known) {
        if (space.members.some((member) => member.id === known.id)) return refuse(409, "conflict");
        changeSpace((members) => [...members, { id: known.id, name: known.name, role }]);
        details.members.push({ ...known, role });
        return { json: { outcome: "added" } };
      }
      if (!this.current.canInvitePeople) return refuse(403, "forbidden");
      if (details.invitations.some((invitation) => invitation.email === email)) return refuse(409, "conflict");
      details.invitations.push({ email, role });
      return { json: { outcome: "invited" } };
    }
    if (part === "invitations" && !id && method === "DELETE") {
      const parsed = withdrawInvitationRequestSchema.safeParse(body);
      if (!parsed.success) return refuse(400, "invalid_request");
      const before = details.invitations.length;
      details.invitations = details.invitations.filter((invitation) => invitation.email !== parsed.data.email);
      return details.invitations.length === before ? refuse(404, "not_found") : {};
    }
    // Who is in the group is the session's; its people follow it.
    const target = space.members.find((member) => member.id === id);
    const lastOwner = target?.role === "owner" && space.members.filter((member) => member.role === "owner").length === 1;
    if (part === "members" && id && method === "PATCH") {
      const parsed = memberPatchSchema.safeParse(body);
      if (!parsed.success) return refuse(400, "invalid_request");
      if (!target) return refuse(404, "not_found");
      if (lastOwner && parsed.data.role === "member") return refuse(409, "conflict");
      const role = parsed.data.role ?? target.role;
      for (const member of details.members) if (member.id === target.id) member.role = role;
      changeSpace((members) => members.map((member) => (member.id === target.id ? { ...member, role } : member)));
      return {};
    }
    if (part === "members" && id && method === "DELETE") {
      const parsed = leaveGroupRequestSchema.safeParse(body ?? {});
      if (!parsed.success) return refuse(400, "invalid_request");
      if (!target) return refuse(404, "not_found");
      // Its only member leaving deletes the group, once they have sent its name; spaces around it do not count.
      if (target.id === me.id && space.members.length === 1) {
        if (parsed.data.confirm?.trim() !== space.name.trim()) return refuse(409, "confirm_required");
        this.deleteGroup(spaceId);
        return {};
      }
      // A name sent by someone leaving asks to delete the group, which others are in now.
      if (target.id === me.id && (parsed.data.confirm?.trim() ?? "") !== "") return refuse(409, "conflict");
      if (lastOwner) return refuse(409, "conflict");
      details.members = details.members.filter((member) => member.id !== target.id);
      if (target.id === me.id && parsed.data.deleteMyEntries === true) delete this.myEntries[spaceId];
      changeSpace((members) => members.filter((member) => member.id !== target.id));
      return {};
    }
    return refuse(404, "not_found");
  }

  /**
   * The session as GET /api/session answers it: each group the person owns
   * says how many invitations it has pending, from its people, as the
   * server tells owners alone.
   */
  private sessionWithCounts(): Session {
    return {
      ...this.current,
      spaces: this.current.spaces.map((space) => {
        const details = this.groups[space.id];
        return space.kind === "group" && space.role === "owner" && details ? { ...space, pendingInvitations: details.invitations.length } : space;
      }),
    };
  }

  /** A group its only member left: it goes with everything in it, its metrics, the person's conversations and its invitations. */
  private deleteGroup(spaceId: string): void {
    for (const metric of this.metricsIn(spaceId)) delete this.entries[metric.id];
    delete this.groups[spaceId];
    delete this.numbers[spaceId];
    delete this.wealth[spaceId];
    delete this.myEntries[spaceId];
    delete this.chats[spaceId];
    this.setSession({ ...this.current, spaces: this.current.spaces.filter((space) => space.id !== spaceId) });
  }

  /** The people of a group a test gave none: its members as the session lists them, with an address each, holding nothing. */
  private peopleFromSession(space: Session["spaces"][number]): SpacePeople {
    const me = this.current.user;
    return {
      members: space.members.map((member) => {
        const known = member.id === me.id ? me : this.people.find((person) => person.id === member.id);
        return { ...member, email: known?.email ?? `${member.id}@example.com` };
      }),
      invitations: [],
      metrics: 0,
    };
  }
}

/** The first and last days of a day's month ("2026-12-15": 1 and 31 December). */
function monthOf(day: string): { from: string; to: string } {
  const first = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/** Another month ("2026-11") of a space's Spending and Income: nothing spent or earned in it, against the budgets as they are. */
function emptyMonth(month: WealthMonth, asked: string, currency: Currency): WealthMonth {
  const nothing = { byCurrency: [], sum: { currency, amount: 0, approximate: false } };
  return {
    ...monthOf(`${asked}-01`),
    flows: month.flows.map((flow) => ({
      ...flow,
      total: nothing,
      categories: flow.categories.filter((category) => category.budget !== null).map((category) => ({ ...category, spent: nothing })),
      budgets: flow.budgets && { limit: flow.budgets.limit, spent: nothing },
      outside: flow.outside && nothing,
    })),
  };
}

/** Whether one entry of a kind may hold a value, as the server checks it. */
function holds(kind: MetricKind, value: number): boolean {
  const rules = KINDS[kind];
  return value >= rules.min && value <= rules.max && (!rules.whole || Number.isInteger(value));
}

/** Entries the newest first, by day and then as written, as the routes give them. */
function newestFirst(entries: readonly Entry[]): Entry[] {
  return [...entries].sort((a, b) => b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/**
 * A Wealth of the person's own with two accounts, checking in dollars and
 * savings in yuan, at 7.2 yuan to a dollar, and three months of its line;
 * and the month's Spending in yuan, ¥155 of it, ¥35 of a food budget of
 * ¥1,000 and ¥120 outside budgets; for pages that should look lived in.
 * Checked against the contract.
 */
export function sampleWealth(today = new Date().toISOString().slice(0, 10)): Wealth {
  const account = (id: string, name: string, currency: "USD" | "CNY", type: "checking" | "savings", balance: number) => ({
    metric: {
      id,
      kind: "balance" as const,
      name,
      unit: null,
      daily: "last" as const,
      better: "higher" as const,
      target: null,
      targetPer: "day" as const,
      color: currency === "USD" ? ("green" as const) : ("purple" as const),
      model: "log" as const,
      position: 0,
      archivedAt: null,
      createdAt: "2026-09-01T08:00:00.000Z",
      updatedAt: "2026-09-01T08:00:00.000Z",
      currency,
      account: type,
      seenBy: "members" as const,
      loggers: "members" as const,
      people: [],
    },
    balance,
    day: today,
  });
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 91);
  const yuan = (amount: number) => ({ byCurrency: [{ currency: "CNY" as const, amount }], sum: { currency: "CNY" as const, amount, approximate: false } });
  return wealthSchema.parse({
    today,
    rate: 7.2,
    accounts: [account("k-sample0001", "Everyday checking", "USD", "checking", 120000), account("k-sample0002", "Savings", "CNY", "savings", 720000)],
    byCurrency: [
      { currency: "USD", assets: 120000, debts: 0, total: 120000 },
      { currency: "CNY", assets: 720000, debts: 0, total: 720000 },
    ],
    worth: { currency: "USD", assets: 220000, debts: 0, total: 220000, approximate: true },
    line: {
      range: "1y",
      currency: "USD",
      points: [
        { day: start.toISOString().slice(0, 10), value: 195500 },
        { day: today, value: 220000 },
      ],
    },
    notices: [],
    month: {
      ...monthOf(today),
      flows: [
        {
          metric: {
            ...account("k-sample0003", "Spending", "USD", "checking", 0).metric,
            kind: "spending",
            name: null,
            daily: "sum",
            better: "lower",
            color: "teal",
            currency: null,
            account: null,
          },
          total: yuan(15500),
          categories: [
            { category: "food", spent: yuan(3500), budget: { category: "food", amount: 100000, currency: "CNY" } },
            { category: "shopping", spent: yuan(12000), budget: null },
          ],
          budgets: { limit: yuan(100000), spent: yuan(3500) },
          outside: yuan(12000),
        },
      ],
    },
  });
}

/** GitHub Trending before the person turns it on. */
const GITHUB_OFF: Github = {
  on: false,
  off: false,
  languages: [],
  range: "week",
  hideDescriptions: false,
  lists: [],
  hidden: [],
  run: { running: false, done: 0, total: 0, startedAt: null, updatedAt: null, failedAt: null, due: false },
};

/**
 * The person's GitHub Trending, turned on and following Rust, fetched 12
 * minutes before `now`: three repositories a list, one of them with a long
 * name and description, as a narrow screen must hold them.
 */
export function sampleGithub(now = new Date()): Github {
  const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const repo = (id: number, fullName: string, description: string | null, stars: number) => ({
    githubId: id,
    fullName,
    description,
    language: "Rust",
    stars,
    forks: 120,
    createdAt: at(30 * 60),
  });
  const repos = [
    repo(9001, "sample-org/quill", "A sample editor", 4321),
    repo(9002, "a-sample-organisation-with-a-long-name/an-equally-long-repository-name", "A description long enough to reach past the edge of a phone's screen if nothing cut it short", 1234),
    repo(9003, "sample-org/lantern", null, 987),
  ];
  return githubSchema.parse({
    ...GITHUB_OFF,
    on: true,
    languages: ["rust"],
    lists: (["day", "week", "month"] as const).flatMap((range) => (["", "rust"] as const).map((language) => ({ range, language, repos }))),
    run: { running: false, done: 6, total: 6, startedAt: at(13), updatedAt: at(12), failedAt: null, due: false },
  });
}

/** Two people on the stand-in server besides the signed-in one: the family's other members. */
export const LIN: KnownPerson = { id: "user-2", name: "Lin Example", email: "lin@example.com" };
export const KIM: KnownPerson = { id: "user-3", name: "Kim Example", email: "kim@example.com" };

/**
 * The signed-in person as the server's owner, who owns the family: Lin and
 * Kim are members, and Pat is invited and has not arrived. The family holds
 * no metric unless a test says so.
 */
export function ownAFamily(api: FakeApi, user: Partial<Session["user"]> = {}): void {
  const session = emptySession(user);
  const me = { id: session.user.id, name: session.user.name, email: session.user.email };
  api.people = [LIN, KIM];
  api.setSession({
    ...session,
    canCreateGroups: true,
    canInvitePeople: true,
    spaces: [
      ...session.spaces,
      {
        id: FAMILY_SPACE,
        kind: "group",
        name: "Family",
        role: "owner",
        assistant: "none",
        members: [
          { id: me.id, name: me.name, role: "owner" },
          { id: LIN.id, name: LIN.name, role: "member" },
          { id: KIM.id, name: KIM.name, role: "member" },
        ],
      },
    ],
  });
  api.groups[FAMILY_SPACE] = {
    members: [
      { ...me, role: "owner" },
      { ...LIN, role: "member" },
      { ...KIM, role: "member" },
    ],
    invitations: [{ email: "pat@example.com", role: "member" }],
    metrics: 0,
  };
}

export const test = base.extend<{ api: FakeApi }>({
  api: async ({ page }, use) => {
    const api = new FakeApi();
    await api.install(page);
    await use(api);
  },
});

export { expect };

/** What this browser keeps of Hearth in IndexedDB: its waiting entries' keys, and whose copy it holds with how many metrics. */
export async function onDevice(page: Page): Promise<{ waiting: string[]; kept: { userId: string; metrics: number } | null }> {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((database) => database.name === "hearth")) return { waiting: [], kept: null };
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("hearth");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error("IndexedDB could not be opened."));
    });
    const all = <T>(store: string) =>
      new Promise<T[]>((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result as T[]);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB could not be read."));
      });
    const waiting = await all<{ id: string }>("waiting");
    const [kept] = await all<{ userId: string; metrics: unknown[] }>("kept");
    db.close();
    return { waiting: waiting.map((item) => item.id), kept: kept ? { userId: kept.userId, metrics: kept.metrics.length } : null };
  });
}

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

/**
 * Nothing may reach past the edge of the screen. The document's own width
 * says nothing about that: the shell clips what does not fit and the content
 * area scrolls by itself, so the page never grows. Each part is measured.
 *
 * What is inside an element meant to scroll sideways by itself is left to
 * that element, which must still fit: `scrollers` names such elements by
 * selector. The shell has none today.
 */
export async function expectNothingPastTheEdge(page: Page, scrollers: readonly string[] = []): Promise<void> {
  const problems = await page.evaluate((selectors) => {
    const width = document.documentElement.clientWidth;
    const found: string[] = [];
    if (document.documentElement.scrollWidth > width) found.push("the document scrolls sideways");
    const main = document.querySelector("main#content");
    if (!main) found.push("there is no main#content");
    else if (main.scrollWidth > main.clientWidth) found.push("the content area scrolls sideways");
    for (const element of document.querySelectorAll("header, header *, main#content *, nav, nav *")) {
      if (selectors.some((selector) => element.parentElement?.closest(selector))) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.left < -0.5 || box.right > width + 0.5) {
        const text = (element.textContent ?? "").trim().slice(0, 40);
        found.push(`<${element.tagName.toLowerCase()}> "${text}" spans ${box.left} to ${box.right}`);
      }
    }
    return found;
  }, scrollers);
  expect(problems).toEqual([]);
}
