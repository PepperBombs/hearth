/**
 * Types and schemas shared by the server and the web app.
 * This file is the contract between them: change it first, then both sides.
 */
import { z } from "zod";

export const LOCALES = ["en", "zh"] as const;
export const localeSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof localeSchema>;

export const THEMES = ["light", "dark", "system"] as const;
export const themeSchema = z.enum(THEMES);
export type Theme = z.infer<typeof themeSchema>;

/** Text supplied in every supported language. */
export type Localized = Record<Locale, string>;

/**
 * A value that survives being sent as JSON. An object may leave a property
 * undefined; it is then left out, as `JSON.stringify` does.
 */
export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json | undefined };

/** A space owns data. Each person has one personal space; a group space is a family or team. */
export const spaceKindSchema = z.enum(["personal", "group"]);
export type SpaceKind = z.infer<typeof spaceKindSchema>;

/**
 * A person's role in a space. Owners manage members and what they can access.
 * A personal space has one member, its owner. A group may have several owners
 * and always keeps at least one.
 */
export const SPACE_ROLES = ["owner", "member"] as const;
export const spaceRoleSchema = z.enum(SPACE_ROLES);
export type SpaceRole = z.infer<typeof spaceRoleSchema>;

/** Read only, or read and change: what the assistant may do in a space, when it may do anything. */
export const ACCESS_LEVELS = ["view", "edit"] as const;
export const accessLevelSchema = z.enum(ACCESS_LEVELS);
export type AccessLevel = z.infer<typeof accessLevelSchema>;

/**
 * What a space's owners let the assistant, each person's own model in the
 * chat, do there: nothing ("none"), read only ("view") or read and change
 * ("edit").
 */
export const MEMBER_ACCESS_LEVELS = ["none", ...ACCESS_LEVELS] as const;
export const memberAccessSchema = z.enum(MEMBER_ACCESS_LEVELS);
export type MemberAccess = z.infer<typeof memberAccessSchema>;

/**
 * How a person reads and types numbers (docs/quantified.md, "Days, weeks and
 * units"): metric, or US (pounds and miles). What is stored is always metric.
 */
export const UNITS = ["metric", "us"] as const;
export const unitsSchema = z.enum(UNITS);
export type Units = z.infer<typeof unitsSchema>;

/** The currencies Hearth keeps money in and adds up: US dollars and Chinese yuan. */
export const CURRENCIES = ["USD", "CNY"] as const;
export const currencySchema = z.enum(CURRENCIES);
export type Currency = z.infer<typeof currencySchema>;

/**
 * The name of an IANA time zone, such as "Asia/Shanghai" or "Etc/GMT+8": a
 * letter first, then letters, digits, "/", "_", "-" or "+", so never an
 * offset such as "+08:00". The server takes only one its own Intl knows.
 */
export const timeZoneSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/, "Not the name of a time zone, such as Asia/Shanghai.");

export const userSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  locale: localeSchema,
  theme: themeSchema,
  /**
   * The time zone the person's days follow, such as "Asia/Shanghai": what
   * "today" is for them on every device (docs/quantified.md, "Days, weeks
   * and units"). Null until it is first set, and until then a day is UTC's
   * (`timeZoneOf`). The web app sets it from the browser while it is unset,
   * and asks before following a device in another zone.
   */
  timeZone: z.string().nullable(),
  /** How numbers are shown to them and read from them. */
  units: unitsSchema,
  /** Body weight in jin (斤, half a kilogram), whatever `units` says. */
  jin: z.boolean(),
  /** The currency totals of money are shown in; null until they choose one, and then by their language (`currencyOf`). */
  currency: currencySchema.nullable(),
  /**
   * "Hide me from every leaderboard" (docs/quantified.md, "Leaderboard"):
   * while it is true nobody else sees a place of theirs on any group's
   * leaderboard, as if they had put nothing on. Their choices are kept,
   * and shown again once it is false.
   */
  leaderboardsHidden: z.boolean(),
});
export type User = z.infer<typeof userSchema>;

/** The zone a person's days follow: theirs, or UTC until it is set. */
export function timeZoneOf(user: Pick<User, "timeZone">): string {
  return user.timeZone ?? "UTC";
}

/** The currency a person's totals of money are shown in: theirs, or until they choose one, yuan in Chinese and dollars in English. */
export function currencyOf(user: Pick<User, "currency" | "locale">): Currency {
  return user.currency ?? (user.locale === "zh" ? "CNY" : "USD");
}

/** Someone in a space, as the other people in it see them: no email address. */
export const spaceMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: spaceRoleSchema,
});
export type SpaceMember = z.infer<typeof spaceMemberSchema>;

/** A space as one of its members sees it. */
export const spaceSchema = z.object({
  id: z.string(),
  kind: spaceKindSchema,
  /** Empty for a personal space; the interface shows a translated "Personal" label instead. */
  name: z.string(),
  /** The role of the person the session is for. */
  role: spaceRoleSchema,
  /** Everyone in the space, that person included, in the order they joined. */
  members: z.array(spaceMemberSchema),
  /**
   * What the assistant, each person's own model in the chat, may do here
   * for the people in it, as the space's owners chose: "none" (off, where
   * every space starts), "view" (read only: its tools read the metrics at
   * "Log and read") or "edit" (read and change: they log, change what the
   * conversation logged and add metrics too), each metric's own level
   * (`Metric.model`) saying the rest (docs/chat.md).
   */
  assistant: memberAccessSchema,
  /**
   * How many people are invited to the group and have not arrived yet. Only
   * for a group's owners, who see who they are; left out for a member and
   * for a personal space.
   */
  pendingInvitations: z.number().int().nonnegative().optional(),
});
export type Space = z.infer<typeof spaceSchema>;

/** GET /api/session */
export const sessionSchema = z.object({
  user: userSchema,
  spaces: z.array(spaceSchema),
  /**
   * Whether this person may create a group, and whether they may add someone
   * to a group who is not on this server yet. The server decides, by one
   * policy and one setting: the server's owner alone unless that setting
   * opens both to everyone on the server. The interface reads these instead
   * of deciding for itself, so that the rule can change on the server.
   */
  canCreateGroups: z.boolean(),
  canInvitePeople: z.boolean(),
  /** Short commit hash of the running build, or "dev". */
  version: z.string(),
});
export type Session = z.infer<typeof sessionSchema>;

/**
 * PATCH /api/me: any of these, and what is left out stays as it is. Answers
 * with the user as they now are. A time zone the server's Intl does not
 * know is refused (400). A zone or a currency, once set, is changed but
 * never unset. `leaderboardsHidden` is "Hide me from every leaderboard"
 * and "Show me again": it takes effect at once, and keeps their choices.
 */
export const preferencesPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    locale: localeSchema,
    theme: themeSchema,
    timeZone: timeZoneSchema,
    units: unitsSchema,
    jin: z.boolean(),
    currency: currencySchema,
    leaderboardsHidden: z.boolean(),
  })
  .partial()
  .strict();
export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;

export const API_ERROR_CODES = [
  "unauthenticated",
  "not_a_member",
  /** Signed in and a member, but not allowed to do this, for example a plain member changing what only a group's owners change. */
  "forbidden",
  "invalid_request",
  /** Also the answer for a space or a conversation the person may not see, so that its existence is not revealed. */
  "not_found",
  /** The request is well formed but cannot be carried out as things stand, for example adding someone who is in the group already. */
  "conflict",
  /**
   * The request deletes something for good and did not confirm it: leaving
   * a group whose only member is the person leaving, which deletes the
   * group, or deleting a metric with its history, without their names; or
   * "Delete all my numbers" without `confirm: true`.
   */
  "confirm_required",
  "internal",
] as const;
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    /**
     * Where in the request the refusal is, when it is about one thing in it:
     * the property's name, such as "day" or "value" (a path such as
     * "balances.0.value" inside a list). Since the message is English, a page
     * words the code and its place in the person's language. Left out when
     * the refusal is about the request as a whole.
     */
    place: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
export type ApiErrorCode = ApiError["error"]["code"];

/**
 * The header a device sends with each log it kept for a person and sends
 * later (docs/quantified.md, "Offline, a cold start, and signing in"): the
 * ID of the person who logged it. Answered 401 (`unauthenticated`), as a
 * sign-in that has ended, when the request is signed in as anyone else,
 * such as someone who signed in on the device since: the log waits there
 * for its own person, rather than be kept as another's or turned down.
 */
export const LOGGED_BY_HEADER = "X-Hearth-Logged-By";

/** GET /api/health */
export const healthSchema = z.object({ ok: z.literal(true), version: z.string() });
export type Health = z.infer<typeof healthSchema>;

/* -------------------------------------------------------------------------
 * Spaces and the people in them
 *
 * Request bodies refuse properties they do not know, so a misspelt one is an
 * error and not silently ignored. Where a route has no response schema here,
 * its body is not part of the contract: the web app reloads the session
 * instead of reading it.
 * ---------------------------------------------------------------------- */

const spaceNameSchema = z.string().trim().min(1).max(80);

/**
 * POST /api/spaces: create a group. The caller becomes its first owner.
 * Only someone the session says `canCreateGroups` may (403 `forbidden`
 * otherwise). Answers 201 with the new space as the session lists it
 * (`spaceSchema`).
 */
export const createSpaceRequestSchema = z.strictObject({ name: spaceNameSchema });
export type CreateSpaceRequest = z.infer<typeof createSpaceRequestSchema>;

/**
 * PATCH /api/spaces/:spaceId: rename a group. Owners only. A personal space
 * has no name of its own, so renaming one answers 409 `conflict`. Answers
 * 204 with no body.
 */
export const spacePatchSchema = z.strictObject({ name: spaceNameSchema }).partial();
export type SpacePatch = z.infer<typeof spacePatchSchema>;

/**
 * PUT /api/spaces/:spaceId/assistant: what an assistant may do in the space
 * (the session's `Space.assistant`). Owners only, of a personal space too;
 * 403 `forbidden` for a member, 404 for anyone else. Answers 204 with no
 * body.
 */
export const assistantLevelRequestSchema = z.strictObject({ level: memberAccessSchema });
export type AssistantLevelRequest = z.infer<typeof assistantLevelRequestSchema>;

