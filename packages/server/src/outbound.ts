/**
 * The way out to the network that Hearth's own code has: GET requests to
 * the one host Hearth fetches from, under the rules below, from the server's
 * own address and with nothing of anyone's: GitHub Trending's searches
 * (src/github/runs.ts, docs/quantified.md, "GitHub Trending, as Hearth's
 * own").
 *
 * A request goes through three parts, each given to the next, so that the
 * rules are tested without a network:
 *
 * 1. The rules (`fetchFor`), at every request: https on the default port,
 *    to `HOST` alone, with no user name or password, `User-Agent: Hearth`
 *    and the headers the caller adds, and no cookie kept; up to 3
 *    redirects, on https to the same host; 20 seconds and 2 MiB of body,
 *    counted after decompression, for each answer. Anything else rejects
 *    with a FetchError whose code says why.
 * 2. The pace (`createPace`): requests to one host start at least 6.5
 *    seconds apart across the whole server, so at most 10 a minute,
 *    GitHub's search limit without a token. Stand-ins answer at once and
 *    are not paced.
 * 3. The transport: one request, one answer, no redirect followed. Node's
 *    own fetch on a server (`nodeTransport`), the stand-in file named by
 *    HEARTH_FETCH_STANDINS in end-to-end tests (`standInFile`), a test's own
 *    function in the server's tests.
 *
 * `outboundFor` picks the transport and the pace from the server's
 * settings; a server makes one (serve.ts), so that its pace holds every
 * request to the host.
 */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { processClock, type Clock } from "./clock";
import type { Config } from "./config";

/** The one host Hearth fetches from: GitHub's API, for GitHub Trending's searches. */
export const HOST = "api.github.com";

/** What Hearth's own code sends with a request besides the address. */
export type FetchInit = {
  /** Headers to add, such as the version of GitHub's API asked for. Every request also says `User-Agent: Hearth`. */
  readonly headers?: Readonly<Record<string, string>>;
};

/** An answer, read whole. A status that is not 2xx is an answer like any other, not an error. */
export type FetchResponse = {
  /** Where the answer came from, after redirects on the same host. */
  readonly url: string;
  readonly status: number;
  /** The status is 200 to 299. */
  readonly ok: boolean;
  /** Header names in lower case; set-cookie is left out. */
  readonly headers: Readonly<Record<string, string>>;
  /** The body, as UTF-8 text. */
  readonly text: string;
  /** The body parsed as JSON; throws when it is not JSON. */
  json(): unknown;
};

/** Why a fetch gave no answer. */
export const FETCH_ERROR_CODES = ["refused", "timeout", "too_large", "network", "stopped"] as const;
export type FetchErrorCode = (typeof FETCH_ERROR_CODES)[number];

/**
 * What a fetch rejects with when it has no answer to give:
 * - `refused`: the request breaks a rule and was not sent (not https, not
 *   `HOST`), or a redirect leads off https or to another host;
 * - `timeout`: the whole answer did not arrive in time;
 * - `too_large`: the body grew past the limit, and the download stopped;
 * - `network`: no connection could be made;
 * - `stopped`: the request is over, because whoever asked for it gave up.
 */
export class FetchError extends Error {
  readonly code: FetchErrorCode;
  constructor(code: FetchErrorCode, message: string) {
    super(message);
    this.name = "FetchError";
    this.code = code;
  }
}

/**
 * The platform's own Response, kept when this module loads: the class of
 * every answer Node's fetch gives. Never ask the global of the moment
 * instead. A library may put a class of its own there (the listener of
 * @hono/node-server does, and has to: see serve.ts), which the platform's answers
 * are no instance of, and every real answer would then count as none.
 */
const PlatformResponse = Response;

