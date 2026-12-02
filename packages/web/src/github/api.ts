/**
 * The calls GitHub Trending's page and card make (docs/quantified.md,
 * "Routes"): read it, ask for a run (a look, or Refresh now), turn it on or
 * off with the languages followed, hide a repository or show it again, and
 * change the person's own range or descriptions. Shapes are in
 * @hearth/shared; answers that carry a body are checked against them.
 */
import {
  githubRunResponseSchema,
  githubSchema,
  type Github,
  type GithubPrefsPatch,
  type GithubSettingsRequest,
} from "@hearth/shared";
import type { z } from "zod";
import { ApiRequestError, request } from "../session/api";

const JSON_HEADERS = { "Content-Type": "application/json" };

const address = (spaceId: string, rest = "") => `/api/spaces/${encodeURIComponent(spaceId)}/github${rest}`;

async function parsed<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const result = schema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new ApiRequestError("invalid_response", response.status, `${what} did not match the expected shape.`);
  return result.data;
}

/** GET .../github: the lists, the Hide list, where the runs stand, the person's range and descriptions. */
export async function fetchGithub(spaceId: string, signal?: AbortSignal): Promise<Github> {
  return parsed(await request(address(spaceId), { signal }), githubSchema, "GitHub Trending");
}

/** POST .../github/run: a look asks for a run when one is due; Refresh now (`now`) is refused (409) within 10 minutes of the last start. */
export async function postRun(spaceId: string, now: boolean): Promise<boolean> {
  const response = await request(address(spaceId, "/run"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(now ? { now: true } : {}) });
  return (await parsed(response, githubRunResponseSchema, "A run")).started;
}

/** PUT .../github: on or off, with the languages followed. */
export async function putGithub(spaceId: string, body: GithubSettingsRequest): Promise<Github> {
  const response = await request(address(spaceId), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) });
  return parsed(response, githubSchema, "GitHub Trending");
}

/** PUT .../github/hidden/:githubId: hides a repository from every list; 409 when the Hide list is full. */
export async function hideRepo(spaceId: string, githubId: number, fullName: string): Promise<void> {
  await request(address(spaceId, `/hidden/${githubId}`), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ fullName }) });
}

/** DELETE .../github/hidden/:githubId: shows it again. */
export async function showRepo(spaceId: string, githubId: number): Promise<void> {
  await request(address(spaceId, `/hidden/${githubId}`), { method: "DELETE" });
}

/** PATCH .../github/me: the person's own range or descriptions. */
export async function patchPrefs(spaceId: string, patch: GithubPrefsPatch): Promise<void> {
  await request(address(spaceId, "/me"), { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(patch) });
}