/**
 * POST /api/spaces/:spaceId/members. Owners of a group only; a personal
 * space has no other members (409 `conflict`).
 *
 * Someone already on the server becomes a member at once. Anyone else is
 * invited, if the caller may invite people (the session's
 * `canInvitePeople`; 403 `forbidden` otherwise), and becomes a member with
 * this role when they first arrive. The server decides whether the address
 * is one it accepts (400 `invalid_request` otherwise) and stores it in its
 * one spelling. Someone who is already in the group, or already invited to
 * it, answers 409 `conflict`.
 */
export const addMemberRequestSchema = z.strictObject({
  email: z.string().trim().min(1).max(254),
  /** Left out: "member". */
  role: spaceRoleSchema.optional(),
});
export type AddMemberRequest = z.infer<typeof addMemberRequestSchema>;

/** What became of the address: "added" as a member now, or "invited" until they first arrive. */
export const addMemberResponseSchema = z.object({ outcome: z.enum(["added", "invited"]) });
export type AddMemberResponse = z.infer<typeof addMemberResponseSchema>;

/**
 * PATCH /api/spaces/:spaceId/members/:userId. Owners of a group only.
 * Taking "owner" away from the last owner of a space answers 409
 * `conflict`. Answers 204 with no body.
 *
 * DELETE on the same address (an owner, or the member themselves, which is
 * leaving the group) answers 204 with no body; see `leaveGroupRequestSchema`
 * for its body.
 */
export const memberPatchSchema = z.strictObject({ role: spaceRoleSchema }).partial();
export type MemberPatch = z.infer<typeof memberPatchSchema>;

/**
 * DELETE /api/spaces/:spaceId/members/:userId: remove a member, or leave
 * (the address names the person asking). The body may be left out.
 *
 * - The last owner cannot be removed, nor leave while anyone else is in the
 *   group (409 `conflict`): someone else must be made an owner first.
 * - Nobody leaves their personal space (409 `conflict`).
 * - When the person leaving is the group's only member, leaving deletes the
 *   group for good, with everything in it: everyone's conversations there,
 *   its metrics with their history (`SpacePeople.metrics`), what the
 *   deleted apps left in it, and its pending invitations (an address whose
 *   last invitation that was is no longer let onto the server). `confirm`
 *   must then be the group's name as the session gives it; spaces around
 *   either do not count. Without it, or with another text, the answer is
 *   409 `confirm_required` and nothing changes.
 * - Someone leaving who sends a `confirm` that is not empty, while anyone
 *   else is in the group, is refused (409 `conflict`) and nothing changes:
 *   they were told leaving deletes the group, and someone has joined since.
 *   Removing someone else ignores `confirm`.
 * - What a person logged in the group's Wealth stays with the group when
 *   they leave, shown as by "a former member", unless they leave with
 *   `deleteMyEntries`: then every entry they wrote there goes with them
 *   (`GET /api/spaces/:spaceId/my-entries` counts them for the dialog).
 *   Removing someone else ignores it: an owner deletes entries one by one.
 */
export const leaveGroupRequestSchema = z.strictObject({
  confirm: z.string().max(200).optional(),
  deleteMyEntries: z.boolean().optional(),
});
export type LeaveGroupRequest = z.infer<typeof leaveGroupRequestSchema>;

/**
 * DELETE /api/spaces/:spaceId/invitations: take back the invitation of
 * someone who has not arrived yet. Owners of the group only. Answers 204
 * with no body, and 404 when the group has no invitation for the address.
 * When it was the address's last invitation to a group, the person is no
 * longer let onto the server either.
 */
export const withdrawInvitationRequestSchema = z.strictObject({ email: z.string().trim().min(1).max(254) });
export type WithdrawInvitationRequest = z.infer<typeof withdrawInvitationRequestSchema>;

/** A member as the owners of a space see them. */
export const spaceMemberDetailSchema = spaceMemberSchema.extend({
  email: z.string(),
});
export type SpaceMemberDetail = z.infer<typeof spaceMemberDetailSchema>;

/** Someone added to a group who has not arrived on the server yet. */
export const spaceInvitationSchema = z.object({
  email: z.string(),
  role: spaceRoleSchema,
});
export type SpaceInvitation = z.infer<typeof spaceInvitationSchema>;

/**
 * GET /api/spaces/:spaceId/people: everyone in a group with their address,
 * and the people invited who have not arrived yet, for its owners (403
 * `forbidden` for a member, 404 for anyone else, 409 `conflict` for a
 * personal space). Members in the order they joined, invitations in the
 * order they were made.
 */
export const spacePeopleSchema = z.object({
  members: z.array(spaceMemberDetailSchema),
  invitations: z.array(spaceInvitationSchema),
  /**
   * How many metrics the group holds, its Wealth's (docs/quantified.md,
   * "Wealth"): deleting the group deletes them with their history. 0 when
   * it holds none.
   */
  metrics: z.number().int().nonnegative(),
});
export type SpacePeople = z.infer<typeof spacePeopleSchema>;

// ---------------------------------------------------------------------------
// Each person's own model, and the chat with it (docs/chat.md)
// ---------------------------------------------------------------------------

/**
 * How Hearth talks to a model: "openai" for any service that answers like
 * OpenAI's chat completions (DeepSeek, OpenAI, Kimi, Qwen, OpenRouter and
 * others), "anthropic" for Claude through Anthropic's own API.
 */
export const MODEL_PROTOCOLS = ["openai", "anthropic"] as const;
export const modelProtocolSchema = z.enum(MODEL_PROTOCOLS);
export type ModelProtocol = z.infer<typeof modelProtocolSchema>;

/** GET /api/me/model: what the person saved, without the key, or null. */
export const modelSettingsSchema = z.object({
  protocol: modelProtocolSchema,
  baseUrl: z.string(),
  model: z.string(),
  /** Whether a key is saved. The key itself never leaves the server. */
  hasKey: z.boolean(),
});
export type ModelSettings = z.infer<typeof modelSettingsSchema>;

/**
 * PUT /api/me/model. Without `apiKey`, the key saved before is kept, so
 * that changing the model does not ask for the key again.
 */
export const modelSettingsRequestSchema = z.strictObject({
  protocol: modelProtocolSchema,
  baseUrl: z.string().trim().min(1).max(300),
  model: z.string().trim().min(1).max(100),
  apiKey: z.string().trim().min(1).max(1000).optional(),
});
export type ModelSettingsRequest = z.infer<typeof modelSettingsRequestSchema>;

/**
 * One message of the conversation as the model is given it: plain text.
 * The server builds these from the conversation it keeps (`historyFor` in
 * packages/server/src/model/chats.ts).
 */
export const chatMessageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

/**
 * POST /api/chat: the person's new message, in a conversation of theirs in
 * the space, or in a new one when `chatId` is left out. The server keeps the
 * conversation and gives the model what was said before.
 */
export const chatRequestSchema = z.strictObject({
  spaceId: z.string().min(1).max(100),
  chatId: z.string().min(1).max(100).optional(),
  message: z.string().trim().min(1).max(20_000),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

/** What happened when the chat ended without an answer. */
export const CHAT_FAILURES = [
  "no_model",
  "no_key",
  "no_secret",
  "model_refused_key",
  "model_failed",
  "model_declined",
  "too_many_steps",
  "assistant_off",
] as const;
export type ChatFailure = (typeof CHAT_FAILURES)[number];

/** A conversation as its list shows it. Its title is the start of its first message. */
export const chatSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.string(),
  /** When something was last said in it. */
  updatedAt: z.string(),
});
export type ChatSummary = z.infer<typeof chatSummarySchema>;

/** GET /api/spaces/:spaceId/chats: the person's own conversations there, the one used last first. */
export const chatListSchema = z.object({ chats: z.array(chatSummarySchema) });
export type ChatList = z.infer<typeof chatListSchema>;

// A kept conversation's entries (`chatEntrySchema`) and the chat's events
// (`chatEventSchema`) are below the numbers, whose kinds and periods the
// model's actions name: "The chat's entries and events".

// ---------------------------------------------------------------------------
// Numbers: metrics, their entries and their day values (docs/quantified.md,
// "Concepts", "Days, weeks and units", "Numbers" and "Routes")
// ---------------------------------------------------------------------------

/**
 * The kinds of metric. A kind fixes the unit a metric's values are stored
 * and travel in, how a day's entries add up (but for "own", chosen when it
 * is made), and which way is better at first (`KINDS`).
 */
export const METRIC_KINDS = [
  "sleep",
  "steps",
  "weight",
  "workout",
  "mood",
  "focus",
  "study",
  "active_energy",
  "exercise",
  "distance",
  "resting_heart_rate",
  "heart_rate_variability",
  "mindful_minutes",
  "spending",
  "income",
  "balance",
  "own",
] as const;
export const metricKindSchema = z.enum(METRIC_KINDS);
export type MetricKind = z.infer<typeof metricKindSchema>;

/**
 * Wealth's kinds: an account's balance, Spending and Income, kept in cents
 * or fen. The only kinds a group keeps (decision 9: the database refuses
 * any other there). Balances came with Wealth (step 6 of
 * docs/quantified.md), Spending and Income with step 7; migration 15 moved
 * Money's expenses and income into them.
 */
export const WEALTH_KINDS = ["balance", "spending", "income"] as const satisfies readonly MetricKind[];

/** Wealth's kinds whose entries each keep the currency they were spent or earned in: what goes out, and what comes in. */
export const FLOW_KINDS = ["spending", "income"] as const satisfies readonly MetricKind[];
export type FlowKind = (typeof FLOW_KINDS)[number];

/**
 * The categories of spending and of income, as Money had them (15 and 7):
 * keys, named in both languages by the web app. An entry's category is its
 * `tag`, and may be any other text too (Money took any), which is shown as
 * written.
 */
export const SPENDING_CATEGORIES = [
  "food",
  "groceries",
  "housing",
  "utilities",
  "transport",
  "shopping",
  "health",
  "entertainment",
  "travel",
  "education",
  "kids",
  "gifts",
  "insurance",
  "taxes",
  "other",
] as const;
export const INCOME_CATEGORIES = ["salary", "bonus", "investment", "interest", "gift_received", "refund", "other_income"] as const;
export type SpendingCategory = (typeof SPENDING_CATEGORIES)[number];
export type IncomeCategory = (typeof INCOME_CATEGORIES)[number];

/** The types of account, as Money had them (docs/quantified.md, "Wealth"). */
export const ACCOUNT_TYPES = ["cash", "checking", "savings", "credit", "investment", "loan", "other"] as const;
export const accountTypeSchema = z.enum(ACCOUNT_TYPES);
export type AccountType = z.infer<typeof accountTypeSchema>;

