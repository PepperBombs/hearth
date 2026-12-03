/**
 * How the web app talks to the server, and the two calls the shell makes for
 * itself. Shapes come from @hearth/shared, which is the contract with the
 * server; responses are checked against it before use. The other calls (the
 * chat's in ../chat/api.ts, the groups' in ../groups/api.ts) go through
 * `request` too.
 *
 * Every request says it is the page's own (`X-Requested-With:
 * XMLHttpRequest`), so that Cloudflare Access answers an expired sign-in
 * with 401 instead of sending it to its sign-in page, which `fetch` cannot
 * follow and takes for a dropped connection (docs/quantified.md, "Offline,
 * a cold start, and signing in"). `onAnswer` hears the status of every
 * answer, which is how the shell knows that a sign-in has ended.
 */
import { apiErrorSchema, sessionSchema, type ApiErrorCode, type PreferencesPatch, type Session } from "@hearth/shared";

/** Why a request failed. The first two never reach the server's own error codes. */
export type FailureCode = ApiErrorCode | "network" | "invalid_response";

export class ApiRequestError extends Error {
  readonly code: FailureCode;
  /** HTTP status, or 0 when no response arrived. */
  readonly status: number;
  /**
   * Whether Hearth itself answered with this error, in its own shape. An
   * answer of any other shape came from something in front of it, such as
   * Cloudflare when the server cannot be reached, or a network's own page.
   */
  readonly fromHearth: boolean;

  constructor(code: FailureCode, status: number, message: string, fromHearth = false) {
    super(message);
    this.name = "ApiRequestError";
    this.code = code;
    this.status = status;
    this.fromHearth = fromHearth;
  }
}

export function failureCode(error: unknown): FailureCode {
  return error instanceof ApiRequestError ? error.code : "internal";
}

function codeForStatus(status: number): FailureCode {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "invalid_request";
  return "internal";
}

type AnswerListener = (status: number) => void;

const answerListeners = new Set<AnswerListener>();

/**
 * Hears the HTTP status of every answer an /api request gets, whoever gave
 * it: 401 when a sign-in has ended. Not called when no answer came.
 * Returns what stops it.
 */
export function onAnswer(listener: AnswerListener): () => void {
  answerListeners.add(listener);
  return () => {
    answerListeners.delete(listener);
  };
}

/**
 * Sends one request. Resolves with the response when the server answered
 * with success; anything else rejects with an `ApiRequestError` that carries
 * the server's error code, or "network" when no answer came.
 */
export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  // Asks Cloudflare Access for a 401 when the sign-in has ended, rather than a redirect to its sign-in page on
  // another site, which no page's request can follow.
  headers.set("X-Requested-With", "XMLHttpRequest");
  let response: Response;
  try {
    response = await fetch(path, { credentials: "same-origin", ...init, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError("network", 0, "The server could not be reached.");
  }
  for (const listener of answerListeners) listener(response.status);
  if (response.ok) return response;

  const body: unknown = await response.json().catch(() => null);
  const parsed = apiErrorSchema.safeParse(body);
  if (parsed.success) throw new ApiRequestError(parsed.data.error.code, response.status, parsed.data.error.message, true);
  throw new ApiRequestError(codeForStatus(response.status), response.status, `Request failed with status ${response.status}.`);
}

/** GET /api/session */
export async function fetchSession(signal?: AbortSignal): Promise<Session> {
  const response = await request("/api/session", { signal });
  const body: unknown = await response.json().catch(() => null);
  const parsed = sessionSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiRequestError("invalid_response", response.status, "The session did not match the expected shape.");
  }
  return parsed.data;
}

/** PATCH /api/me. The response body is not part of the contract, so it is not read. */
export async function patchPreferences(patch: PreferencesPatch): Promise<void> {
  await request("/api/me", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}