/** What every request says it comes from. */
export const USER_AGENT = "Hearth";
/** How long an answer may take, from sending its request to the last byte of its body. */
export const ANSWER_TIME_LIMIT_MS = 20_000;
/** The most body an answer may have, counted after decompression. */
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** How many redirects one fetch follows. */
export const MAX_REDIRECTS = 3;
/**
 * The least time between the starts of two requests to one host, across the
 * whole server: at most 10 a minute, which is what GitHub allows one address
 * for searches without a token.
 */
export const PACE_MS = 6_500;

/** The statuses fetch follows as redirects. Any other 3xx, such as 304, is an answer. */
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
/** Statuses whose answer has no body. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);
/** Headers of an answer that its reader never sees: no cookie is kept, nor handed over to be sent back. */
const HIDDEN_ANSWER_HEADERS: ReadonlySet<string> = new Set(["set-cookie", "set-cookie2"]);

/** A request that passed the rules, as a transport gets it. */
export type TransportRequest = {
  /** An https address on `HOST`, with no user name, password, port or fragment. */
  readonly url: string;
  /** Every header to send, names in lower case: `user-agent`, and those the caller added. */
  readonly headers: Readonly<Record<string, string>>;
  /** Aborted when the answer has taken too long, the request is over or the body grew too large: give up then. */
  readonly signal: AbortSignal;
};

/**
 * Makes one request and gives its answer as it arrives, without following a
 * redirect. It rejects when there is no answer: a FetchError with the code
 * "timeout" or "network" says which, and any other rejection counts as
 * "network". The rules do not wait for one that ignores its signal.
 */
export type Transport = (request: TransportRequest) => Promise<Response>;

/** Keeps requests to one host apart. */
export type Pace = {
  /**
   * Resolves when a request to `host` may start, and counts it as started.
   * Rejects, and leaves the line, when `signal` aborts first.
   */
  turn(host: string, signal: AbortSignal): Promise<void>;
};

/** The way out of a server: one transport, and for real hosts one pace for all of it. */
export type Outbound = {
  readonly transport: Transport;
  /** Null when the transport answers without a network, as stand-ins do: they are not paced. */
  readonly pace: Pace | null;
  readonly clock: Clock;
};

/** What `fetchFor` needs from whoever asks. */
export type FetchScope = {
  /** Aborts when the request is over. From then on, and for a request still on its way, the fetch rejects with "stopped". */
  readonly signal: AbortSignal;
};

/** What Node's fetch is called with. A test gives a made-up one that returns real Response objects. */
export type FetchFunction = (url: string, init: RequestInit) => Promise<Response>;

/** A stand-in's answer: status 200 unless given; a body sent as is when it is text, and as JSON otherwise. */
export type StandInAnswer = {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
};

/* -------------------------------------------------------------------------
 * The rules
 * ---------------------------------------------------------------------- */

/**
 * A fetch for Hearth's own code: the rules, then the pace, then the
 * transport.
 *
 * The promise it gives counts as handled from the start. When the request
 * is over, every fetch of it still waiting for its turn or its answer
 * rejects with "stopped", and nothing may be waiting for it any more. A
 * rejection nobody handles would be logged by the server's process, so
 * this one is heard here, and whoever still awaits the fetch is told all
 * the same.
 */
export function fetchFor(
  outbound: Outbound,
  scope: FetchScope,
): (url: string, init?: FetchInit) => Promise<FetchResponse> {
  const request = async (url: string, init?: FetchInit): Promise<FetchResponse> => {
    if (scope.signal.aborted) {
      throw new FetchError("stopped", "The request is over, so nothing was fetched.");
    }
    const first = checkAddress(url);
    const headers = headersOf(init);
    let address = first;
    for (let redirects = 0; ; redirects += 1) {
      const answer = await exchange(outbound, address, headers, scope.signal);
      if (answer.location === null) return toFetchResponse(address, answer);
      if (redirects === MAX_REDIRECTS) {
        throw refused(`${shown(first)} redirects more than ${MAX_REDIRECTS} times.`);
      }
      address = redirectTarget(answer.location, address, first.hostname);
    }
  };
  return (url: string, init?: FetchInit): Promise<FetchResponse> => {
    const answer = request(url, init);
    answer.catch(() => {});
    return answer;
  };
}