/**
 * The types whose balance is what is owed: typed as an amount owed, kept
 * below zero, and listed under "Credit cards and loans", as in Money.
 */
export const OWED_TYPES = ["credit", "loan"] as const satisfies readonly AccountType[];

/**
 * Who in a group sees one of its money metrics: every member ("members",
 * where every metric starts, and always in a personal space), its owners
 * alone ("owners"), or its owners and the people the metric lists
 * ("listed").
 */
export const SEEN_BY = ["members", "owners", "listed"] as const;
export const seenBySchema = z.enum(SEEN_BY);
export type SeenBy = z.infer<typeof seenBySchema>;

/**
 * Who logs one of a group's money metrics, among those who see it: all of
 * them ("members"), or its owners ("owners") and each person the metric
 * lists with `mayLog`. Owners always do.
 */
export const LOGGERS = ["members", "owners"] as const;
export const loggersSchema = z.enum(LOGGERS);
export type Loggers = z.infer<typeof loggersSchema>;

/**
 * A member of a group, besides its owners, named on one of its money
 * metrics: one who sees it where it is seen by "listed" people, and who
 * logs it where its owners log it (`mayLog`). Leaving the group takes them
 * off.
 */
export const metricPersonSchema = z.object({ userId: z.string(), mayLog: z.boolean() });
export type MetricPerson = z.infer<typeof metricPersonSchema>;

/** How a day's entries add up: their sum, their mean, or the value written last. */
export const DAILY = ["sum", "mean", "last"] as const;
export const dailySchema = z.enum(DAILY);
export type Daily = z.infer<typeof dailySchema>;

/** Which way of a metric's values is better, if either. */
export const BETTER = ["higher", "lower", "neither"] as const;
export const betterSchema = z.enum(BETTER);
export type Better = z.infer<typeof betterSchema>;

/**
 * A day, a week (from Monday) or a month (from the 1st), by the person's own
 * dates: what a metric's target is per, and what its day values are added
 * up by.
 */
export const PERIODS = ["day", "week", "month"] as const;
export const periodSchema = z.enum(PERIODS);
export type Period = z.infer<typeof periodSchema>;

/**
 * What the person's own model may do with a metric (decision 11): nothing
 * ("hidden"), log to it ("log", where every metric starts), or log to it
 * and read it ("read").
 */
export const MODEL_LEVELS = ["hidden", "log", "read"] as const;
export const modelLevelSchema = z.enum(MODEL_LEVELS);
export type ModelLevel = z.infer<typeof modelLevelSchema>;

/**
 * The colours a metric may have: the seven colours of the web app's kit
 * (`COLORS` in packages/web/src/ui/palette.ts, which a test there holds
 * equal to this list).
 */
export const METRIC_COLORS = ["green", "purple", "teal", "amber", "pink", "orange", "blue"] as const;
export const metricColorSchema = z.enum(METRIC_COLORS);
export type MetricColor = z.infer<typeof metricColorSchema>;

/** The unit a kind's values are stored and travel in; the web app converts them for the reader (`users.units`, `jin`). */
export type StoredUnit = "minutes" | "count" | "kg" | "score" | "kcal" | "km" | "bpm" | "ms" | "cents";

/** What a kind fixes. */
export type KindRules = {
  /** The unit stored; null for "own", whose values are as typed, with a label of the person's (`unit`). */
  stored: StoredUnit | null;
  /** How a day adds up; null for "own", which the person chooses when they make it ("sum" if they do not). */
  daily: Daily | null;
  /** Which way is better at first; the person may change it. */
  better: Better;
  /** The lowest and the highest value one entry may hold, in the stored unit. */
  min: number;
  max: number;
  /** Whether an entry holds a whole number: a count, a mood's face, or cents. */
  whole: boolean;
};

/** Under 10^12 cents or fen, as Money kept them (docs/quantified.md, "Limits"). */
const MONEY_MAX = 999_999_999_999;
/** A day has 1440 minutes. */
const A_DAY = 1440;

/**
 * Every kind's rules (docs/quantified.md, "Concepts"). An entry's value
 * outside its kind's range is refused (400 at `value`): steps up to
 * 200,000 an entry, weight 2 to 400 kg, minutes up to a day's 1440, money
 * under 10^12 in its currency.
 */
export const KINDS = {
  sleep: { stored: "minutes", daily: "sum", better: "higher", min: 0, max: A_DAY, whole: false },
  steps: { stored: "count", daily: "sum", better: "higher", min: 0, max: 200_000, whole: true },
  weight: { stored: "kg", daily: "last", better: "neither", min: 2, max: 400, whole: false },
  workout: { stored: "minutes", daily: "sum", better: "higher", min: 0, max: A_DAY, whole: false },
  mood: { stored: "score", daily: "mean", better: "higher", min: 1, max: 5, whole: true },
  focus: { stored: "minutes", daily: "sum", better: "higher", min: 0, max: A_DAY, whole: false },
  study: { stored: "minutes", daily: "sum", better: "higher", min: 0, max: A_DAY, whole: false },
  active_energy: { stored: "kcal", daily: "sum", better: "higher", min: 0, max: 20_000, whole: false },
  exercise: { stored: "minutes", daily: "sum", better: "higher", min: 0, max: A_DAY, whole: false },
  distance: { stored: "km", daily: "sum", better: "higher", min: 0, max: 1000, whole: false },
  resting_heart_rate: { stored: "bpm", daily: "mean", better: "lower", min: 20, max: 250, whole: false },
  heart_rate_variability: { stored: "ms", daily: "mean", better: "higher", min: 0, max: 1000, whole: false },
  mindful_minutes: { stored: "minutes", daily: "sum", better: "higher", min: 0, max: A_DAY, whole: false },
  spending: { stored: "cents", daily: "sum", better: "lower", min: 0, max: MONEY_MAX, whole: true },
  income: { stored: "cents", daily: "sum", better: "higher", min: 0, max: MONEY_MAX, whole: true },
  balance: { stored: "cents", daily: "last", better: "higher", min: -MONEY_MAX, max: MONEY_MAX, whole: true },
  own: { stored: null, daily: null, better: "higher", min: -MONEY_MAX, max: MONEY_MAX, whole: false },
} as const satisfies Record<MetricKind, KindRules>;

/** A day as an entry keeps it, the writer's own date: "2026-12-01", a date that exists (never 30 February). */
export const daySchema = z.iso.date();

/**
 * Text a request carries into a column of numbers whose length the database
 * checks: never with a NUL character, since SQLite's length() stops at the
 * first one, so the database would refuse what the schema let through (an
 * error of the server's, 500, in place of a refusal) or measure it wrong.
 */
const withoutNul = (schema: z.ZodString) =>
  schema.refine((text) => !text.includes("\u0000"), { message: "Text may not hold a NUL character." });

/** A metric's name in the person's own words, never translated. */
export const metricNameSchema = withoutNul(z.string().trim().min(1).max(60));
/** The label of a metric of one's own for its values, which nothing converts. */
export const metricUnitSchema = withoutNul(z.string().trim().min(1).max(16));
/** An entry's category, or a workout's name. */
export const tagSchema = withoutNul(z.string().trim().min(1).max(40));
/** An entry's note; an empty one is none. */
export const noteSchema = withoutNul(z.string().trim().max(500));
/** A target, in the stored unit, per day, week or month. */
const targetSchema = z.number().min(0).max(MONEY_MAX);

/**
 * A metric: one thing tracked in one space (docs/quantified.md,
 * "Concepts"). Its values travel in its kind's stored unit
 * (`KINDS[kind].stored`).
 */
export const metricSchema = z.object({
  /** "k-" and ten letters and digits. */
  id: z.string(),
  kind: metricKindSchema,
  /** The person's own words, never translated; null: the kind's name, in the reader's language. */
  name: z.string().nullable(),
  /** For "own" alone: the label its values are shown with, which nothing converts; null: none. */
  unit: z.string().nullable(),
  daily: dailySchema,
  better: betterSchema,
  /** In the stored unit, per `targetPer`; null: none. */
  target: z.number().nullable(),
  targetPer: periodSchema,
  color: metricColorSchema,
  model: modelLevelSchema,
  /** Its place among the space's metrics, lowest first. */
  position: z.number().int(),
  /** When it was archived; null while it is open. */
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** A balance's: the currency of its account, which its values are in; null for every other kind. */
  currency: currencySchema.nullable(),
  /** A balance's: the type of its account; null for every other kind. */
  account: accountTypeSchema.nullable(),
  /** Who sees it; always "members" in a personal space. */
  seenBy: seenBySchema,
  /** Who logs it, among those who see it; always "members" in a personal space. */
  loggers: loggersSchema,
  /** The members, besides the group's owners, named on it (see `MetricPerson`); empty in a personal space. */
  people: z.array(metricPersonSchema),
});
export type Metric = z.infer<typeof metricSchema>;

/**
 * GET /api/spaces/:spaceId/metrics: the space's metrics the person may see,
 * archived ones too, in their order (`position`, then the oldest first).
 * 404 for a space they are not in.
 */
export const metricListSchema = z.object({ metrics: z.array(metricSchema) });
export type MetricList = z.infer<typeof metricListSchema>;

/**
 * The members a group's owners name on one of its money metrics, each at
 * most once: who sees it where it is seen by "listed" people, and who logs
 * it where its owners log it (`mayLog`). Each must be in the group and not
 * one of its owners, who see and log every metric of it already.
 */
const metricPeopleSchema = z
  .array(z.strictObject({ userId: z.string().min(1).max(100), mayLog: z.boolean() }))
  .max(100)
  .refine((people) => new Set(people.map((person) => person.userId)).size === people.length, {
    message: "A person is named at most once.",
  });

/**
 * POST /api/spaces/:spaceId/metrics: a new metric in the person's own space,
 * or, by its owners, one of a group's Wealth: an account, Spending or
 * Income (docs/quantified.md, "Wealth"). `unit` and `daily` are for "own"
 * alone, which also needs a `name`: every other kind fixes them, and a
 * `daily` other than its kind's, or any `unit`, is refused (400). An account
 * (kind "balance") needs a `name` and its `currency`, and takes its
 * `account` type ("other" when left out); no other kind takes either, since
 * each entry of Spending and Income keeps its own currency. In a group it
 * also takes who sees it (`seenBy`, "members" when left out), who logs it
 * (`loggers`, "members") and the `people` named on it; in a personal space
 * none of those but their defaults. Left out: the kind's name and way that
 * is better, no target, a target per day, the colour fewest of the space's
 * open metrics have, and "log". Answers 201 with `{ id }`. Refused: 400 for
 * a kind the space does not keep (at `kind`: a group keeps Wealth's alone),
 * 403 for a member of a group, 404 for a space the person is not in, 409
 * when the space holds 100 metrics. No text holds a NUL character.
 */
