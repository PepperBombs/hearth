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

/**
 * What a space holds of the apps deleted in December 2026 that Hearth's own
 * pages have not taken in yet (docs/quantified.md, "Held until moved"):
 * Money's data, which comes back as Wealth, and GitHub Trending's, which
 * comes back as a page of its own in a person's own space.
 */
export const HELD = ["money", "trending"] as const;
export const heldSchema = z.enum(HELD);
export type Held = z.infer<typeof heldSchema>;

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
   * every space starts), "view" (read only) or "edit" (read and change).
   * Until the chat has tools of its own again it only talks wherever it is
   * not off (docs/chat.md).
   */
  assistant: memberAccessSchema,
  /**
   * How many people are invited to the group and have not arrived yet. Only
   * for a group's owners, who see who they are; left out for a member and
   * for a personal space.
   */
  pendingInvitations: z.number().int().nonnegative().optional(),
  /**
   * What of the deleted apps' data the space holds, kept for the pages that
   * bring it back: "money" for a space that holds Money's, and "trending"
   * for a personal space that holds GitHub Trending's (a group's GitHub
   * Trending does not come back, and is never named). Left out when it holds
   * neither.
   */
  held: z.array(heldSchema).optional(),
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
 * never unset.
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
   * Leaving a group whose only member is the person leaving deletes the
   * group, and the request did not carry its name to confirm that.
   */
  "confirm_required",
  "internal",
] as const;
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
export type ApiErrorCode = ApiError["error"]["code"];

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
 *   the data of the deleted apps it holds (`SpacePeople.held`), and its
 *   pending invitations (an address whose last invitation that was is no
 *   longer let onto the server). `confirm` must then be the group's name as the
 *   session gives it; spaces around either do not count. Without it, or
 *   with another text, the answer is 409 `confirm_required` and nothing
 *   changes.
 * - Someone leaving who sends a `confirm` that is not empty, while anyone
 *   else is in the group, is refused (409 `conflict`) and nothing changes:
 *   they were told leaving deletes the group, and someone has joined since.
 *   Removing someone else ignores `confirm`.
 */
export const leaveGroupRequestSchema = z.strictObject({ confirm: z.string().max(200).optional() });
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
   * How many rows of Money's the group holds, kept for Wealth
   * (docs/quantified.md, "Held until moved"): deleting the group deletes
   * them with it. 0 when it holds none.
   */
  held: z.number().int().nonnegative(),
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

/**
 * One entry of a kept conversation, in the order it happened: what the
 * person said, what the model said in one step, or why a turn ended
 * without an answer.
 */
export const chatEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), text: z.string() }),
  z.object({ kind: z.literal("model"), text: z.string() }),
  z.object({ kind: z.literal("failure"), failure: z.enum(CHAT_FAILURES), detail: z.string() }),
]);
export type ChatEntry = z.infer<typeof chatEntrySchema>;

/** GET /api/spaces/:spaceId/chats/:chatId: one conversation of the person's, whole. */
export const chatSchema = z.object({ chat: chatSummarySchema, entries: z.array(chatEntrySchema) });
export type Chat = z.infer<typeof chatSchema>;

/**
 * One event of POST /api/chat's answer, a stream of server-sent events whose
 * data is this JSON. "chat" comes first when the message started a new
 * conversation; "text" is what the model said in one step; the stream ends
 * with "done" or "error". "text" and "error" are kept with the conversation
 * as they are sent.
 */
export const chatEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("chat"), chatId: z.string(), title: z.string() }),
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("error"), failure: z.enum(CHAT_FAILURES), detail: z.string() }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("ping") }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;