const refused = (message: string) => new FetchError("refused", message);
const stopped = (address: URL) => new FetchError("stopped", `The request is over, so the fetch gave up on ${shown(address)}.`);

function checkAddress(url: string): URL {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    throw refused(`Only whole addresses are fetched, such as https://${HOST}/, and ${JSON.stringify(cut(url, 80))} is not one.`);
  }
  if (address.protocol !== "https:") {
    const scheme = address.protocol.slice(0, -1);
    throw refused(`Only https addresses are fetched, not ${scheme} ones${address.host === "" ? "." : `: ${shown(address)}`}`);
  }
  if (address.username !== "" || address.password !== "") {
    throw refused(`An address may not hold a user name or password: ${shown(address)}`);
  }
  if (address.port !== "") {
    throw refused(`An address may not name a port: ${shown(address)}`);
  }
  if (address.hostname !== HOST) {
    throw refused(`${address.hostname} is not the host Hearth fetches from (${HOST}): ${shown(address)}`);
  }
  address.hash = "";
  return address;
}

/** The headers of a request: those the caller adds, named in lower case, and `User-Agent: Hearth`, which no caller replaces. */
function headersOf(init: FetchInit | undefined): Readonly<Record<string, string>> {
  const headers = new Map<string, string>();
  for (const [name, value] of Object.entries(init?.headers ?? {})) headers.set(name.toLowerCase(), value);
  headers.set("user-agent", USER_AGENT);
  return Object.freeze(Object.fromEntries(headers));
}

function redirectTarget(location: string, from: URL, host: string): URL {
  let target: URL;
  try {
    target = new URL(location, from);
  } catch {
    throw refused(`${shown(from)} redirects to an address that is not valid.`);
  }
  if (
    target.protocol !== "https:" ||
    target.username !== "" ||
    target.password !== "" ||
    target.port !== "" ||
    target.hostname !== host
  ) {
    throw refused(
      `${shown(from)} redirects to ${shown(target)}, which is not followed: only redirects on https to the same host are.`,
    );
  }
  target.hash = "";
  return target;
}

/** One request and its answer: a redirect to follow, or the answer read whole. */
type Exchanged =
  | { readonly location: string }
  | { readonly location: null; readonly status: number; readonly headers: Headers; readonly body: Uint8Array };

/**
 * Waits for the host's turn, sends one request and reads its answer whole,
 * within the time limit. A transport, or a body, that does not listen to its
 * signal is not waited for: the time limit and the end of the request
 * reject all the same.
 */
async function exchange(
  outbound: Outbound,
  address: URL,
  headers: Readonly<Record<string, string>>,
  stop: AbortSignal,
): Promise<Exchanged> {
  if (outbound.pace !== null) {
    try {
      await outbound.pace.turn(address.hostname, stop);
    } catch {
      throw stopped(address);
    }
  }
  if (stop.aborted) throw stopped(address);

  // Aborted when the time is up, the request is over or the body grew too large.
  const controller = new AbortController();
  const giveUp = (reason: FetchError) => {
    if (!controller.signal.aborted) controller.abort(reason);
  };
  const onStop = () => giveUp(stopped(address));
  stop.addEventListener("abort", onStop, { once: true });
  const cancelTimer = outbound.clock.after(ANSWER_TIME_LIMIT_MS, () =>
    giveUp(new FetchError("timeout", `No whole answer within ${ANSWER_TIME_LIMIT_MS / 1000} seconds: ${shown(address)}`)),
  );
  // Settles only by rejecting, with the reason the controller aborted for.
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
  });
  aborted.catch(() => {});

  try {
    const sent = (async () => outbound.transport({ url: address.href, headers, signal: controller.signal }))();
    let response: Response;
    try {
      response = await Promise.race([sent, aborted]);
    } catch (error) {
      if (controller.signal.aborted) {
        // An answer that still comes is not read.
        sent.then((late) => late instanceof PlatformResponse && discard(late), () => {});
        throw controller.signal.reason;
      }
      throw notReached(error, address);
    }
    if (!(response instanceof PlatformResponse)) {
      throw new FetchError("network", `Could not reach ${address.hostname}: the transport gave no answer.`);
    }
    const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get("location") : null;
    if (location !== null) {
      discard(response);
      return { location };
    }
    const body = await readWhole(response, address, controller.signal, aborted, giveUp);
    return { location: null, status: response.status, headers: response.headers, body };
  } finally {
    cancelTimer();
    stop.removeEventListener("abort", onStop);
  }
}