export const createMetricRequestSchema = z.strictObject({
  kind: metricKindSchema,
  name: metricNameSchema.optional(),
  unit: metricUnitSchema.optional(),
  daily: dailySchema.optional(),
  better: betterSchema.optional(),
  target: targetSchema.optional(),
  targetPer: periodSchema.optional(),
  color: metricColorSchema.optional(),
  model: modelLevelSchema.optional(),
  currency: currencySchema.optional(),
  account: accountTypeSchema.optional(),
  seenBy: seenBySchema.optional(),
  loggers: loggersSchema.optional(),
  people: metricPeopleSchema.optional(),
});
export type CreateMetricRequest = z.infer<typeof createMetricRequestSchema>;

export const createMetricResponseSchema = z.object({ id: z.string() });
export type CreateMetricResponse = z.infer<typeof createMetricResponseSchema>;

/**
 * PATCH /api/spaces/:spaceId/metrics/:metricId: any of these, and what is
 * left out stays. A null name goes back to the kind's (400 for "own", which
 * has none, and for an account, which keeps one), a null target to none;
 * `archived` archives it or opens it again. An account's type changes
 * (`account`), its currency never. In a group, who sees it, who logs it and
 * the people named on it change too (`people` replaces them all); in a
 * personal space they stay at their defaults. Its kind and how its day adds
 * up never change. Answers with the metric as it now is. By the person in
 * their own space, a group's owners in a group (403 for a member); 404 for
 * a metric they do not see.
 */
export const metricPatchSchema = z
  .strictObject({
    name: metricNameSchema.nullable(),
    target: targetSchema.nullable(),
    targetPer: periodSchema,
    better: betterSchema,
    color: metricColorSchema,
    model: modelLevelSchema,
    position: z.number().int().min(0).max(10_000),
    archived: z.boolean(),
    account: accountTypeSchema,
    seenBy: seenBySchema,
    loggers: loggersSchema,
    people: metricPeopleSchema,
  })
  .partial();
export type MetricPatch = z.infer<typeof metricPatchSchema>;

/**
 * DELETE /api/spaces/:spaceId/metrics/:metricId: the metric with its whole
 * history, for good. `confirm` is its name, trimmed and case for case, or
 * for a metric with no name of its own (one shown by its kind's name, in
 * the reader's language) its kind, such as "sleep"; without it, or with
 * anything else, the answer is 409 `confirm_required`, and nothing
 * changes. Who may, as for a change. Answers 204.
 */
export const deleteMetricRequestSchema = z.strictObject({ confirm: z.string().max(200).optional() });
export type DeleteMetricRequest = z.infer<typeof deleteMetricRequestSchema>;

/** One entry: one value on one day, from one source. */
export const entrySchema = z.object({
  /** "e-" and ten letters and digits, made by the server. */
  id: z.string(),
  metricId: z.string(),
  /** The writer's own date. */
  day: z.string(),
  /** The writer's time, with its offset, when it was sent: "2026-12-01T07:05:00+08:00". */
  at: z.string().nullable(),
  /** In the metric's stored unit. */
  value: z.number(),
  /**
   * The currency of a value in cents or fen: for Spending and Income, the
   * one it was spent or earned in; for a balance, its account's. Null for
   * every other kind.
   */
  currency: currencySchema.nullable(),
  /** A category (Spending's and Income's: one of Money's keys, or any other text), or a workout's name. */
  tag: z.string().nullable(),
  note: z.string().nullable(),
  /** Where it came from: "hand" (typed), "chat" (the chat's `log`, step 13), what was moved from Money ("money", "money_ledger"), and in a later step "apple_health". */
  source: z.string(),
  /** Who logged it. */
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Entry = z.infer<typeof entrySchema>;

/**
 * POST /api/spaces/:spaceId/metrics/:metricId/entries: one value logged by
 * hand. `key` is made by the device, once per log: the same key again is
 * the same entry, answered 200 with the entry kept, unchanged; a new one
 * answers 201 with the entry. A key another person used for this metric is
 * 409 (at `key`). `currency` is for Spending and Income alone, whose
 * entries each keep the one they were spent or earned in: the writer's own
 * (`currencyOf`) when left out; a balance's is its account's. Refused
 * (400): a `day` more than one day after the writer's own today, a `value`
 * outside its kind's range (`KINDS`), a `currency` for any other kind. 404
 * for a metric the person does not see, 403 for a group's metric they see
 * but may not log (one its owners log, without them named with `mayLog`).
 * An empty note is none. No text holds a NUL character.
 */
export const newEntryRequestSchema = z.strictObject({
  key: withoutNul(z.string().min(1).max(100)),
  day: daySchema,
  at: z.iso.datetime({ offset: true }).max(40).optional(),
  value: z.number(),
  currency: currencySchema.optional(),
  tag: tagSchema.optional(),
  note: noteSchema.optional(),
});
export type NewEntryRequest = z.infer<typeof newEntryRequestSchema>;

/**
 * PATCH /api/spaces/:spaceId/entries/:entryId: any of these, and what is
 * left out stays; null takes away a time, a tag or a note (an empty note
 * too). Checked as a new entry is, the day against its writer's today, and
 * `currency` for Spending and Income alone (400 at `currency` for any other
 * kind: a balance's is its account's), from step 10, whose metric page
 * changes an amount and its currency together. Answers with the entry as it
 * now is. DELETE on the same address deletes it, answering 204. Either is
 * for its writer, or an owner of a group; anyone else's entry is 404, as
 * one that is not there.
 */
export const entryPatchSchema = z
  .strictObject({
    day: daySchema,
    at: z.iso.datetime({ offset: true }).max(40).nullable(),
    value: z.number(),
    currency: currencySchema,
    tag: tagSchema.nullable(),
    note: noteSchema.nullable(),
  })
  .partial();
export type EntryPatch = z.infer<typeof entryPatchSchema>;

/**
 * GET /api/spaces/:spaceId/metrics/:metricId/entries?from=&to=: the
 * metric's entries on days from `from` to `to`, both optional and both
 * included, at most 1000, the newest first (by day, then as written).
 */
export const entryListQuerySchema = z.strictObject({ from: daySchema.optional(), to: daySchema.optional() });
export type EntryListQuery = z.infer<typeof entryListQuerySchema>;

export const entryListSchema = z.object({ entries: z.array(entrySchema) });
export type EntryList = z.infer<typeof entryListSchema>;

/**
 * GET /api/spaces/:spaceId/metrics/:metricId/days?from=&to=&by=: the
 * metric's values from `from` to `to` by day (where `by` is left out), by
 * week or by month. A week or a month is read whole, so the range read
 * grows to the Monday before `from` and the Sunday after `to`, or to their
 * months' first and last days. At most 3,700 periods (400 at `from`). With
 * them, the days read added up whole (`summary`: "Average", "On target")
 * and the metric's streaks (`streak`, from step 10), whatever the days read.
 */
export const dayValuesQuerySchema = z.strictObject({
  from: daySchema,
  to: daySchema,
  by: periodSchema.optional(),
});
export type DayValuesQuery = z.infer<typeof dayValuesQuerySchema>;

/**
 * One period with a value. A day's value is its entries added up the
 * metric's way (`daily`), on a day Apple Health sent a value its entries
 * alone; a week's or a month's is the total of its days for a metric whose
 * days are a sum, else the mean of its days. Values are rounded to a
 * thousandth of the stored unit.
 */
export const dayValuePeriodSchema = z.object({
  /** The period's first day: the day itself, a Monday, or the 1st. */
  start: z.string(),
  value: z.number(),
  /** The mean of its days' values: a day's own value, a week's daily mean. */
  mean: z.number(),
  /** How many of its days have a value. */
  days: z.number().int().nonnegative(),
  /**
   * Whether the period met the metric's target, when the target is per
   * this period (per day by day, per week by week, per month by month) and
   * one way is better; else null.
   */
  met: z.boolean().nullable(),
  /** How many of its days met a target per day, when one way is better; else null. */
  daysMet: z.number().int().nonnegative().nullable(),
});
export type DayValuePeriod = z.infer<typeof dayValuePeriodSchema>;

/**
 * A metric's streaks (docs/quantified.md, "Numbers", "Streaks and rest"),
 * worked out when read over its whole history up to the person's today, in
 * their own zone: nothing after today counts, and a day logged later mends
 * a streak. They count the periods of its target that met it, where one way
 * is better (days, weeks from Monday or months from the 1st), else the days
 * that have a value. A period is judged by its days that are not rest days
 * of the person's for the metric; one that did not meet its target is
 * skipped, neither breaking a streak nor counting in it, when it holds a
 * rest day or is the current one (today, this week, this month), and any
 * other breaks it. A rest day is the person's own, in their own space: a
 * group's metric has none.
 */
export const streakSchema = z.object({
  /** What it counts: days, or the weeks or months of a target per week or per month. */
  per: periodSchema,
  /** The run the current period is in or follows: 0 when a break came after the last period that counted. */
  current: z.number().int().nonnegative(),
  /** The longest run up to today, `current` among them. */
  best: z.number().int().nonnegative(),
});
export type Streak = z.infer<typeof streakSchema>;

/** The days read added up whole, rounded as a period is: what a metric's page shows as "Average" and "On target". */
export const dayValuesSummarySchema = z.object({
  /** The mean of the values of the days read that have one; null when none has. */
  average: z.number().nullable(),
  /** How many of the days read have a value. */
  days: z.number().int().nonnegative(),
  /** How many of those met a target per day, when one way is better; else null. */
  daysMet: z.number().int().nonnegative().nullable(),
});
export type DayValuesSummary = z.infer<typeof dayValuesSummarySchema>;

export const dayValuesSchema = z.object({
  by: periodSchema,
  /** The days read, grown to whole weeks or months. */
  from: z.string(),
  to: z.string(),
  /** Only the periods with a value, the oldest first. */
  periods: z.array(dayValuePeriodSchema),
  /** The days read, from `from` to `to`, added up whole. */
  summary: dayValuesSummarySchema,
  /** The metric's streaks up to the viewer's today, over its whole history, whatever the days read. */
  streak: streakSchema,
});
export type DayValues = z.infer<typeof dayValuesSchema>;

// ---------------------------------------------------------------------------
// The chat's entries and events, with what the person's model did with their
// numbers (docs/quantified.md, "Chat tools"): here, below the numbers, whose
// kinds and periods the actions name.
// ---------------------------------------------------------------------------

/**
 * What a person's model did with their numbers in the chat (step 13): a
 * metric added (`define_metric`), a number logged (`log`), one changed
 * (`change_entry`), numbers read (`read_numbers`). Each is kept with the
 * conversation as an entry of kind "action" and sent as an event of type
 * "action" when it is done, so that the person sees what went to their
 * provider. No tool deletes: "Undo" on a number logged deletes its entry,
 * through the ordinary route (DELETE /api/spaces/:spaceId/entries/:entryId),
 * by its writer, for 24 hours from `at`; on a number changed it puts back
 * what the change replaced, through PATCH on the same address. A
 * conversation's entries are kept for good, so a field added later must be
 * optional, and none is renamed or taken away.
 */
export const NUMBER_ACTIONS = ["metric_added", "number_logged", "number_changed", "numbers_read"] as const;

/**
 * A metric as an action names it, as it was when the model used it. Its
 * kind is `metricKind`, since an entry's own `kind` is "action".
 */
const actionMetricFields = {
  metricId: z.string(),
  /** The person's own words, never translated; null: its kind's name, in the reader's language. */
  metricName: z.string().nullable(),
  metricKind: metricKindSchema,
};

/** What an action's values need to be shown, with those of its metric. */
const actionValueFields = {
  /** A metric of one's own's label for its values (`Metric.unit`); null for every other kind, or none. */
  unit: z.string().nullable(),
  /** The currency of a value in cents or fen (`Entry.currency`); null for every other kind. */
  currency: currencySchema.nullable(),
};

const metricAddedSchema = z.object({
  action: z.literal("metric_added"),
  ...actionMetricFields,
  /** A metric of one's own's label for its values; null for every other kind, or none. */
  unit: z.string().nullable(),
});

const numberLoggedSchema = z.object({
  action: z.literal("number_logged"),
  ...actionMetricFields,
  ...actionValueFields,
  entryId: z.string(),
  /** The writer's own date. */
  day: z.string(),
  /** In the kind's stored unit (`KINDS[metricKind].stored`), as the entry keeps it. */
  value: z.number(),
  /** When it was logged, by the server's clock: "Undo" deletes it for 24 hours from then. */
  at: z.string(),
});

const numberChangedSchema = z.object({
  action: z.literal("number_changed"),
  ...actionMetricFields,
  ...actionValueFields,
  entryId: z.string(),
  /** The entry's day, value (in the stored unit) and note as the change left them. */
  day: z.string(),
  value: z.number(),
  note: z.string().nullable(),
  /** And as they were before it: what "Undo" puts back, where they differ. */
  previousDay: z.string(),
  previous: z.number(),
  previousNote: z.string().nullable(),
  /** When it was changed, by the server's clock: "Undo" puts it back for 24 hours from then. */
  at: z.string(),
});

const numbersReadSchema = z.object({
  action: z.literal("numbers_read"),
  /** The metrics read, in the order the model asked for them. */
  metrics: z.array(z.object(actionMetricFields)),
  /** The days read, grown to whole weeks or months when read by them (`DayValues`' `from` and `to`). */
  from: z.string(),
  to: z.string(),
  by: periodSchema,
});

/** One of `NUMBER_ACTIONS`, with what it names. */
export const numberActionSchema = z.discriminatedUnion("action", [metricAddedSchema, numberLoggedSchema, numberChangedSchema, numbersReadSchema]);
export type NumberAction = z.infer<typeof numberActionSchema>;

const asEntry = { kind: z.literal("action") };
const asEvent = { type: z.literal("action") };

/**
 * One entry of a kept conversation, in the order it happened: what the
 * person said, what the model said in one step, why a turn ended without
 * an answer, or what the model did with numbers (`NUMBER_ACTIONS`, from
 * step 13 of docs/quantified.md; migration 11 deleted every action of the
 * apps before it).
 */
export const chatEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), text: z.string() }),
  z.object({ kind: z.literal("model"), text: z.string() }),
  z.object({ kind: z.literal("failure"), failure: z.enum(CHAT_FAILURES), detail: z.string() }),
  z.discriminatedUnion("action", [
    metricAddedSchema.extend(asEntry),
    numberLoggedSchema.extend(asEntry),
    numberChangedSchema.extend(asEntry),
    numbersReadSchema.extend(asEntry),
  ]),
]);
export type ChatEntry = z.infer<typeof chatEntrySchema>;
/** An entry of what the model did with numbers. */
export type ChatAction = Extract<ChatEntry, { kind: "action" }>;

