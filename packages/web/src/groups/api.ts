/**
 * The calls the shell makes about groups and the people in them
 * (docs/architecture.md, "Groups, people and access"), and about what the
 * assistant may do in a space. Shapes are in @hearth/shared; answers that
 * carry a body are checked against them. Routes without a body in their
 * answer are followed by loading the session (and the group's people)
 * again.
 */
import {
  addMemberResponseSchema,
  spacePeopleSchema,
  spaceSchema,
  type AddMemberRequest,
  type AddMemberResponse,
  type LeaveGroupRequest,
  type MemberAccess,
  type MemberPatch,
  type Space,
  type SpacePeople,
} from "@hearth/shared";
import { ApiRequestError, request } from "../session/api";

const JSON_HEADERS = { "Content-Type": "application/json" };

function spaceAddress(spaceId: string, rest = ""): string {
  const base = `/api/spaces/${encodeURIComponent(spaceId)}`;
  return rest === "" ? base : `${base}/${rest}`;
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

/** POST /api/spaces: creates a group with the person as its owner, and answers with it. */
export async function createGroup(name: string): Promise<Space> {
  const response = await request("/api/spaces", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ name }) });
  const parsed = spaceSchema.safeParse(await readJson(response));
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The new group did not match the expected shape.");
  return parsed.data;
}

/** PATCH /api/spaces/:spaceId: renames a group. */
export async function renameGroup(spaceId: string, name: string): Promise<void> {
  await request(spaceAddress(spaceId), { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ name }) });
}

/** POST .../members: adds someone on the server at once, or invites an address that is not. */
export async function addMember(spaceId: string, body: AddMemberRequest): Promise<AddMemberResponse> {
  const response = await request(spaceAddress(spaceId, "members"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  const parsed = addMemberResponseSchema.safeParse(await readJson(response));
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The answer did not match the expected shape.");
  return parsed.data;
}

/** PATCH .../members/:userId: a member's role. */
export async function changeMember(spaceId: string, memberId: string, patch: MemberPatch): Promise<void> {
  await request(spaceAddress(spaceId, `members/${encodeURIComponent(memberId)}`), {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
}

/**
 * DELETE .../members/:userId: removes a member, or, for the person's own ID,
 * leaves the group. Its only member leaving deletes the group, and must send
 * the group's name as `confirm`; without it the server answers 409
 * `confirm_required` and changes nothing. A person leaving may send
 * `deleteMyEntries` to take what they logged in the group's Wealth along.
 */
export async function removeMember(spaceId: string, memberId: string, body?: LeaveGroupRequest): Promise<void> {
  const address = spaceAddress(spaceId, `members/${encodeURIComponent(memberId)}`);
  await request(address, body === undefined ? { method: "DELETE" } : { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify(body) });
}

/** DELETE .../invitations: takes back the invitation of someone who has not arrived yet. */
export async function withdrawInvitation(spaceId: string, email: string): Promise<void> {
  await request(spaceAddress(spaceId, "invitations"), { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify({ email }) });
}

/** GET .../people: everyone in a group with their address, the invitations, and how many metrics it holds. Owners only. */
export async function fetchPeople(spaceId: string, signal?: AbortSignal): Promise<SpacePeople> {
  const response = await request(spaceAddress(spaceId, "people"), { signal });
  const parsed = spacePeopleSchema.safeParse(await readJson(response));
  if (!parsed.success) throw new ApiRequestError("invalid_response", response.status, "The group's people did not match the expected shape.");
  return parsed.data;
}

/** PUT .../assistant: what an assistant may do in the space (docs/chat.md, "The assistant's switches"). Owners only. */
export async function setAssistantLevel(spaceId: string, level: MemberAccess): Promise<void> {
  await request(spaceAddress(spaceId, "assistant"), {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ level }),
  });
}