/** Reads a body to its end, stopping the download once it grows past the limit. */
async function readWhole(
  response: Response,
  address: URL,
  signal: AbortSignal,
  aborted: Promise<never>,
  giveUp: (reason: FetchError) => void,
): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const read = await Promise.race([reader.read(), aborted]);
      if (read.done) break;
      const chunk: unknown = read.value;
      if (!(chunk instanceof Uint8Array)) {
        throw new FetchError("network", `The answer from ${shown(address)} is not made of bytes.`);
      }
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        throw new FetchError("too_large", `The answer is larger than 2 MiB, so its download was stopped: ${shown(address)}`);
      }
      chunks.push(chunk);
    }
  } catch (error) {
    const reason: FetchError = signal.aborted
      ? (signal.reason as FetchError)
      : error instanceof FetchError
        ? error
        : new FetchError("network", `The answer from ${shown(address)} broke off${because(error)}`);
    // Stops the download: the transport listens to the signal, a stream to its cancel.
    giveUp(reason);
    reader.cancel(reason).catch(() => {});
    throw reason;
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function toFetchResponse(
  address: URL,
  answer: { readonly status: number; readonly headers: Headers; readonly body: Uint8Array },
): FetchResponse {
  const text = new TextDecoder().decode(answer.body);
  const headers: Record<string, string> = Object.fromEntries(
    [...answer.headers].filter(([name]) => !HIDDEN_ANSWER_HEADERS.has(name)),
  );
  return Object.freeze({
    url: address.href,
    status: answer.status,
    ok: answer.status >= 200 && answer.status <= 299,
    headers: Object.freeze(headers),
    text,
    json(): unknown {
      try {
        return JSON.parse(text);
      } catch (error) {
        throw new SyntaxError(`The answer from ${shown(address)} is not JSON${because(error)}`, { cause: error });
      }
    },
  });
}

function notReached(error: unknown, address: URL): FetchError {
  // A transport that knows why there is no answer says so itself, as the stand-ins do.
  if (error instanceof FetchError && (error.code === "network" || error.code === "timeout")) return error;
  return new FetchError("network", `Could not reach ${address.hostname}${because(error)}`);
}

/** Cancels a body nobody will read, so that its connection is let go. */
function discard(response: Response): void {
  response.body?.cancel().catch(() => {});
}

/* -------------------------------------------------------------------------
 * The pace
 * ---------------------------------------------------------------------- */

/**
 * Lets requests to one host start at least `gapMs` apart, in the order they
 * asked, whoever asks. One serves the whole server. A request that is over leaves the line and holds up no one
 * behind it, so one that ends while it waits leaves nothing owed.
 */
export function createPace(clock: Clock, gapMs: number = PACE_MS): Pace {
  type Waiter = { readonly go: () => void };
  type Line = { lastStart: number; waiting: Waiter[]; cancelWake: (() => void) | null };
  const lines = new Map<string, Line>();

  function next(line: Line): void {
    if (line.cancelWake !== null || line.waiting.length === 0) return;
    const now = clock.now();
    const wait = line.lastStart + gapMs - now;
    if (wait > 0) {
      line.cancelWake = clock.after(wait, () => {
        line.cancelWake = null;
        next(line);
      });
      return;
    }
    line.lastStart = now;
    line.waiting.shift()?.go();
    next(line);
  }

  return {
    turn(host, signal) {
      return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        let line = lines.get(host);
        if (line === undefined) {
          line = { lastStart: -Infinity, waiting: [], cancelWake: null };
          lines.set(host, line);
        }
        const own = line;
        const leave = () => {
          own.waiting = own.waiting.filter((waiter) => waiter !== self);
          if (own.waiting.length === 0 && own.cancelWake !== null) {
            own.cancelWake();
            own.cancelWake = null;
          }
          reject(signal.reason);
        };
        const self: Waiter = {
          go: () => {
            signal.removeEventListener("abort", leave);
            resolve();
          },
        };
        signal.addEventListener("abort", leave, { once: true });
        own.waiting.push(self);
        next(own);
      });
    },
  };
}