/** GET /api/spaces/:spaceId/chats/:chatId: one conversation of the person's, whole. */
export const chatSchema = z.object({ chat: chatSummarySchema, entries: z.array(chatEntrySchema) });
export type Chat = z.infer<typeof chatSchema>;

/**
 * One event of POST /api/chat's answer, a stream of server-sent events whose
 * data is this JSON. "chat" comes first when the message started a new
 * conversation; "text" is what the model said in one step; "action" what it
 * did with numbers, once it is done; the stream ends with "done" or
 * "error". "text", "action" and "error" are kept with the conversation as
 * they are sent.
 */
export const chatEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("chat"), chatId: z.string(), title: z.string() }),
  z.object({ type: z.literal("text"), text: z.string() }),
  z.discriminatedUnion("action", [
    metricAddedSchema.extend(asEvent),
    numberLoggedSchema.extend(asEvent),
    numberChangedSchema.extend(asEvent),
    numbersReadSchema.extend(asEvent),
  ]),
  z.object({ type: z.literal("error"), failure: z.enum(CHAT_FAILURES), detail: z.string() }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("ping") }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;

// ---------------------------------------------------------------------------
// Wealth: accounts, balances and net worth, spending, income and budgets, a
// space's own or a group's (docs/quantified.md, "Wealth").
// ---------------------------------------------------------------------------

/** The periods of net worth's line: the last 3 months, the last year, or all of it. */
export const WEALTH_RANGES = ["3m", "1y", "all"] as const;
export const wealthRangeSchema = z.enum(WEALTH_RANGES);
export type WealthRange = z.infer<typeof wealthRangeSchema>;

/** A month, "2026-11": its days are its own, by the person's dates. */
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "A month is written 2026-11.");

/**
 * GET /api/spaces/:spaceId/wealth?range=&month=: the line over `range`, "1y"
 * when left out, and Spending and Income over `month`, the one the person's
 * today is in when left out (step 10: a Spending's page reads earlier
 * months' categories against its budgets).
 */
export const wealthQuerySchema = z.strictObject({ range: wealthRangeSchema.optional(), month: monthSchema.optional() });
export type WealthQuery = z.infer<typeof wealthQuerySchema>;

/** One account with what it held at the end of the viewer's today. */
export const wealthAccountSchema = z.object({
  metric: metricSchema,
  /** In cents or fen of its currency, negative when owed; null before its first balance. */
  balance: z.number().nullable(),
  /** The day that balance was written for; null with it. */
  day: z.string().nullable(),
});
export type WealthAccount = z.infer<typeof wealthAccountSchema>;

/** Assets, debts and their sum in one currency, in cents or fen: assets are the balances above zero, debts those below. */
export const wealthTotalSchema = z.object({
  currency: currencySchema,
  assets: z.number(),
  debts: z.number(),
  total: z.number(),
});
export type WealthTotal = z.infer<typeof wealthTotalSchema>;

/**
 * What the move of one Money did (migration 15), for the space's owners
 * until one of them closes it: counts, never values (docs/quantified.md,
 * "Wealth", the notice's strings).
 */
export const wealthNoticeSchema = z.object({
  /** When Money's data was moved. */
  movedAt: z.string(),
  /** Its accounts and its entries carried over. */
  accounts: z.number().int().nonnegative(),
  entries: z.number().int().nonnegative(),
  /** Expenses and income on days after `after`, kept on their own days and in no balance. */
  upcoming: z.number().int().nonnegative(),
  /** Notes of transfers and balance updates, which are no longer offered. */
  notes: z.number().int().nonnegative(),
  /** Balances, transfers and balance updates dated after `after`, not carried over. */
  later: z.number().int().nonnegative(),
  /** The last day balances were carried to: the day after the move, in UTC. */
  after: z.string(),
  /** Rows Money could not read, or did not (beyond the 5000 it read). */
  unread: z.number().int().nonnegative(),
  /** Names, categories and notes cut to fit. */
  shortened: z.number().int().nonnegative(),
  /** Dates that do not exist, such as 30 February, moved to a real day. */
  dates: z.number().int().nonnegative(),
  /** Whether the rate was left out, being outside 0.01 to 1000. */
  rateDropped: z.boolean(),
  /** Who sees what was moved, as only they could open Money: in a group, its owners alone, or its owners and `listed`. */
  seenBy: seenBySchema,
  /** The members, besides the owners, who see it: their IDs, of those still in the group. */
  listed: z.array(z.string()),
});
export type WealthNotice = z.infer<typeof wealthNoticeSchema>;

/** One currency's own amount, in cents or fen, exactly. */
export const currencyAmountSchema = z.object({ currency: currencySchema, amount: z.number() });
export type CurrencyAmount = z.infer<typeof currencyAmountSchema>;

/**
 * An amount of money that may be in dollars and yuan both, in cents or fen:
 * each currency's own, exactly (in the order of `CURRENCIES`, only those
 * there are), and all of it in one currency (`sum`), as net worth is added
 * up: the person's own, ≈ at the space's rate where the other was
 * converted (`approximate`), or without a rate the one currency it is all
 * in; null when it is in both and the space has no rate. Nothing at all is
 * no currency, and a sum of 0 in the person's own.
 */
export const moneySchema = z.object({
  byCurrency: z.array(currencyAmountSchema),
  sum: z.object({ currency: currencySchema, amount: z.number(), approximate: z.boolean() }).nullable(),
});
export type Money = z.infer<typeof moneySchema>;

