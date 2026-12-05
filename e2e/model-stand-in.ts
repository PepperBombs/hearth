/**
 * A stand-in for every person's model, for the end-to-end tests against the
 * real server: started by playwright.config.ts on MODEL_PORT (e2e/servers.ts),
 * and asked by every copy of the server in place of the model a person
 * chose (HEARTH_MODEL_STANDIN). It speaks the part of OpenAI's chat
 * completions that packages/server/src/model/providers.ts uses: a POST to
 * /chat/completions, answered with one message. Anything else is 404. It
 * reaches no other host.
 *
 * It answers "Noted: " and the last message of the person's, as the server
 * sent it, but for the two requests the tests use (docs/quantified.md,
 * "Chat tools"), which it answers with a tool, where the server offers it:
 *
 * - "slept " and a number ("I slept 7.5 hours") calls `log` with that many
 *   hours on the metric of kind sleep it finds in the prompt by its
 *   `- metric` line, on the person's today. Once the server has answered,
 *   it says "Logged 7.5 hours of sleep." or, when the server refused, "Not
 *   logged: " and why.
 * - "How was my week", and "How was my Sleep this week?" as a metric's
 *   page asks it ("Ask about this"), calls `read_numbers` on every metric
 *   the prompt marks "log and read", by day, from the Monday of the week
 *   before to today, then says "Read 1 metric from 2026-11-23 to
 *   2026-12-01: 1 day with a value." or, refused, "Not read: " and why.
 *
 * Its tool calls have the same ID every time, as a provider's may: the
 * server makes its own key for each entry. A request that carries
 * `tool_choice` without tools, or an empty list of tools, is answered 400,
 * as OpenAI's API answers it, so that a test sees it.
 *
 * Run with Node, which strips the types: `node e2e/model-stand-in.ts <port>`.
 */
import { createServer } from "node:http";

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Usage: node e2e/model-stand-in.ts <port>");
  process.exit(2);
}

type Call = { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
type Message = { role?: unknown; content?: unknown; tool_calls?: unknown; tool_call_id?: unknown };
type Body = { messages?: unknown; tools?: unknown; tool_choice?: unknown };

/** The ID of every call the stand-in makes: the same each time. */
const CALL_ID = "call_1";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The text of the last message of the person's, as the server sent it. */
function lastUserText(messages: readonly Message[]): string {
  const last = messages.findLast((message) => message.role === "user");
  return typeof last?.content === "string" ? last.content : "";
}

/** The system prompt, where the server lists the metrics and says what today is. */
function systemText(messages: readonly Message[]): string {
  const system = messages.find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

/** The names of the tools the server offers. */
function offered(tools: unknown): string[] {
  if (!Array.isArray(tools)) return [];
  return tools.map((tool) => (tool as { function?: { name?: unknown } }).function?.name).filter((name): name is string => typeof name === "string");
}

/** The person's today, from the prompt's "Today is Tuesday 1 December 2026": "2026-12-01". */
function todayIn(system: string): string | null {
  const match = /Today is \w+ (\d{1,2}) (\w+) (\d{4})/.exec(system);
  const month = match ? MONTHS.indexOf(match[2] ?? "") : -1;
  if (!match || month < 0) return null;
  return new Date(Date.UTC(Number(match[3]), month, Number(match[1]))).toISOString().slice(0, 10);
}

/** The Monday of the week before a day's. */
function mondayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - sinceMonday - 7);
  return date.toISOString().slice(0, 10);
}

/** The IDs of the prompt's metrics whose `- metric` line matches: `- metric k-3f9x2q7ab4: "Sleep", sleep, hours, …`. */
function metricsIn(system: string, line: RegExp): string[] {
  return system
    .split("\n")
    .map((text) => /^- metric (k-[a-z0-9]+): (.*)$/.exec(text))
    .filter((match): match is RegExpExecArray => match !== null && line.test(match[2] ?? ""))
    .map((match) => match[1] ?? "");
}

/** A metric's kind comes after its own name, quoted, when it has one. */
const ofKind = (kind: string) => new RegExp(`^(?:"(?:[^"\\\\]|\\\\.)*", )?${kind}, `);