/* -------------------------------------------------------------------------
 * The transports
 * ---------------------------------------------------------------------- */

/**
 * Node's own fetch, as a server uses it: one request with `redirect:
 * "manual"`, which in Node hands back the redirect itself for the rules to
 * judge, and no cookies. It decompresses what it is sent, so the body the
 * rules count is the decompressed one. What it adds of its own
 * (accept-encoding, connection and the like) says nothing about anyone.
 */
export function nodeTransport(fetchFunction: FetchFunction = (url, init) => fetch(url, init)): Transport {
  return ({ url, headers, signal }) =>
    fetchFunction(url, { method: "GET", headers, redirect: "manual", credentials: "omit", signal });
}

/** A stand-in's answer as a transport gives it. Throws, as Response does, for a status outside 200 to 599 or a body where its status has none. */
export function standInResponse(answer: StandInAnswer): Response {
  const headers = new Headers(answer.headers);
  let body: string | null = null;
  if (typeof answer.body === "string") {
    body = answer.body;
  } else if (answer.body !== undefined) {
    body = JSON.stringify(answer.body);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  }
  return new Response(body, { status: answer.status ?? 200, headers });
}

/** Whether a stand-in's `url` is an https address without a query or fragment. */
function isStandInAddress(value: string): boolean {
  if (value.includes("?") || value.includes("#")) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** The fields of a stand-in's answer in the stand-in file. */
const answerFields = {
  status: z.number().int().min(200).max(599).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
};

/** What else an answer must be for a Response to carry it: each problem, with the field it is about. */
function answerProblems(answer: StandInAnswer): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  if (answer.status !== undefined && NULL_BODY_STATUSES.has(answer.status) && answer.body !== undefined) {
    problems.push({ field: "body", message: `An answer with status ${answer.status} has no body.` });
  }
  if (answer.headers !== undefined) {
    try {
      new Headers(answer.headers);
    } catch {
      problems.push({ field: "headers", message: "Holds a name or a value that HTTP does not allow." });
    }
  }
  return problems;
}

/** One entry of the stand-in file: an answer, or a failure, for the requests it matches. */
const standInSchema = z
  .strictObject({
    /** The address without its query: https://api.github.com/search/repositories. */
    url: z.string().refine(isStandInAddress, {
      error: "must be an https address without a query or fragment, such as https://api.github.com/search/repositories",
    }),
    /** Texts that the request's parameters of these names must hold, each somewhere in it. */
    query: z.record(z.string(), z.string()).optional(),
    ...answerFields,
    /** Fails the request as the network would. */
    error: z.enum(["network", "timeout"]).optional(),
  })
  .superRefine((entry, ctx) => {
    if (entry.error !== undefined && (entry.status !== undefined || entry.headers !== undefined || entry.body !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["error"],
        message: "An entry either fails with error or answers with status, headers and body.",
      });
    }
    for (const { field, message } of answerProblems(entry)) ctx.addIssue({ code: "custom", path: [field], message });
  });
