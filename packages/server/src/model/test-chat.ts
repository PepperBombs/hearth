/**
 * Helpers for the tests of the chat and of its tools for numbers
 * (src/model/*.test.ts, src/numbers/seen.test.ts): a fetch that answers as
 * a person's model would over OpenAI's protocol, and the world of
 * src/numbers/test-numbers.ts with a model in it that calls the tools a
 * test tells it to. Not part of the running server, and nothing here
 * reaches a real model.
 */
import { expect } from "vitest";
import { numbersWorld } from "../numbers/test-numbers";
import { LIN, SAM } from "../test-world";

export const KEY = "sk-test-key-123";

/** One request a model was sent. */
export type Sent = { url: string; headers: Headers; body: Record<string, unknown> };

/** One event of a chat's answer. */
export type Event = { type: string; [key: string]: unknown };

/** A fetch that answers each request with the next of `answers`, given what was sent. */
export function fakeModel(answers: ((sent: Sent) => Response)[]) {
  const sent: Sent[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
    sent.push(request);
    const answer = answers[sent.length - 1];
    if (!answer) throw new Error(`The model was asked ${sent.length} times; the test expected ${answers.length}.`);
    return answer(request);
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

/** What a service answers over OpenAI's protocol: one message of the model's. */
export const openAiAnswer = (message: Record<string, unknown>, finish = "stop") =>
  Response.json({ choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content: null, ...message } }] });

/** One call of a tool, as OpenAI's protocol carries it. */
export const toolCall = (id: string, name: string, input: unknown) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(input) },
});

/** The events of a chat's answer, once its stream has ended. */
export async function eventsOf(response: Response): Promise<Event[]> {
  expect(response.headers.get("content-type")).toMatch(/text\/event-stream/);
  return (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice("data: ".length)) as Event);
}

/** The system prompt a request carried. */
export const systemOf = (sent: Sent) => String((sent.body.messages as { content: string }[])[0]!.content);

/** A tool the model calls, and its input. */
export type Call = [name: string, input: unknown];

/** One message of the person's, answered: what the tools gave the model, and what the person was sent. */
export type Turn = {
  chatId: string;
  /** The events of the answer, after the one that names a new conversation. */
  events: Event[];
  /** What the model did, as the person was sent it. */
  actions: Event[];
  /** What each tool answered, in the calls' order: its JSON read, or the words of a refusal. */
  results: unknown[];
  /** The requests the model was sent for this message. */
  requests: Sent[];
};

/**
 * The family, their numbers and a clock (`numbersWorld`), with a model that
 * does what a test tells it: 23:05 UTC on Monday 30 November 2026 unless
 * told otherwise, which is Tuesday morning in Shanghai and still Monday
 * afternoon in California.
 */