/** The answer to a message: text, or calls of tools. */
type Answer = { content: string | null; calls?: { name: string; input: unknown }[] };

/** What the stand-in says to the person's last message. */
function answerTo(messages: readonly Message[], tools: readonly string[]): Answer {
  const text = lastUserText(messages);
  const system = systemText(messages);
  const slept = /slept\s+(\d+(?:\.\d+)?)/i.exec(text);
  if (slept && tools.includes("log")) {
    const [sleep] = metricsIn(system, ofKind("sleep"));
    if (!sleep) return { content: "There is no metric of sleep here to log to." };
    return { content: null, calls: [{ name: "log", input: { metric: sleep, value: Number(slept[1]), unit: "hours" } }] };
  }
  if (/how was my (?:.+ this )?week/i.test(text) && tools.includes("read_numbers")) {
    const today = todayIn(system);
    const read = metricsIn(system, / log and read(, |$)/);
    if (!today || read.length === 0) return { content: "Nothing here is marked log and read." };
    return { content: null, calls: [{ name: "read_numbers", input: { metrics: read, from: mondayBefore(today), to: today, by: "day" } }] };
  }
  return { content: `Noted: ${text}` };
}

/** What the stand-in says once the server has answered its call: the last message is the tool's. */
function answerToTool(messages: readonly Message[]): Answer {
  const outcome = messages.at(-1);
  const content = typeof outcome?.content === "string" ? outcome.content : "";
  const asked = messages.findLast((message) => message.role === "assistant" && Array.isArray(message.tool_calls));
  const call = (asked?.tool_calls as Call[] | undefined)?.find((candidate) => candidate.id === outcome?.tool_call_id);
  const name = call?.function?.name;
  const input = (() => {
    try {
      return JSON.parse(String(call?.function?.arguments)) as { value?: number };
    } catch {
      return {};
    }
  })();
  let answer: unknown = null;
  try {
    answer = JSON.parse(content);
  } catch {
    // A refusal is plain text.
  }
  if (name === "log") {
    const logged = (answer as { logged?: unknown } | null)?.logged === true;
    return { content: logged ? `Logged ${input.value} hours of sleep.` : `Not logged: ${content}` };
  }
  if (name === "read_numbers") {
    const read = answer as { from?: string; to?: string; metrics?: { summary?: { days?: number } }[] } | null;
    if (!read?.metrics) return { content: `Not read: ${content}` };
    const days = read.metrics.reduce((sum, metric) => sum + (metric.summary?.days ?? 0), 0);
    const metrics = read.metrics.length === 1 ? "1 metric" : `${read.metrics.length} metrics`;
    return { content: `Read ${metrics} from ${read.from} to ${read.to}: ${days === 1 ? "1 day" : `${days} days`} with a value.` };
  }
  return { content: `Noted: ${content}` };
}

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://stand-in").pathname;
  const refuse = (status: number, message: string) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: { message } }));
  };
  if (request.method !== "POST" || path !== "/chat/completions") {
    refuse(404, "The stand-in model answers POST /chat/completions alone.");
    return;
  }
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    let body: Body | null;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Body | null;
    } catch {
      refuse(400, "The body is not JSON.");
      return;
    }
    if (body?.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length === 0)) {
      refuse(400, "An empty list of tools is refused: leave tools out.");
      return;
    }
    if (body?.tool_choice !== undefined && body?.tools === undefined) {
      refuse(400, "tool_choice is refused without tools.");
      return;
    }
    const messages = Array.isArray(body?.messages) ? (body.messages as Message[]) : [];
    const answer = messages.at(-1)?.role === "tool" ? answerToTool(messages) : answerTo(messages, offered(body?.tools));
    const calls = (answer.calls ?? []).map((call) => ({ id: CALL_ID, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }));
    const message = { role: "assistant", content: answer.content, ...(calls.length > 0 ? { tool_calls: calls } : {}) };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ choices: [{ index: 0, finish_reason: calls.length > 0 ? "tool_calls" : "stop", message }] }));
  });
});

server.listen(port, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close(() => process.exit(0)));