const standInsSchema = z.array(standInSchema);
type StandIn = z.output<typeof standInSchema>;

/**
 * The stand-ins named by HEARTH_FETCH_STANDINS: a JSON list, read again at
 * every request, so that an end-to-end test changes the answers by writing
 * the file. Write it whole, by renaming a new file into place, so that no
 * request reads half of it.
 *
 * The first entry whose `url` is the request's address without its query,
 * and each of whose `query` texts is part of that parameter of the request,
 * answers: `status` (200 when left out), `headers` and `body`, sent as is
 * when it is text and as JSON otherwise; or `error`, "network" or "timeout",
 * at once. A request no entry answers fails as "network", and so does every
 * request while the file is missing, cannot be read or is not such a list,
 * with a message that says so. Nothing reaches the network.
 */
export function standInFile(path: string): Transport {
  return async ({ url }) => {
    const address = new URL(url);
    const entry = (await readStandIns(path)).find((candidate) => answers(candidate, address));
    if (entry === undefined) throw new FetchError("network", `No stand-in answers ${cut(url, 160)}.`);
    if (entry.error === "network") {
      throw new FetchError("network", `Could not reach ${address.hostname} (a stand-in's error).`);
    }
    if (entry.error === "timeout") {
      throw new FetchError(
        "timeout",
        `No whole answer within ${ANSWER_TIME_LIMIT_MS / 1000} seconds (a stand-in's error): ${shown(address)}`,
      );
    }
    return standInResponse(entry);
  };
}

async function readStandIns(path: string): Promise<StandIn[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    throw new FetchError("network", `The stand-in file ${path} cannot be read${because(error)}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new FetchError("network", `The stand-in file ${path} is not valid JSON.`);
  }
  const parsed = standInsSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue !== undefined && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    throw new FetchError("network", `The stand-in file ${path} is not a list of stand-ins: ${where}${issue?.message ?? ""}`);
  }
  return parsed.data;
}

function answers(entry: StandIn, address: URL): boolean {
  const own = new URL(entry.url);
  if (own.origin !== address.origin || own.pathname !== address.pathname) return false;
  return Object.entries(entry.query ?? {}).every(([name, text]) =>
    address.searchParams.getAll(name).some((value) => value.includes(text)),
  );
}

/**
 * No way out: every request fails as the network would, at once. What an
 * application gets when it is given none, as a test that is not about
 * GitHub Trending's searches is, so that nothing it does reaches a host.
 */
export const NO_WAY_OUT: Outbound = {
  transport: async () => {
    throw new FetchError("network", "This server was given no way out to other hosts.");
  },
  pace: null,
  clock: processClock,
};

/**
 * The way out of this server, from its settings: Node's fetch, paced, or
 * the stand-in file that HEARTH_FETCH_STANDINS names, unpaced. A server
 * makes one, so that its pace holds every request to the host.
 */
export function outboundFor(config: Pick<Config, "fetchStandIns">, clock: Clock = processClock): Outbound {
  if (config.fetchStandIns !== null) {
    return { transport: standInFile(config.fetchStandIns), pace: null, clock };
  }
  return { transport: nodeTransport(), pace: createPace(clock), clock };
}

/* -------------------------------------------------------------------------
 * Words
 * ---------------------------------------------------------------------- */

/** An address as a message shows it: without user name, password, query or fragment. */
function shown(address: URL): string {
  return cut(address.host === "" ? address.protocol : `${address.protocol}//${address.host}${address.pathname}`, 120);
}

/** The end of a message that gives an error's reason: " (the reason)." or ".". */
function because(error: unknown): string {
  // Node's fetch rejects with "fetch failed" and keeps the reason in `cause`.
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  return message === "" ? "." : ` (${cut(message, 120)}).`;
}

function cut(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1)}…`;
}