export function chatWorld(start = "2026-11-30T23:05:00.000Z") {
  const queue: ((sent: Sent) => Response)[] = [];
  const sent: Sent[] = [];
  const modelFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
    sent.push(request);
    const answer = queue.shift();
    if (!answer) throw new Error("The model was asked once more than the test told it to answer.");
    return answer(request);
  }) as typeof globalThis.fetch;
  const w = numbersWorld(start, undefined, { modelFetch });

  /** Gives a person a model of their own. */
  const saveModel = async (who: string) => {
    const response = await w.call(who, "PUT", "/api/me/model", { protocol: "openai", baseUrl: "https://api.example.com/v1", model: "chat-1", apiKey: KEY });
    expect(response.status).toBe(200);
  };

  /** What a space's owners let an assistant do there. */
  const assistant = (spaceId: string, level: "none" | "view" | "edit") => {
    w.db.prepare("UPDATE spaces SET assistant = ? WHERE id = ?").run(level, spaceId);
  };

  /** A person's own settings, as `PATCH /api/me` takes them. */
  const prefer = async (who: string, preferences: Record<string, unknown>) => {
    expect((await w.call(who, "PATCH", "/api/me", preferences)).status).toBe(200);
  };

  /**
   * Says something as a person, in a new conversation or in one of
   * theirs, and gives the events of the answer and the conversation's ID.
   */
  const say = async (who: string, spaceId: string, text: string, chatId?: string) => {
    const events = await eventsOf(await w.call(who, "POST", "/api/chat", { spaceId, message: text, ...(chatId ? { chatId } : {}) }));
    const rest = events.filter((event) => event.type !== "ping");
    if (chatId) return { chatId, events: rest };
    expect(rest[0]).toMatchObject({ type: "chat", chatId: expect.any(String) });
    return { chatId: rest[0]!.chatId as string, events: rest.slice(1) };
  };

  /**
   * One message answered by a model that calls tools: each of `steps` is
   * one request's calls, under the IDs call_1, call_2 and so on every
   * time, as a provider's IDs repeat; then it says `text`.
   */
  const ask = async (
    who: string,
    spaceId: string,
    steps: readonly Call[] | readonly (readonly Call[])[],
    options: { chatId?: string; message?: string; text?: string } = {},
  ): Promise<Turn> => {
    const isCall = (step: Call | readonly Call[]): step is Call => typeof step[0] === "string";
    const lists = (steps.length > 0 && isCall(steps[0]!) ? [steps] : steps) as readonly (readonly Call[])[];
    for (const calls of lists) {
      queue.push(() => openAiAnswer({ tool_calls: calls.map(([name, input], index) => toolCall(`call_${index + 1}`, name, input)) }, "tool_calls"));
    }
    queue.push(() => openAiAnswer({ content: options.text ?? "Done." }));
    const from = sent.length;
    const { chatId, events } = await say(who, spaceId, options.message ?? "Please do.", options.chatId);
    const requests = sent.slice(from);
    // A turn that ended early leaves answers nobody asked for: the next turn starts clean.
    queue.length = 0;
    const messages = (requests.at(-1)?.body.messages ?? []) as { role: string; content?: unknown }[];
    const results = messages
      .filter((message) => message.role === "tool")
      .map((message) => {
        const content = String(message.content);
        return content.startsWith("{") ? (JSON.parse(content) as unknown) : content;
      });
    return { chatId, events, actions: events.filter((event) => event.type === "action"), results, requests };
  };

  /** A conversation as the server kept it. */
  const kept = async (who: string, spaceId: string, chatId: string) => {
    const response = await w.call(who, "GET", `/api/spaces/${spaceId}/chats/${chatId}`);
    expect(response.status).toBe(200);
    return ((await response.json()) as { entries: Record<string, unknown>[] }).entries;
  };

  /** A metric's entries as its person reads them, the newest first. */
  const entries = async (who: string, spaceId: string, metricId: string) => {
    const response = await w.call(who, "GET", `/api/spaces/${spaceId}/metrics/${metricId}/entries`);
    expect(response.status).toBe(200);
    return ((await response.json()) as { entries: Record<string, unknown>[] }).entries;
  };

  return {
    ...w,
    /** Every request any model was sent, in order. */
    sent,
    /** Answers the next requests to a model as the test says, one each. */
    answer: (...answers: ((sent: Sent) => Response)[]) => {
      queue.push(...answers);
    },
    saveModel,
    assistant,
    prefer,
    say,
    ask,
    kept,
    entries,
  };
}

export type ChatWorld = ReturnType<typeof chatWorld>;

/**
 * `chatWorld` with Lin in Shanghai, her weight in jin, and Sam in
 * California, in US units: each has a model, and their own space and
 * Family let an assistant read and change.
 */
export async function numbersChat(start?: string): Promise<ChatWorld> {
  const w = chatWorld(start);
  await w.prefer(LIN, { timeZone: "Asia/Shanghai", jin: true });
  await w.prefer(SAM, { timeZone: "America/Los_Angeles", units: "us" });
  for (const who of [LIN, SAM]) await w.saveModel(who);
  for (const space of [w.linsSpace, w.samsSpace, w.family]) w.assistant(space, "edit");
  return w;
}

/** An entry's ID, as the server makes one. */
export const ENTRY_ID = expect.stringMatching(/^e-[0-9a-z]{10}$/);

/** A metric's ID, as the server makes one. */
export const METRIC_ID = expect.stringMatching(/^k-[0-9a-z]{10}$/);

/** What a tool answers for what is not there, or not the person's model's to use. */
export const NOT_HERE = "There is no such metric or entry here, or it is not one you may use.";

/** A text without the IDs of metrics and entries, whose random letters and digits could spell a number looked for. */
export const withoutIds = (text: string) => text.replace(/\b[ke]-[0-9a-z]{10}\b/g, "<id>");