/** A month's budget for one category of spending, in its own currency (Money's `base` for one moved from Money). */
export const budgetSchema = z.object({ category: z.string(), amount: z.number(), currency: currencySchema });
export type Budget = z.infer<typeof budgetSchema>;

/**
 * One category of a metric's month: what was spent or earned in it, and
 * Spending's budget for it. `spent`'s sum is in the budget's currency where
 * there is a budget (null when the other currency has no rate to convert
 * it), else added up as any money is.
 */
export const monthCategorySchema = z.object({
  /** As kept: one of Money's keys, which the page names, or any other text, shown as written; null for none. */
  category: z.string().nullable(),
  spent: moneySchema,
  budget: budgetSchema.nullable(),
});
export type MonthCategory = z.infer<typeof monthCategorySchema>;

/**
 * One open metric of Spending or Income the person sees, over the month
 * (docs/quantified.md, "Wealth"): what was spent or earned, by category, and
 * for Spending its budgets.
 */
export const monthFlowSchema = z.object({
  metric: metricSchema,
  /** Every entry of the month: "Spent this month", "In this month". */
  total: moneySchema,
  /**
   * Each category with an entry this month or a budget: Money's keys in
   * Money's order, then any other in the order of its text, then none.
   */
  categories: z.array(monthCategorySchema),
  /**
   * Spending's budgets added up ("a month's budget is the sum of its
   * categories' budgets"), and what was spent in their categories, the two
   * sums in one currency; null without a budget.
   */
  budgets: z.object({ limit: moneySchema, spent: moneySchema }).nullable(),
  /** What was spent in categories without a budget ("Spent outside budgets"); null without a budget. */
  outside: moneySchema.nullable(),
});
export type MonthFlow = z.infer<typeof monthFlowSchema>;

/** A space's spending and income over the month asked, else the person's month, the one their today is in. */
export const wealthMonthSchema = z.object({
  /** The month's first and last days. */
  from: z.string(),
  to: z.string(),
  /** Its open metrics of Spending and Income the person sees, in their order. */
  flows: z.array(monthFlowSchema),
});
export type WealthMonth = z.infer<typeof wealthMonthSchema>;

/**
 * GET /api/spaces/:spaceId/wealth: a space's Wealth as the person sees it
 * (docs/quantified.md, "Wealth"), for a person in their own space, an owner
 * of a group, and anyone else who sees an account, Spending or Income of it
 * (404 otherwise).
 * Every amount is in cents or fen. Never across spaces: each space's own,
 * at its own rate.
 *
 * - `accounts`: each account the person sees, archived ones too, with its
 *   balance at the end of their today.
 * - `byCurrency`: assets, debts and net worth in each currency the accounts
 *   hold, exactly.
 * - `worth`: all of them in one currency: the person's own (`currencyOf`),
 *   ≈ at the space's rate where dollars and yuan were added together
 *   (`approximate`), or without a rate the one currency every account is
 *   in; null when there are two currencies and no rate.
 * - `line`: net worth at the end of each day drawn, over `range`, in
 *   `worth`'s currency at today's rate: each account straight between two
 *   balances written as balances, flat after a day Money's entries moved
 *   it, and flat at its first value before its first day. Null with
 *   `worth`.
 * - `notices`: for the space's owners, what each move of Money's data did,
 *   until one of them closes them; empty for anyone else.
 * - `month`: its Spending and Income over the person's month, or the one
 *   asked, with Spending's budgets and what was spent outside them.
 */
export const wealthSchema = z.object({
  /** The person's today, which balances are read up to. */
  today: z.string(),
  /** The space's yuan to a dollar, or null when none is set. */
  rate: z.number().nullable(),
  accounts: z.array(wealthAccountSchema),
  byCurrency: z.array(wealthTotalSchema),
  worth: wealthTotalSchema.extend({ approximate: z.boolean() }).nullable(),
  line: z
    .object({
      range: wealthRangeSchema,
      currency: currencySchema,
      /** The days drawn, the oldest first: at most about 120, and every day a balance was written in the range. */
      points: z.array(z.object({ day: z.string(), value: z.number() })),
    })
    .nullable(),
  notices: z.array(wealthNoticeSchema),
  month: wealthMonthSchema,
});
export type Wealth = z.infer<typeof wealthSchema>;

/** The most accounts "Update balances" writes at once. */
export const MAX_BALANCES = 100;

/**
 * POST /api/spaces/:spaceId/balances: "Update balances", what each account
 * held at the end of `day`, an entry each, all of them or none. Each
 * account must be one the person may log (404 for one they do not see,
 * 403 for one they may not log), each value whole cents or fen of its
 * account's currency within the range of a balance, and `day` at most one
 * day after the writer's today. `key` is made by the device for each
 * balance: the same key again is the same entry. Answers 201 with the
 * entries, or 200 when every key was kept already.
 */
export const balancesRequestSchema = z.strictObject({
  day: daySchema,
  balances: z
    .array(
      z.strictObject({
        metricId: z.string().min(1).max(100),
        value: z.number(),
        key: withoutNul(z.string().min(1).max(100)),
      }),
    )
    .min(1)
    .max(MAX_BALANCES)
    .refine((balances) => new Set(balances.map((balance) => balance.metricId)).size === balances.length, {
      message: "An account is updated at most once.",
    }),
});
export type BalancesRequest = z.infer<typeof balancesRequestSchema>;

export const balancesResponseSchema = z.object({ entries: z.array(entrySchema) });
export type BalancesResponse = z.infer<typeof balancesResponseSchema>;

/** GET /api/spaces/:spaceId/balances?day=: what each account the person sees held at the end of `day`, for "Update balances". */
export const balancesQuerySchema = z.strictObject({ day: daySchema });
export type BalancesQuery = z.infer<typeof balancesQuerySchema>;

export const balancesOnDaySchema = z.object({
  day: z.string(),
  /** In cents or fen; null for an account with no balance on or before the day. */
  balances: z.array(z.object({ metricId: z.string(), value: z.number().nullable() })),
});
export type BalancesOnDay = z.infer<typeof balancesOnDaySchema>;

/** The space's rate, yuan to a dollar, as `spaces.cny_per_usd` keeps it. */
export const rateSchema = z.number().min(0.01).max(1000);

/**
 * PUT /api/spaces/:spaceId/rate: yuan to a dollar, for totals across the
 * two, or null to have none. A space's owners alone (403 for a member).
 * Answers 204.
 */
export const rateRequestSchema = z.strictObject({ cnyPerUsd: rateSchema.nullable() });
export type RateRequest = z.infer<typeof rateRequestSchema>;

/** A budget's category: as an entry's (1 to 40 characters, trimmed, no NUL character). */
export const budgetCategorySchema = tagSchema;

/**
 * PUT /api/spaces/:spaceId/metrics/:metricId/budgets/:category: the most
 * to spend on a category of Spending each month, whole cents or fen of its
 * `currency`, in place of the budget it had; DELETE on the same address
 * takes it away. By whoever may change the metric (the person in their own
 * space, a group's owners: 403 for a member); 404 for a metric they do not
 * see, 400 for one that is not Spending (at `kind`) or a category that is
 * not one (at `category`). Both answer 204.
 */
export const budgetRequestSchema = z.strictObject({
  amount: z.number().int().min(0).max(MONEY_MAX),
  currency: currencySchema,
});
export type BudgetRequest = z.infer<typeof budgetRequestSchema>;

/**
 * GET /api/spaces/:spaceId/my-entries: how many entries the person wrote in
 * a group, which leaving with `deleteMyEntries` deletes. 409 for a personal
 * space, 404 for a space they are not in.
 */
export const myEntriesSchema = z.object({ count: z.number().int().nonnegative() });
export type MyEntries = z.infer<typeof myEntriesSchema>;

// ---------------------------------------------------------------------------
// Today and rest days (docs/quantified.md, "Numbers" and "Pages", step 10):
// each person's day in one answer, and the days their streaks skip.
// ---------------------------------------------------------------------------

/** Why a person rests: "Ill" / "生病" or "Travelling" / "出行"; a run of rest days may give no reason. */
export const REST_REASONS = ["ill", "travel"] as const;
export const restReasonSchema = z.enum(REST_REASONS);
export type RestReason = z.infer<typeof restReasonSchema>;

/** How many runs of rest days a person keeps at most (docs/quantified.md, "Limits"). */
export const MAX_REST_RUNS = 50;
/** How many days one run of rest days holds at most. */
export const MAX_REST_DAYS = 366;

/**
 * A run of days a person rests, both days included, kept in their own
 * space: for one metric of it, or for every metric. The person's streaks
 * skip them (`streakSchema`).
 */
export const restDaySchema = z.object({
  /** "r-" and ten letters and digits. */
  id: z.string(),
  /** The first day and the last, the person's own dates. */
  from: z.string(),
  to: z.string(),
  /** The metric it is for; null: every metric of the person's own space. */
  metricId: z.string().nullable(),
  /** Why, or null for no reason given. */
  reason: restReasonSchema.nullable(),
  createdAt: z.string(),
});
export type RestDay = z.infer<typeof restDaySchema>;

/** GET /api/me/rest-days: the person's rest days, the latest first (by their first day, then as written). */
export const restDayListSchema = z.object({ restDays: z.array(restDaySchema) });
export type RestDayList = z.infer<typeof restDayListSchema>;

/**
 * POST /api/me/rest-days: days the person rests, from `from` to `to`, both
 * included and at most 366, before or after today; for one metric of their
 * own space (`metricId`), or for every metric when it is left out; with a
 * reason or none. Answers 201 with the run kept. Refused: 400 at `to` for a
 * last day before the first or more than 366 days, 404 for a metric that is
 * not of their own space, 409 when they keep 50 runs already. DELETE
 * /api/me/rest-days/:restDayId deletes one of theirs, answering 204; 404
 * for any other.
 */
export const newRestDaysRequestSchema = z.strictObject({
  from: daySchema,
  to: daySchema,
  metricId: z.string().min(1).max(100).optional(),
  reason: restReasonSchema.optional(),
});
export type NewRestDaysRequest = z.infer<typeof newRestDaysRequestSchema>;

/**
 * One tile of Today: an open metric of the person's own space of any kind
 * but Wealth's (its accounts are "Net worth", its Spending and Income
 * Wealth's page), with what the tile and its sheet show. Values are in the
 * kind's stored unit, rounded to a thousandth, as the days route gives them.
 */
export const todayTileSchema = z.object({
  metric: metricSchema,
  /** Today's value, the metric's way; null before anything is logged today. */
  value: z.number().nullable(),
  /** The days of the last seven, today the last of them, that have a value, the oldest first, by day as the days route gives them. */
  days: z.array(dayValuePeriodSchema),
  /**
   * The current period of its target so far, by `targetPer`, as the days
   * route gives it: today, this week from Monday or this month from the
   * 1st, up to today. Null without a target, or before anything is logged
   * in it.
   */
  period: dayValuePeriodSchema.nullable(),
  /** The value logged last up to today (on the latest day, the one written last), which the sheet starts at; null for none. */
  last: z.number().nullable(),
  streak: streakSchema,
});
export type TodayTile = z.infer<typeof todayTileSchema>;

/**
 * One line of "This week", Monday to today, from the days of one tile's
 * metric (`series.ts`), worded by the page. A tile with a value this week
 * gives an "average" line, then an "onTarget" line where its target is per
 * day and one way is better; Today keeps the first three, in the tiles'
 * order.
 */
export const weekLineSchema = z.discriminatedUnion("kind", [
  /** "Sleep: 6.9 h a night, 0.4 h less than last week": the mean of this week's days with a value, and of last week's (null: none). */
  z.object({ kind: z.literal("average"), metricId: z.string(), mean: z.number(), lastWeek: z.number().nullable() }),
  /** "On target 5 of 7 days": this week's days that met the target, of its days with a value. */
  z.object({
    kind: z.literal("onTarget"),
    metricId: z.string(),
    daysMet: z.number().int().nonnegative(),
    days: z.number().int().positive(),
  }),
]);
export type WeekLine = z.infer<typeof weekLineSchema>;

/** The most lines "This week" holds. */
export const MAX_WEEK_LINES = 3;

/**
 * The person's own net worth on Today, as their own space's Wealth gives
 * it with its line over three months (`wealthSchema`): how many accounts
 * they keep (0: none yet, when net worth is 0 in their currency and its
 * line has no points), the space's rate, and net worth ≈ in their currency
 * (null, with its line, for two currencies and no rate).
 */
export const todayWealthSchema = wealthSchema.pick({ rate: true, worth: true, line: true }).extend({
  accounts: z.number().int().nonnegative(),
});
export type TodayWealth = z.infer<typeof todayWealthSchema>;

/**
 * GET /api/today: Today in one answer, for slow networks
 * (docs/quantified.md, "Pages"), read through `SEEN` and in the person's
 * own zone: their tiles, those not logged today ("Not logged yet"), their
 * own net worth and "This week". GitHub Trending's card keeps its own
 * request.
 */
export const todaySchema = z.object({
  /** The person's today, in their own zone. */
  today: z.string(),
  /** Their own space, which every tile's metric is of. */
  spaceId: z.string(),
  /** Their tiles, in their metrics' order. */
  tiles: z.array(todayTileSchema),
  /** The tiles with nothing logged today, by metric ID, in the tiles' order: "Not logged yet". */
  notLogged: z.array(z.string()),
  wealth: todayWealthSchema,
  /** At most three lines. */
  thisWeek: z.array(weekLineSchema).max(MAX_WEEK_LINES),
});
export type Today = z.infer<typeof todaySchema>;

// ---------------------------------------------------------------------------
// Your data (docs/quantified.md, "Pages" and "Privacy and safety", step 12):
// on Me, the person's own numbers downloaded, or all deleted. Neither
// reaches what they logged in a group's Wealth, which stays with the group.
// ---------------------------------------------------------------------------

/**
 * GET /api/me/numbers.csv, "Download my numbers": every entry of the
 * person's own space, one line each, as CSV (RFC 4180: lines end with
 * CRLF, and a field that holds a comma, a double quote or a line break is
 * put between double quotes, each quote in it doubled), in UTF-8 after a
 * byte order mark, so that a spreadsheet reads Chinese as written. A
 * name, label, category or note that a spreadsheet would run as a formula
 * (one that starts with "=", "+", "-" or "@", a tab or a carriage return)
 * has a "'" put before it, so that it is shown as written. The
 * oldest day comes first, and a day's entries as they were written. It is
 * sent as it is read, as an attachment named by `numbersCsvName`.
 *
 * Its first line names its columns, these, in this order: a format, the
 * same in every language, as this contract's names are.
 * - `day`: the entry's day, the person's own date; `time`: when on it, with
 *   its offset, as the device said, or empty.
 * - `metric`: the metric's name in the person's own words, or empty for
 *   one called by its kind; `kind`: its kind (`METRIC_KINDS`).
 * - `value` in `unit`: the kind's stored unit (`StoredUnit`), but money,
 *   whose value is in its currency, with two decimals, and whose unit is
 *   that currency (12.50 and USD for $12.50, never cents); a metric of
 *   one's own has its label, or none.
 * - `category`: a spending's or an income's category, or a workout's name;
 *   `note`; `source`, where it came from (`Entry.source`).
 * - `created_at`, `updated_at`: when it was written and last changed, in
 *   UTC; `entry_id`, `metric_id`.
 */
export const NUMBERS_CSV_COLUMNS = [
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
] as const;

/** The name "Download my numbers" gives its file: the person's today, in their own zone, in it. */
export function numbersCsvName(today: string): string {
  return `hearth-numbers-${today}.csv`;
}

/**
 * DELETE /api/me/numbers, "Delete all my numbers": every metric of the
 * person's own space, archived ones and Wealth's accounts, Spending and
 * Income among them, with its history (entries, budgets, rest days for it,
 * and from step 14 its places on leaderboards), every run of their rest
 * days, and Wealth's notices of what Money's move into that space counted.
 * `confirm` must be true: without it the answer is 409 `confirm_required`
 * at `confirm`, and nothing changes. Answers 204. What they logged in a
 * group's Wealth stays with the group (decision 9), and their conversations
 * with their model, and what those quote, stay until they delete them.
 */
export const deleteNumbersRequestSchema = z.strictObject({ confirm: z.boolean().optional() });
export type DeleteNumbersRequest = z.infer<typeof deleteNumbersRequestSchema>;

// ---------------------------------------------------------------------------
// The leaderboard (docs/quantified.md, "Leaderboard", step 14): what a group
// does with its members' own numbers. Each member puts the totals of the
// metrics they choose on it, read live from their own space and never
// copied: a place. Nothing is on it until someone puts it there.
// ---------------------------------------------------------------------------

/**
 * The kinds that may go on a leaderboard, in the order of its cards: those
 * whose days add up and compare between people. Never weight, sleep, mood,
 * heart rate, active energy or money, and never a kind of one's own. The
 * database's trigger repeats the list (migration 20), and a test holds the
 * two equal.
 */
export const LEADERBOARD_KINDS = ["steps", "distance", "exercise", "workout", "mindful_minutes", "focus", "study"] as const satisfies readonly MetricKind[];
export const leaderboardKindSchema = z.enum(LEADERBOARD_KINDS);
export type LeaderboardKind = z.infer<typeof leaderboardKindSchema>;

/** Whether a metric of this kind may go on a leaderboard. */
export function isLeaderboardKind(kind: MetricKind): kind is LeaderboardKind {
  return (LEADERBOARD_KINDS as readonly MetricKind[]).includes(kind);
}

/**
 * The periods a leaderboard adds up, by the viewer's own today: this week
 * and the last, from Monday, and this month. Nothing older is shown.
 */
export const LEADERBOARD_PERIODS = ["this_week", "last_week", "this_month"] as const;
export const leaderboardPeriodSchema = z.enum(LEADERBOARD_PERIODS);
export type LeaderboardPeriod = z.infer<typeof leaderboardPeriodSchema>;

/** The query of GET /api/spaces/:groupId/leaderboard: `period`, "this_week" when left out. */
export const leaderboardQuerySchema = z.strictObject({ period: leaderboardPeriodSchema.optional() });
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

/** Someone in a group, as its leaderboard names them: no role and no address. */
export const leaderboardPersonSchema = z.object({ id: z.string(), name: z.string() });
export type LeaderboardPerson = z.infer<typeof leaderboardPersonSchema>;

/**
 * How a line is shown to the viewer: "all", a place they see, their own
 * among them, ranked with the rest; "hidden", their own place while they
 * are hidden from every leaderboard; "yours", their own total of a kind
 * they did not put on, as the leaderboard would count it, beside someone
 * else's place. The last two only they see, unranked.
 */
export const LEADERBOARD_SHOWN = ["all", "hidden", "yours"] as const;
export const leaderboardShownSchema = z.enum(LEADERBOARD_SHOWN);
export type LeaderboardShown = z.infer<typeof leaderboardShownSchema>;

/**
 * One person's line on a card: their total over the period, and nothing
 * else of their metric. Never an entry, a note, an entry's time, a source,
 * the metric's own name or, for anyone but the viewer, its ID.
 */
export const leaderboardLineSchema = z.object({
  userId: z.string(),
  name: z.string(),
  /** In the kind's stored unit (`KINDS[kind].stored`), rounded to a thousandth; 0 with nothing counted. */
  total: z.number(),
  /**
   * How many days of the period count, the person's today aside: those
   * over for everyone on the card as the viewer sees it, or, with their
   * "Count today as I log it", their own days before their today. 0: "No
   * day over yet", or with `withToday` "Today so far".
   */
  days: z.number().int().nonnegative(),
  /** Whether their own today counts too: they ticked "Count today as I log it", and the period holds their today. */
  withToday: z.boolean(),
  /** 1 for the highest total, ties sharing a rank (1, 1, 3); null: unranked, with nothing counted or on a line only the viewer sees. */
  rank: z.number().int().positive().nullable(),
  shown: leaderboardShownSchema,
  /** On the viewer's own lines alone: which metric of their own space it is, for "Show mine here" and the dialog. */
  metricId: z.string().optional(),
});
export type LeaderboardLine = z.infer<typeof leaderboardLineSchema>;

/** A card: one kind someone put on, with its lines, the highest total first. */
export const leaderboardCardSchema = z.object({ kind: leaderboardKindSchema, lines: z.array(leaderboardLineSchema) });
export type LeaderboardCard = z.infer<typeof leaderboardCardSchema>;

/**
 * One of the person's own places: an open metric of their own space on one
 * group's leaderboard. `heldBack` are the members who joined the group
 * after they last said who sees it: it is shown to them once the person
 * says so ("Show {names}").
 */
export const leaderboardPlaceSchema = z.object({
  kind: leaderboardKindSchema,
  metricId: z.string(),
  /** The metric's name in the person's own words; null: its kind's. */
  name: z.string().nullable(),
  /** "Count today as I log it". */
  today: z.boolean(),
  heldBack: z.array(leaderboardPersonSchema),
});
export type LeaderboardPlace = z.infer<typeof leaderboardPlaceSchema>;

/**
 * GET /api/spaces/:groupId/leaderboard: a group's leaderboard over one
 * period, as one of its members sees it, read through `SEEN`. A card for
 * each kind with a place the viewer sees or one of their own, in
 * `LEADERBOARD_KINDS`' order; a kind nobody put on has no card. Each
 * person is counted on their own dates, and a day counts once it is over
 * for everyone on the card. 404 for a personal space, and for a group the
 * person is not in.
 */
export const leaderboardSchema = z.object({
  period: leaderboardPeriodSchema,
  /** The period's first day and its last, by the viewer's own today. */
  from: z.string(),
  to: z.string(),
  cards: z.array(leaderboardCardSchema),
  /** The viewer's own places on it, in the kinds' order. */
  places: z.array(leaderboardPlaceSchema),
  /** The members held back from at least one of the viewer's places, in the order they joined: "Show {names}". */
  heldBack: z.array(leaderboardPersonSchema),
  /**
   * The group's other members now, in the order they joined: who a place
   * put on is shown to. The dialog names them from here, never from the
   * session, and sends their IDs with the place.
   */
  members: z.array(leaderboardPersonSchema),
});
export type Leaderboard = z.infer<typeof leaderboardSchema>;

/** The other members a request names, by ID, each at most once. */
const namedMembersSchema = z
  .array(z.string().min(1).max(100))
  .max(1000)
  .refine((members) => new Set(members).size === members.length, { message: "A person is named at most once." });

/**
 * PUT /api/spaces/:groupId/leaderboard/:metricId: puts an open metric of
 * the person's own space on the group's leaderboard, with "Count today as
 * I log it" (`today`). `members` are the group's other members as the
 * dialog named them: when the group's are not exactly those, the answer is
 * 409 at `members`, and nothing changes, so that nobody sees a place who
 * was not named. On a place already there it changes `today` alone, and
 * who sees the place stays as it is (`members` is not read). Answers 204.
 * Refused: 400 at `kind` for a kind that may not go on a leaderboard, 400
 * at `archived` for an archived metric, 409 at `kind` while another of
 * their metrics of that kind is on it, 404 for a metric that is not of
 * their own space, a personal space or a group they are not in. DELETE
 * takes the person's place off, answering 204; 404 when it is not on.
 */
export const leaderboardPlaceRequestSchema = z.strictObject({ today: z.boolean(), members: namedMembersSchema });
export type LeaderboardPlaceRequest = z.infer<typeof leaderboardPlaceRequestSchema>;

/**
 * POST /api/spaces/:groupId/leaderboard/confirm, "Show {names}": shows
 * every place of the person's there to everyone now in the group.
 * `members` are the members held back, as the notice named them: 409 at
 * `members` when someone it does not name is held back, or when it names
 * someone who is no longer in the group. Answers 204.
 */
export const leaderboardConfirmRequestSchema = z.strictObject({ members: namedMembersSchema });
export type LeaderboardConfirmRequest = z.infer<typeof leaderboardConfirmRequestSchema>;

/**
 * GET /api/me/leaderboards: the person's places by group, for Me's
 * "Leaderboards" card: each group they put something on, the oldest group
 * first, with its places in the kinds' order and the members held back
 * from at least one of them. A group they put nothing on is left out.
 */
export const myLeaderboardsSchema = z.object({
  groups: z.array(
    z.object({
      spaceId: z.string(),
      /** The group's name, never translated. */
      name: z.string(),
      places: z.array(leaderboardPlaceSchema),
      heldBack: z.array(leaderboardPersonSchema),
    }),
  ),
});
export type MyLeaderboards = z.infer<typeof myLeaderboardsSchema>;

// ---------------------------------------------------------------------------
// GitHub Trending, as Hearth's own (docs/quantified.md, "GitHub Trending, as
// Hearth's own"): the new repositories on GitHub with the most stars, in a
// person's own space alone. Every GitHub route is 404 for a group.
// ---------------------------------------------------------------------------

/**
 * The languages a person may follow, Trending's ten keys, in the order of
 * its setting's options, which is the order of the searches. GitHub's
 * search knows each by this name (`language:cpp`).
 */
export const GITHUB_LANGUAGES = ["typescript", "javascript", "python", "go", "rust", "java", "cpp", "csharp", "swift", "kotlin"] as const;
export const githubLanguageSchema = z.enum(GITHUB_LANGUAGES);
export type GithubLanguage = z.infer<typeof githubLanguageSchema>;

/** Repositories created in the past day, week or month. */
export const GITHUB_RANGES = ["day", "week", "month"] as const;
export const githubRangeSchema = z.enum(GITHUB_RANGES);
export type GithubRange = z.infer<typeof githubRangeSchema>;

/** How many repositories a list holds at most: one page of a search. */
export const GITHUB_PER_LIST = 25;
/** How many repositories a person's Hide list holds at most, so that every list can leave all of them out. */
export const MAX_GITHUB_HIDDEN = 1000;

/** owner/name as GitHub allows them, so that a link built from one can only lead into github.com. */
export const GITHUB_FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/** One repository of a list, as the last good run found it. */
export const githubRepoSchema = z.object({
  /** GitHub's own ID of the repository, which stays when it is renamed. */
  githubId: z.number().int().positive(),
  /** owner/name. */
  fullName: z.string(),
  /** On one line, at most 350 characters; null for none. */
  description: z.string().nullable(),
  /** The language GitHub names for it, null for none. */
  language: z.string().nullable(),
  stars: z.number().int().nonnegative(),
  forks: z.number().int().nonnegative(),
  /** When it was created on GitHub, an instant in UTC. */
  createdAt: z.string(),
});
export type GithubRepo = z.infer<typeof githubRepoSchema>;

/**
 * One list: a range's repositories of every language (`language` ""), or
 * of one the person follows, most stars first, without what they hid.
 */
export const githubListSchema = z.object({
  range: githubRangeSchema,
  language: z.union([z.literal(""), githubLanguageSchema]),
  repos: z.array(githubRepoSchema),
});
export type GithubList = z.infer<typeof githubListSchema>;

/** A repository on the person's Hide list, which every list leaves out. */
export const githubHiddenSchema = z.object({ githubId: z.number().int().positive(), fullName: z.string(), hiddenAt: z.string() });
export type GithubHidden = z.infer<typeof githubHiddenSchema>;

/** Where the runs stand: what fetches the lists from GitHub's search. */
export const githubRunSchema = z.object({
  /** A run is going on now. */
  running: z.boolean(),
  /** Its searches done, of how many: 3 × (1 + the languages followed). */
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** When the last run started, null before the first. */
  startedAt: z.string().nullable(),
  /** When the lists were last replaced whole, by a run that went well; null before the first. */
  updatedAt: z.string().nullable(),
  /** When the last run failed, or was cut off by a restart; null when it went well or goes on. */
  failedAt: z.string().nullable(),
  /** A look should ask for a run now: turned on, none going on, and the last started an hour ago or more (or was cut off). */
  due: z.boolean(),
});
export type GithubRun = z.infer<typeof githubRunSchema>;

/**
 * GET /api/spaces/:spaceId/github: GitHub Trending in the person's own
 * space, read only. `on` is false until they turn it on, and after they
 * turn it off, when its languages and Hide list are kept. The person's own
 * range and whether descriptions are hidden, "week" and false until they
 * choose.
 */
export const githubSchema = z.object({
  on: z.boolean(),
  /** Turned off once: its Hide list and languages are kept. */
  off: z.boolean(),
  languages: z.array(githubLanguageSchema),
  range: githubRangeSchema,
  hideDescriptions: z.boolean(),
  lists: z.array(githubListSchema),
  /** The last hidden first. */
  hidden: z.array(githubHiddenSchema),
  run: githubRunSchema,
});
export type Github = z.infer<typeof githubSchema>;

/**
 * PUT /api/spaces/:spaceId/github: turns it on or off, with the languages
 * followed, at most all ten, each once. Answers with GitHub Trending as
 * GET does.
 */
export const githubSettingsRequestSchema = z.strictObject({
  on: z.boolean(),
  languages: z
    .array(githubLanguageSchema)
    .max(GITHUB_LANGUAGES.length)
    .refine((languages) => new Set(languages).size === languages.length, { message: "A language is named at most once." }),
});
export type GithubSettingsRequest = z.infer<typeof githubSettingsRequestSchema>;

/**
 * POST /api/spaces/:spaceId/github/run: starts a run when none goes on and
 * the last started an hour ago or more, as a look does; `now` is Refresh
 * now, 409 within 10 minutes of the last start or while one goes on.
 * Answers 202 `{ started: true }`, or 200 `{ started: false }` when a look
 * found nothing to start; 409 while turned off.
 */
export const githubRunRequestSchema = z.strictObject({ now: z.boolean().optional() });
export type GithubRunRequest = z.infer<typeof githubRunRequestSchema>;
export const githubRunResponseSchema = z.object({ started: z.boolean() });
export type GithubRunResponse = z.infer<typeof githubRunResponseSchema>;

/**
 * PUT /api/spaces/:spaceId/github/hidden/:githubId: hides a repository from
 * every list, `fullName` its owner/name; DELETE on the same address shows it
 * again. Both answer 204; 409 when the Hide list holds 1000 already, or
 * before GitHub Trending was first turned on.
 */
export const githubHideRequestSchema = z.strictObject({ fullName: z.string().regex(GITHUB_FULL_NAME) });
export type GithubHideRequest = z.infer<typeof githubHideRequestSchema>;

/**
 * PATCH /api/spaces/:spaceId/github/me: the person's own range and whether
 * descriptions are hidden; what is left out stays. Answers 204; 409 before
 * GitHub Trending was first turned on.
 */
export const githubPrefsPatchSchema = z
  .strictObject({ range: githubRangeSchema, hideDescriptions: z.boolean() })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Name the range, hideDescriptions or both." });
export type GithubPrefsPatch = z.infer<typeof githubPrefsPatchSchema>;
