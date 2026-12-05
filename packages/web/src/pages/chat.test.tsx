/**
 * The chat page and the conversations the server keeps (docs/chat.md,
 * "The chat"): the list of the person's own conversations in a space,
 * opening one, a new one getting its ID, changing the space, deleting, and
 * what the page says when the server turns a message down. The whole web
 * app is drawn against a stand-in for the server.
 */
import type { ChatEntry, ChatEvent, ChatSummary, Entry, NumberAction, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate, type InitialEntry } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

const summary = (id: string, title: string, updatedAt: string): ChatSummary => ({ id, title, createdAt: updatedAt, updatedAt });

type Refusal = { status: number; message: string };

class FakeServer {
  locale: "en" | "zh" = "en";
  chats: Record<string, ChatSummary[]> = {
    [PERSONAL]: [summary("c-recent", "Plan the week", "2026-11-20T09:00:00.000Z"), summary("c-older", "Groceries", "2026-11-01T09:00:00.000Z")],
    [FAMILY]: [summary("c-family", "Holiday list", "2026-11-10T09:00:00.000Z")],
  };
  entries: Record<string, ChatEntry[]> = {
    "c-recent": [
      { kind: "user", text: "Keep notes for me" },
      { kind: "model", text: "I changed Notes for you." },
      { kind: "failure", failure: "too_many_steps", detail: "" },
    ],
    "c-older": [{ kind: "user", text: "Groceries please" }],
    "c-family": [{ kind: "user", text: "Holiday list" }],
  };
  /** What POST /api/chat answers: a refusal before the stream, or these events. */
  refuse: Refusal | null = null;
  events: ChatEvent[] = [
    { type: "chat", chatId: "c-new", title: "Hello there" },
    { type: "text", text: "Noted: Hello there" },
    { type: "done" },
  ];
  /** Keeps the stream open after the events, as a model still answering does, until the page stops reading. */
  hang = false;
  /** Whether the page stopped the last stream. */
  stopped = false;
  /** Holds POST /api/chat's answer back until it settles, as a slow network does. */
  gate: Promise<void> | null = null;
  /** Keeps the stream open after the events until this settles, as a model that takes its time to finish does. */
  finish: Promise<void> | null = null;
  requests: string[] = [];
  bodies: unknown[] = [];
  /** Whether the person has saved a model with its key, and how far the assistant may go in their own space. */
  hasKey = true;
  personalAssistant: "none" | "view" | "edit" = "edit";
  familyAssistant: "none" | "view" | "edit" = "edit";
  /** Whether the person reads body weight in jin. */
  jin = false;
  /** The entries the space's metrics hold now, which Undo deletes or changes back; what each change sent. */
  kept: Entry[] = [];
  patches: { entryId: string; patch: unknown }[] = [];
  /** The status the next delete or change of an entry is refused with, once; whether reading a metric's entries fails. */
  refuseEntry: number | null = null;
  entriesFail = false;
  /** Holds a delete or a change of an entry back until it settles; and a reading of a metric's entries. */
  entryGate: Promise<void> | null = null;
  readGate: Promise<void> | null = null;
  /** More events of the same turn, sent once `after` settles, as a model that goes on working does; then the stream ends. */
  later: { after: Promise<void>; events: ChatEvent[] } | null = null;
  /** Holds back what the person's model is, as a slow network does: until then the box is off. */
  modelGate: Promise<void> | null = null;

  session(): Session {
    const me = { id: "u1", name: "Sam Example", role: "owner" as const };
    return {
      user: { id: "u1", email: "sam@example.com", name: "Sam Example", locale: this.locale, theme: "light", timeZone: "UTC", units: "metric", jin: this.jin, currency: null, leaderboardsHidden: false },
      spaces: [
        { id: PERSONAL, kind: "personal", name: "", role: "owner", members: [me], assistant: this.personalAssistant },
        { id: FAMILY, kind: "group", name: "Family", role: "owner", members: [me], assistant: this.familyAssistant },
      ],
      canCreateGroups: false,
      canInvitePeople: false,
      version: "test",
    };
  }

  answer(path: string, init: RequestInit): Response {
    const method = init.method ?? "GET";
    this.requests.push(`${method} ${path}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const refused = (status: number, message: string) =>
      json({ error: { code: status === 404 ? "not_found" : "conflict", message } }, status);
    if (path === "/api/session") return json(this.session());
    if (path === "/api/me/model") return json({ protocol: "openai", baseUrl: "https://api.example.com/v1", model: "sample", hasKey: this.hasKey });
    const assistant = /^\/api\/spaces\/([^/]+)\/assistant$/.exec(path);
    if (assistant && method === "PUT") {
      const { level } = JSON.parse(String(init.body)) as { level: "none" | "edit" };
      if (decodeURIComponent(assistant[1]!) === PERSONAL) this.personalAssistant = level;
      return new Response(null, { status: 204 });
    }
    const list = /^\/api\/spaces\/([^/]+)\/chats$/.exec(path);
    if (list) return json({ chats: this.chats[decodeURIComponent(list[1]!)] ?? [] });
    const one = /^\/api\/spaces\/([^/]+)\/chats\/([^/]+)$/.exec(path);
    if (one) {
      const spaceId = decodeURIComponent(one[1]!);
      const chat = (this.chats[spaceId] ?? []).find((candidate) => candidate.id === decodeURIComponent(one[2]!));
      if (!chat) return refused(404, "Not found.");
      if (method === "DELETE") {
        this.chats[spaceId] = this.chats[spaceId]!.filter((candidate) => candidate !== chat);
        return new Response(null, { status: 204 });
      }
      return json({ chat, entries: this.entries[chat.id] ?? [] });
    }
    const entriesOf = /^\/api\/spaces\/[^/]+\/metrics\/([^/]+)\/entries\?from=([^&]+)&to=([^&]+)$/.exec(path);
    if (entriesOf && method === "GET") {
      if (this.entriesFail) return json({ error: { code: "internal", message: "It failed." } }, 500);
      const [, metricId, from, to] = entriesOf as unknown as [string, string, string, string];
      return json({ entries: this.kept.filter((entry) => entry.metricId === metricId && entry.day >= from && entry.day <= to) });
    }
    const entryOf = /^\/api\/spaces\/[^/]+\/entries\/([^/]+)$/.exec(path);
    if (entryOf && (method === "DELETE" || method === "PATCH")) {
      if (this.refuseEntry !== null) {
        const status = this.refuseEntry;
        this.refuseEntry = null;
        return json({ error: { code: status === 404 ? "not_found" : "internal", message: "Refused." } }, status);
      }
      const entry = this.kept.find((candidate) => candidate.id === entryOf[1]);
      if (!entry) return refused(404, "Not found.");
      if (method === "DELETE") {
        this.kept = this.kept.filter((candidate) => candidate !== entry);
        return new Response(null, { status: 204 });
      }
      const patch = JSON.parse(String(init.body)) as Partial<Entry>;
      this.patches.push({ entryId: entry.id, patch });
      Object.assign(entry, patch);
      return json(entry);
    }
    if (path === "/api/chat" && method === "POST") {
      const body = JSON.parse(String(init.body)) as { spaceId: string; chatId?: string; message: string };
      this.bodies.push(body);
      if (this.refuse) return refused(this.refuse.status, this.refuse.message);
      const started = this.events.find((event) => event.type === "chat");
      if (started?.type === "chat") this.chats[body.spaceId]!.unshift(summary(started.chatId, started.title, "2026-11-23T09:00:00.000Z"));
      const text = this.events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
      const hang = this.hang;
      const finish = this.finish;
      const later = this.later;
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode(text));
          if (later) {
            void later.after.then(() => {
              controller.enqueue(new TextEncoder().encode(later.events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")));
              controller.close();
            });
            return;
          }
          if (finish) {
            void finish.then(() => controller.close());
            return;
          }
          if (!hang) return controller.close();
          // A fetch that is stopped ends its body with an AbortError, as a browser's does.
          const stop = () => {
            this.stopped = true;
            controller.error(new DOMException("The operation was aborted.", "AbortError"));
          };
          if (init.signal?.aborted) return stop();
          init.signal?.addEventListener("abort", stop);
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return refused(404, "No such route.");
  }
}

/** Where the page's address is now, what the navigation there handed over, and the browser's Back. */
let where = "";
let handedOver: unknown = null;
let back = () => {};
function Address() {
  const location = useLocation();
  const navigate = useNavigate();
  where = location.pathname + location.search;
  handedOver = location.state;
  back = () => void navigate(-1);
  return null;
}

/** Draws the app at `at`, or at the last of several addresses, the ones before it in the history. */
function start(server: FakeServer, at: string | InitialEntry[] = "/chat") {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (server.gate && String(input) === "/api/chat") await server.gate;
    if (server.modelGate && String(input) === "/api/me/model") await server.modelGate;
    if (server.entryGate && /\/entries\/[^/?]+$/.test(String(input))) await server.entryGate;
    if (server.readGate && /\/entries\?/.test(String(input))) await server.readGate;
    return server.answer(String(input), init);
  });
  const entries = Array.isArray(at) ? at : [at];
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={entries} initialIndex={entries.length - 1}>
      <App queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })} />
      <Address />
    </MemoryRouter>,
  );
}

const conversations = () => screen.getByRole("navigation", { name: "Conversations" });
/** The list, once the session is read and the page drawn. */
const listed = () => screen.findByRole("navigation", { name: "Conversations" });
const box = () => screen.getByRole("textbox", { name: "Message your model" });
const send = (text: string) => {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
const searchOf = () => Object.fromEntries(new URL(where, "http://localhost").searchParams);
/** What a new conversation offers to say, in the order drawn. */
const exampleTexts = () => within(screen.getByRole("group", { name: "Examples" })).getAllByRole("button").map((button) => button.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the list of conversations", () => {
  it("lists the person's conversations in the space, the one used last first, each with when it was used", async () => {
    const server = new FakeServer();
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    const links = within(conversations()).getAllByRole("link");
    expect(links.map((link) => link.querySelector(".clip")?.textContent)).toEqual(["Plan the week", "Groceries"]);
    expect(links[0]!.querySelector("time")?.getAttribute("dateTime")).toBe("2026-11-20T09:00:00.000Z");
    expect(links[0]!.getAttribute("href")).toBe(`/chat?space=${PERSONAL}&chat=c-recent`);
    // /chat alone is the personal space and a new conversation: nothing is open.
    expect(links.every((link) => link.getAttribute("aria-current") === null)).toBe(true);
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/chats`);
    expect(within(conversations()).getByRole("button", { name: "Delete conversation Groceries" })).toBeTruthy();
  });

  it("says so when there is none yet", async () => {
    const server = new FakeServer();
    server.chats[PERSONAL] = [];
    start(server);
    expect(await within(await listed()).findByText("No conversations here yet.")).toBeTruthy();
  });
});

describe("opening a conversation", () => {
  it("draws what was kept, and keeps it open in the address", async () => {
    const server = new FakeServer();
    start(server);
    fireEvent.click(await within(await listed()).findByRole("link", { name: /Plan the week/ }));

    expect(await screen.findByText("I changed Notes for you.")).toBeTruthy();
    expect(screen.getByText("Keep notes for me")).toBeTruthy();
    expect(screen.getByText("Your model took too many steps and was stopped.")).toBeTruthy();
    expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-recent" });
    expect(server.requests).toContain(`GET /api/spaces/${PERSONAL}/chats/c-recent`);
    expect(within(conversations()).getByRole("link", { name: /Plan the week/ }).getAttribute("aria-current")).toBe("page");
  });

  it("opens the conversation the address names, as after a reload, and sends what follows to it", async () => {
    const server = new FakeServer();
    server.events = [{ type: "text", text: "Noted: more" }, { type: "done" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();

    send("more");
    expect(await screen.findByText("Noted: more")).toBeTruthy();
    expect(server.bodies).toEqual([{ spaceId: PERSONAL, chatId: "c-older", message: "more" }]);
    expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-older" });
  });

  it("keeps what was said before out of the live region, so opening it does not read it all aloud", async () => {
    const server = new FakeServer();
    server.events = [{ type: "text", text: "Noted: Hello there" }, { type: "done" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect((await screen.findByText("Keep notes for me")).closest("[aria-live]")).toBeNull();
    send("Hello there");
    const answer = await screen.findByText("Noted: Hello there");
    expect(answer.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByText("Hello there", { selector: "div" }).closest("[aria-live]")).not.toBeNull();
    expect(screen.getByText("Keep notes for me").closest("[aria-live]")).toBeNull();
  });

  it("reads a conversation afresh each time it is opened", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("link", { name: /Groceries/ }));
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    expect(screen.queryByText("Keep notes for me")).toBeNull();

    server.entries["c-recent"]!.push({ kind: "model", text: "Said in another tab." });
    fireEvent.click(within(conversations()).getByRole("link", { name: /Plan the week/ }));
    expect(await screen.findByText("Said in another tab.")).toBeTruthy();

    // Also after a new conversation was open in between.
    server.entries["c-recent"]!.push({ kind: "model", text: "And in another." });
    fireEvent.click(within(conversations()).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(screen.queryByText("Keep notes for me")).toBeNull());
    fireEvent.click(within(conversations()).getByRole("link", { name: /Plan the week/ }));
    expect(await screen.findByText("And in another.")).toBeTruthy();
    expect(server.requests.filter((request) => request === `GET /api/spaces/${PERSONAL}/chats/c-recent`)).toHaveLength(3);
  });

  it("starts a new one when the conversation is gone", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-deleted`);
    expect(await screen.findByText("This conversation is gone.")).toBeTruthy();
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
  });
});

describe("a new conversation", () => {
  it("gets its ID into the address, in place of the new one, and into the list", async () => {
    const server = new FakeServer();
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    const reads = () => server.requests.filter((request) => request === `GET /api/spaces/${PERSONAL}/chats`).length;
    const before = reads();

    send("Hello there");
    expect(await screen.findByText("Noted: Hello there")).toBeTruthy();
    expect(screen.getByText("Hello there", { selector: "div" })).toBeTruthy();
    expect(server.bodies).toEqual([{ spaceId: PERSONAL, message: "Hello there" }]);
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-new" }));
    expect(await within(conversations()).findByRole("link", { name: /Hello there/ })).toBeTruthy();
    expect(reads()).toBeGreaterThan(before);
    // It was not read back: the page drew what the turn sent.
    expect(server.requests).not.toContain(`GET /api/spaces/${PERSONAL}/chats/c-new`);

    // The next message goes to it.
    server.events = [{ type: "text", text: "Noted: again" }, { type: "done" }];
    send("again");
    expect(await screen.findByText("Noted: again")).toBeTruthy();
    expect(server.bodies[1]).toEqual({ spaceId: PERSONAL, chatId: "c-new", message: "again" });
    expect(screen.getByText("Noted: Hello there")).toBeTruthy();
  });

  it("keeps the first message on screen while it gets its ID", async () => {
    const server = new FakeServer();
    server.events = [{ type: "chat", chatId: "c-new", title: "Zebra flicker" }];
    server.hang = true;
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    const removed: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node instanceof Element && node.textContent?.includes("You: Zebra flicker")) removed.push(node.outerHTML);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    send("Zebra flicker");
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-new" }));
    observer.disconnect();
    expect(screen.getByText("Zebra flicker", { selector: "div" })).toBeTruthy();
    expect(removed).toEqual([]);
  });

  it("takes the place of the new one in the history, so Back leaves the chat", async () => {
    const server = new FakeServer();
    start(server, ["/", "/chat"]);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    send("Hello there");
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-new" }));
    act(() => back());
    await waitFor(() => expect(where).toBe("/"));
  });

  it("is what New conversation opens", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect(screen.queryByText("Groceries please")).toBeNull();
  });

  it("is where a message sent right after New conversation goes, with only the click's microtasks in between, and the message stays", async () => {
    const server = new FakeServer();
    let release!: () => void;
    server.gate = new Promise<void>((resolve) => (release = resolve));
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(box(), { target: { value: "Hello there" } });

    // The click and the key as a browser delivers them, each its own task: between them only the click's
    // microtasks run, not work the page put off for later. (act() would draw everything first.)
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const actEnvironment = scope.IS_REACT_ACT_ENVIRONMENT;
    scope.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      within(conversations()).getByRole("button", { name: "New conversation" }).click();
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    } finally {
      scope.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    }

    // The new conversation is open, with the message in it, waiting for its answer.
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect(screen.getByText("Hello there", { selector: "div" })).toBeTruthy();
    expect(screen.queryByText("Groceries please")).toBeNull();
    release();
    expect(await screen.findByText("Noted: Hello there")).toBeTruthy();
    expect(server.bodies).toEqual([{ spaceId: PERSONAL, message: "Hello there" }]);
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-new" }));
  });
});

describe("stopping a new conversation before it has its ID", () => {
  it("leaves nothing of it in the next one", async () => {
    const server = new FakeServer();
    server.hang = true;
    server.events = [];
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    send("buy milk");
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(server.stopped).toBe(true));
    expect(await screen.findByText("Stopped.")).toBeTruthy();

    server.hang = false;
    server.events = [{ type: "chat", chatId: "c-two", title: "and eggs" }, { type: "text", text: "Noted: and eggs" }, { type: "done" }];
    send("and eggs");
    expect(await screen.findByText("Noted: and eggs")).toBeTruthy();
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-two" }));
    expect(screen.queryByText("buy milk")).toBeNull();
    expect(server.bodies[1]).toEqual({ spaceId: PERSONAL, message: "and eggs" });
  });

  it("stops it when New conversation is chosen, so it does not open again", async () => {
    const server = new FakeServer();
    server.hang = true;
    server.events = [{ type: "chat", chatId: "c-one", title: "buy milk" }];
    server.entries["c-one"] = [{ kind: "user", text: "buy milk" }];
    let release!: () => void;
    server.gate = new Promise<void>((resolve) => (release = resolve));
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    send("buy milk");
    expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("button", { name: "New conversation" }));
    release();
    await waitFor(() => expect(server.stopped).toBe(true));
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy();
    expect(searchOf()).toEqual({ space: PERSONAL });
    expect(screen.queryByText("buy milk", { selector: "div" })).toBeNull();
  });
});

describe("changing the space", () => {
  it("starts afresh in that space and lists that space's conversations", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Family" }));
    await waitFor(() => expect(searchOf()).toEqual({ space: FAMILY }));
    expect(screen.queryByText("Keep notes for me")).toBeNull();
    expect(await within(conversations()).findByRole("link", { name: /Holiday list/ })).toBeTruthy();
    expect(within(conversations()).queryByRole("link", { name: /Plan the week/ })).toBeNull();
    expect(server.requests).toContain(`GET /api/spaces/${FAMILY}/chats`);

    // A message there starts a conversation of that space, with nothing of the other.
    server.events = [{ type: "text", text: "Noted: packing" }, { type: "done" }];
    send("packing");
    expect(await screen.findByText("Noted: packing")).toBeTruthy();
    expect(server.bodies).toEqual([{ spaceId: FAMILY, message: "packing" }]);
  });
});

describe("leaving a conversation while it answers", () => {
  it("stops the turn, and nothing of it shows in the conversation opened next", async () => {
    const server = new FakeServer();
    server.hang = true;
    server.events = [{ type: "text", text: "Thinking about it" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    send("and milk");
    expect(await screen.findByText("Thinking about it")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Family" }));
    await waitFor(() => expect(server.stopped).toBe(true));
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy();
    expect(screen.queryByText("Thinking about it")).toBeNull();
    expect(screen.queryByText("Stopped.")).toBeNull();
  });
});

describe("deleting a conversation", () => {
  it("asks first, and deleting the open one starts a new one", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();

    fireEvent.click(within(conversations()).getByRole("button", { name: "Delete conversation Plan the week" }));
    let dialog = await screen.findByRole("dialog", { name: "Delete this conversation?" });
    // What the model logged is in Today and Trends, not in the conversation: the dialog says it stays.
    expect(within(dialog).getByText("It cannot be undone. What your model logged stays.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.some((request) => request.startsWith("DELETE"))).toBe(false);

    fireEvent.click(within(conversations()).getByRole("button", { name: "Delete conversation Plan the week" }));
    dialog = await screen.findByRole("dialog", { name: "Delete this conversation?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(within(conversations()).queryByRole("link", { name: /Plan the week/ })).toBeNull());
    expect(server.requests).toContain(`DELETE /api/spaces/${PERSONAL}/chats/c-recent`);
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect(screen.queryByText("Keep notes for me")).toBeNull();
    expect(within(conversations()).getByRole("link", { name: /Groceries/ })).toBeTruthy();
  });

  it("gives focus to New conversation once the deleted one's row is gone", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    const trash = within(conversations()).getByRole("button", { name: "Delete conversation Groceries" });
    expect(trash.getAttribute("aria-haspopup")).toBe("dialog");
    trash.focus();
    fireEvent.click(trash);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(within(conversations()).queryByRole("link", { name: /Groceries/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(within(conversations()).getByRole("button", { name: "New conversation" })));
  });

  it("takes the deleted one's place in the history", async () => {
    const server = new FakeServer();
    start(server, ["/", `/chat?space=${PERSONAL}&chat=c-recent`]);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("button", { name: "Delete conversation Plan the week" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this conversation?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    act(() => back());
    await waitFor(() => expect(where).toBe("/"));
  });

  it("leaves the open conversation open when another one is deleted", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("button", { name: "Delete conversation Groceries" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(within(conversations()).queryByRole("link", { name: /Groceries/ })).toBeNull());
    expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-recent" });
    expect(screen.getByText("Keep notes for me")).toBeTruthy();
  });
});

describe("a message the server turns down", () => {
  it("in a conversation that is gone: says so, puts the message back and starts a new one", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    server.refuse = { status: 404, message: "Not found." };
    send("still there?");
    expect(await screen.findByText("This conversation is gone.")).toBeTruthy();
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect((box() as HTMLTextAreaElement).value).toBe("still there?");
  });

  it("while it answers elsewhere", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    server.refuse = { status: 409, message: "This conversation is still answering, in another window or tab." };
    send("and eggs");
    expect(await screen.findByText("This conversation is still answering, in another window or tab.")).toBeTruthy();
    expect((box() as HTMLTextAreaElement).value).toBe("and eggs");
    // What was refused is not shown as said.
    expect(screen.queryByText("and eggs", { selector: "div" })).toBeNull();
    expect(searchOf()).toEqual({ space: PERSONAL, chat: "c-older" });
  });

  it("when it is full, with a way to start a new one", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    server.refuse = { status: 409, message: "This conversation is full. Start a new one." };
    send("one more");
    const said = await screen.findByText("This conversation is full. Start a new one.");
    fireEvent.click(within(said.parentElement!).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect((box() as HTMLTextAreaElement).value).toBe("one more");
  });

  it("when the person has too many conversations for a new one", async () => {
    const server = new FakeServer();
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    server.refuse = { status: 409, message: "You have 500 conversations here. Delete some to start a new one." };
    send("hello");
    expect(await screen.findByText("You have 500 conversations here. Delete some to start a new one.")).toBeTruthy();
  });
});

describe("a notice of the server", () => {
  it("does not show again after the person leaves the conversation and comes back", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    server.refuse = { status: 409, message: "This conversation is still answering, in another window or tab." };
    send("and eggs");
    expect(await screen.findByText("This conversation is still answering, in another window or tab.")).toBeTruthy();
    server.refuse = null;
    fireEvent.click(within(conversations()).getByRole("link", { name: /Plan the week/ }));
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("link", { name: /Groceries/ }));
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    expect(screen.queryByText("This conversation is still answering, in another window or tab.")).toBeNull();
  });

  it("that a conversation is gone does not show again on the next new conversation", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-deleted`);
    expect(await screen.findByText("This conversation is gone.")).toBeTruthy();
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    fireEvent.click(within(conversations()).getByRole("link", { name: /Groceries/ }));
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect(screen.queryByText("This conversation is gone.")).toBeNull();
  });
});

describe("on a phone", () => {
  it("opens the list in a dialog, and closes it once a conversation is chosen", async () => {
    const server = new FakeServer();
    start(server);
    fireEvent.click(await screen.findByRole("button", { name: "Conversations" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversations" });
    fireEvent.click(await within(dialog).findByRole("link", { name: /Groceries/ }));
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("a new conversation, before anything is said", () => {
  it("greets the person, says what the chat is for and offers examples of what to say", async () => {
    const server = new FakeServer();
    start(server);
    expect(await screen.findByRole("heading", { level: 2, name: "What would you like to log?" })).toBeTruthy();
    expect(screen.getByText("Tell your model what to log, or ask about your numbers.")).toBeTruthy();
    expect(exampleTexts()).toEqual(["Slept 7.5 hours", "Lunch 35", "Weight 70.2", "How was my week?"]);
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    expect(server.requests.some((request) => request.startsWith("POST"))).toBe(false);

    // Sent, it is a conversation: the greeting and its examples go.
    send("Hello there");
    expect(await screen.findByText("Noted: Hello there")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "What would you like to log?" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Examples" })).toBeNull();
  });

  it("puts an example in the box to send or change, with the cursor after it, and sends nothing by itself", async () => {
    const server = new FakeServer();
    start(server);
    const example = await screen.findByRole("button", { name: "Slept 7.5 hours" });
    // Not before the box can be written in: an example put into a box that is off could not be sent.
    await waitFor(() => expect((example as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(example);
    const field = box() as HTMLTextAreaElement;
    expect(field.value).toBe("Slept 7.5 hours");
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([15, 15]);
    expect(server.bodies).toEqual([]);
    // Still a new conversation: the examples stay, and another one takes the first one's place.
    fireEvent.click(screen.getByRole("button", { name: "How was my week?" }));
    expect(field.value).toBe("How was my week?");
    expect(server.bodies).toEqual([]);

    // The person changes it, and sends it themselves.
    fireEvent.change(field, { target: { value: "How was my week? And the one before?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(server.bodies).toEqual([{ spaceId: PERSONAL, message: "How was my week? And the one before?" }]));
  });

  it("keeps its examples off until the box can be written in", async () => {
    const server = new FakeServer();
    let open = () => {};
    server.modelGate = new Promise<void>((resolve) => (open = resolve));
    start(server);
    const example = (await screen.findByRole("button", { name: "Lunch 35" })) as HTMLButtonElement;
    expect(example.disabled).toBe(true);
    expect((box() as HTMLTextAreaElement).disabled).toBe(true);
    await act(async () => open());
    await waitFor(() => expect(example.disabled).toBe(false));
  });

  it("offers only what the space and its level allow: to log where the model may change, sleep and weight in one's own space", async () => {
    // One's own space, where the model may only read: nothing to log.
    const reads = new FakeServer();
    reads.personalAssistant = "view";
    start(reads);
    await screen.findByRole("heading", { name: "What would you like to log?" });
    expect(exampleTexts()).toEqual(["How was my week?"]);
    cleanup();

    // A group, which keeps Wealth's metrics alone: spending, and the question.
    const family = new FakeServer();
    start(family, `/chat?space=${FAMILY}`);
    await screen.findByRole("heading", { name: "What would you like to log?" });
    expect(exampleTexts()).toEqual(["Lunch 35", "How was my week?"]);
    cleanup();

    // A group where the model may only read.
    const familyReads = new FakeServer();
    familyReads.familyAssistant = "view";
    start(familyReads, `/chat?space=${FAMILY}`);
    await screen.findByRole("heading", { name: "What would you like to log?" });
    expect(exampleTexts()).toEqual(["How was my week?"]);
  });

  it("greets and gives its examples in Chinese", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    start(server);
    expect(await screen.findByRole("heading", { level: 2, name: "想记录点什么？" })).toBeTruthy();
    expect(screen.getByText("告诉你的模型要记录什么，或者问问你的数据。")).toBeTruthy();
    const examples = screen.getByRole("group", { name: "示例" });
    expect(within(examples).getAllByRole("button").map((button) => button.textContent)).toEqual(["睡了 7.5 小时", "午饭 35", "体重 140.4 斤", "我这一周怎么样？"]);
    const example = within(examples).getByRole("button", { name: "体重 140.4 斤" }) as HTMLButtonElement;
    await waitFor(() => expect(example.disabled).toBe(false));
    fireEvent.click(example);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("体重 140.4 斤");
  });

  it("is not what an open conversation shows: no greeting, no introduction", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "What would you like to log?" })).toBeNull();
    expect(screen.queryByText(/Tell your model what to log/)).toBeNull();
    expect(screen.queryByRole("group", { name: "Examples" })).toBeNull();
  });

  it("asks for a model first, under the greeting, when the person has none", async () => {
    const server = new FakeServer();
    server.hasKey = false;
    start(server);
    expect(await screen.findByRole("link", { name: "Choose your model" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What would you like to log?" })).toBeTruthy();
    expect((box() as HTMLTextAreaElement).disabled).toBe(true);
    // In place of the examples: nothing here can be said yet.
    expect(screen.queryByRole("group", { name: "Examples" })).toBeNull();
  });

  it("offers to allow the assistant, under the greeting, where it is off", async () => {
    const server = new FakeServer();
    server.personalAssistant = "none";
    start(server);
    const allow = await screen.findByRole("button", { name: "Allow it here" });
    expect(screen.getByRole("heading", { name: "What would you like to log?" })).toBeTruthy();
    expect((box() as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.queryByRole("group", { name: "Examples" })).toBeNull();

    // Allowed, the examples take its place, those of logging too: "Allow it here" lets the model change.
    fireEvent.click(allow);
    await waitFor(() => expect(screen.queryByRole("group", { name: "Examples" })).not.toBeNull());
    expect(exampleTexts()).toEqual(["Slept 7.5 hours", "Lunch 35", "Weight 70.2", "How was my week?"]);
  });
});

describe("a question another page hands over (\"Ask about this\")", () => {
  const asked = (state: unknown, space = PERSONAL): InitialEntry => ({ pathname: "/chat", search: `?space=${space}`, state });

  it("is put in the box, unsent, with the cursor after it, and is taken once", async () => {
    const server = new FakeServer();
    start(server, ["/trends", asked({ draft: "How was my Sleep this week?" })]);
    await listed();
    const field = box() as HTMLTextAreaElement;
    await waitFor(() => expect(field.value).toBe("How was my Sleep this week?"));
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect([field.selectionStart, field.selectionEnd]).toEqual([27, 27]);
    expect(server.bodies).toEqual([]);
    // A new conversation of the space, as its greeting shows.
    expect(screen.getByRole("heading", { name: "What would you like to log?" })).toBeTruthy();
    // Taken: this entry of the history carries it no longer, and is still the one after the page it came from.
    expect(handedOver).toBeNull();
    expect(searchOf()).toEqual({ space: PERSONAL });

    // The person writes something else, opens a conversation and comes back: what they wrote stands.
    fireEvent.change(field, { target: { value: "Never mind" } });
    fireEvent.click(within(conversations()).getByRole("link", { name: /Groceries/ }));
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    act(() => back());
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    await screen.findByRole("heading", { name: "What would you like to log?" });
    expect((box() as HTMLTextAreaElement).value).toBe("Never mind");
    expect(server.bodies).toEqual([]);

    // Sent by the person, it is said in that space.
    fireEvent.change(box(), { target: { value: "How was my Sleep this week?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(server.bodies).toEqual([{ spaceId: PERSONAL, message: "How was my Sleep this week?" }]));
  });

  it("waits in the box while the box is off, and takes the cursor once it can be written in", async () => {
    const server = new FakeServer();
    let open = () => {};
    server.modelGate = new Promise<void>((resolve) => (open = resolve));
    start(server, [asked({ draft: "How was my Spending this week?" }, FAMILY)]);
    await listed();
    const field = box() as HTMLTextAreaElement;
    await waitFor(() => expect(field.value).toBe("How was my Spending this week?"));
    expect(field.disabled).toBe(true);
    expect(document.activeElement).not.toBe(field);
    await act(async () => open());
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.disabled).toBe(false);
    expect([field.selectionStart, field.selectionEnd]).toEqual([30, 30]);
    expect(searchOf()).toEqual({ space: FAMILY });
    expect(server.bodies).toEqual([]);
  });

  it("takes nothing that is no question: the box stays empty and takes no cursor", async () => {
    for (const state of [null, "How was my week?", { draft: "" }, { draft: 7 }, { question: "How was my week?" }]) {
      const server = new FakeServer();
      start(server, [asked(state)]);
      await listed();
      await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
      expect((box() as HTMLTextAreaElement).value).toBe("");
      expect(document.activeElement).not.toBe(box());
      cleanup();
    }
  });
});

describe("the box to write in", () => {
  it("sends on Enter, and not on Shift+Enter or while a character is being composed", async () => {
    const server = new FakeServer();
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(box(), { target: { value: "Hello there" } });
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    expect(server.bodies).toEqual([]);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(await screen.findByText("Noted: Hello there")).toBeTruthy();
    expect(server.bodies).toEqual([{ spaceId: PERSONAL, message: "Hello there" }]);
    expect((box() as HTMLTextAreaElement).value).toBe("");
  });

  it("says the model is working, for screen readers too, while a turn runs, and offers Stop in place of Send", async () => {
    const server = new FakeServer();
    server.hang = true;
    server.events = [];
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    send("and milk");
    const working = await screen.findByText("Working…");
    expect(working.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped.")).toBeTruthy();
    expect(screen.queryByText("Working…")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });
});

describe("what is said", () => {
  it("draws the model's replies from Markdown, and the person's own words as they wrote them", async () => {
    const server = new FakeServer();
    server.events = [
      { type: "chat", chatId: "c-new", title: "List" },
      { type: "text", text: "Here is **your list**:\n\n- milk\n- eggs\n\nSee [the docs](https://example.com/docs)." },
      { type: "done" },
    ];
    start(server);
    await within(await listed()).findByRole("link", { name: /Plan the week/ });
    send("Make it **bold** <b>please</b>");
    const strong = await screen.findByText("your list");
    expect(strong.tagName).toBe("STRONG");
    const reply = strong.closest("[aria-live]") as HTMLElement;
    expect(within(reply).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["milk", "eggs"]);
    const link = within(reply).getByRole("link", { name: "the docs" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    // What the person wrote is not Markdown, nor HTML.
    const said = screen.getByText("Make it **bold** <b>please</b>", { selector: "div" });
    expect(said.querySelector("strong, b")).toBeNull();
    expect(document.querySelectorAll("strong")).toHaveLength(1);
  });

  it("draws a reply kept from before from Markdown too", async () => {
    const server = new FakeServer();
    server.entries["c-older"] = [
      { kind: "user", text: "Groceries please" },
      { kind: "model", text: "Done:\n\n1. *Milk*\n2. `Eggs`" },
    ];
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    const milk = await screen.findByText("Milk");
    expect(milk.tagName).toBe("EM");
    expect(screen.getByText("Eggs").tagName).toBe("CODE");
  });
});

describe("the list's parts by day", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("puts each conversation under Today, Yesterday, Previous 7 days or Older, on the reader's clock, with a time or a short date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 23, 12, 0));
    const at = (day: number, hours: number, minutes: number, month = 11) => new Date(2026, month - 1, day, hours, minutes).toISOString();
    const server = new FakeServer();
    server.chats[PERSONAL] = [
      summary("c-today", "Plan the week", at(23, 9, 5)),
      summary("c-yesterday", "Groceries", at(22, 20, 0)),
      summary("c-week", "Garden", at(19, 8, 0)),
      summary("c-old", "Books", at(1, 8, 0)),
      summary("c-older", "Recipes", at(30, 8, 0, 10)),
    ];
    start(server);
    const list = await listed();
    await within(list).findByRole("link", { name: /Plan the week/ });
    expect(within(list).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Today",
      "Yesterday",
      "Previous 7 days",
      "Older",
    ]);
    const under = (heading: string) =>
      within(within(list).getByRole("heading", { level: 3, name: heading }).parentElement!)
        .getAllByRole("link")
        .map((link) => [link.querySelector(".clip")?.textContent, link.querySelector("time")?.textContent]);
    expect(under("Today")).toEqual([["Plan the week", "09:05"]]);
    expect(under("Yesterday")).toEqual([["Groceries", "Nov 22"]]);
    expect(under("Previous 7 days")).toEqual([["Garden", "Nov 19"]]);
    expect(under("Older")).toEqual([
      ["Books", "Nov 1"],
      ["Recipes", "Oct 30"],
    ]);
  });
});

describe("the top bar", () => {
  it("names the open conversation, and the page for a new one, and starts a new one from its own button", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    const bar = screen.getByRole("banner");
    await waitFor(() => expect(within(bar).getByRole("heading", { level: 1 }).textContent).toBe("Plan the week"));
    expect(document.title).toBe("Plan the week · Hearth");

    fireEvent.click(within(bar).getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(searchOf()).toEqual({ space: PERSONAL }));
    expect(screen.queryByText("Keep notes for me")).toBeNull();
    expect(within(bar).getByRole("heading", { level: 1 }).textContent).toBe("Chat");
    expect(within(bar).getByRole("button", { name: "Conversations" }).getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("names the page where the list is beside the conversation, which marks the open one; the tab still names the conversation", async () => {
    // The main column as wide as on a computer: (jsdom lays nothing out, and measures everything 0 wide.)
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 600));
    try {
      const server = new FakeServer();
      start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
      expect(await screen.findByText("Keep notes for me")).toBeTruthy();
      await waitFor(() => expect(document.title).toBe("Plan the week · Hearth"));
      expect(within(screen.getByRole("banner")).getByRole("heading", { level: 1 }).textContent).toBe("Chat");
    } finally {
      measure.mockRestore();
    }
  });
});

describe("in Chinese", () => {
  it("names the list, a new conversation and each delete button in Chinese, and asks in Chinese", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    start(server);
    const list = await screen.findByRole("navigation", { name: "对话记录" });
    expect(within(list).getByRole("button", { name: "新对话" })).toBeTruthy();
    fireEvent.click(await within(list).findByRole("button", { name: "删除对话“Groceries”" }));
    const dialog = await screen.findByRole("dialog", { name: "删除这个对话？" });
    expect(within(dialog).getByText("删除后无法恢复。模型记下的数据会保留。")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "删除" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "取消" })).toBeTruthy();
  });
});

describe("an open conversation where the box is off", () => {
  it("says the assistant is off above the box, and allowing it there opens the box", async () => {
    const server = new FakeServer();
    server.personalAssistant = "none";
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    const allow = await screen.findByRole("button", { name: "Allow it here" });
    expect(screen.getByText("Your model may not change anything in this space yet.")).toBeTruthy();
    expect((box() as HTMLTextAreaElement).disabled).toBe(true);
    fireEvent.click(allow);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Allow it here" })).toBeNull());
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    expect(server.requests).toContain(`PUT /api/spaces/${PERSONAL}/assistant`);
    // Still the conversation: no greeting.
    expect(screen.getByText("Keep notes for me")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "What would you like to log?" })).toBeNull();
  });

  it("asks for a model above the box when the person has none", async () => {
    const server = new FakeServer();
    server.hasKey = false;
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Choose your model" })).toBeTruthy();
    expect((box() as HTMLTextAreaElement).disabled).toBe(true);
  });
});

describe("the greeting", () => {
  it("balances its lines, so that no word or two is left alone on the last", async () => {
    const server = new FakeServer();
    start(server);
    const heading = await screen.findByRole("heading", { level: 2, name: "What would you like to log?" });
    expect(heading.className).toContain("text-balance");
    expect(screen.getByText(/Tell your model what to log/).className).toContain("text-balance");
  });
});

describe("what a screen reader hears", () => {
  /** The live region of the conversation that `inside` is in. */
  const regionOf = (inside: HTMLElement) => inside.closest(".overflow-y-auto")!.querySelector<HTMLElement>('[aria-live="polite"]');
  const hidden = /(^|\s)(empty:)?hidden(\s|$)/;

  it("has the live region on the page before the first message of a visit, so that it and Working… are announced", async () => {
    const server = new FakeServer();
    server.hang = true;
    server.events = [];
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    const region = regionOf(screen.getByText("Groceries please"));
    expect(region).not.toBeNull();
    // Empty, it is still drawn (jsdom applies no :empty rule: the class stands in for it).
    expect(region!.className).not.toMatch(hidden);
    send("and milk");
    expect((await screen.findByText("Working…")).closest("[aria-live]")).toBe(region);
    expect(screen.getByText("and milk", { selector: "div" }).closest("[aria-live]")).toBe(region);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped.")).toBeTruthy();
  });

  it("has it in a new conversation too, before anything is said", async () => {
    const server = new FakeServer();
    start(server);
    const greeting = await screen.findByRole("heading", { level: 2, name: "What would you like to log?" });
    const region = regionOf(greeting);
    expect(region).not.toBeNull();
    expect(region!.className).not.toMatch(hidden);
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    send("Hello there");
    expect((await screen.findByText("Noted: Hello there")).closest("[aria-live]")).toBe(region);
  });

  it("can reach the conversation from the keyboard, as a named region that scrolls", async () => {
    const server = new FakeServer();
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    const log = screen.getByRole("region", { name: "Messages" });
    expect(log.tabIndex).toBe(0);
    expect(log.className).toContain("overflow-y-auto");
    expect(within(log).getByText("Keep notes for me")).toBeTruthy();
  });

  it("names the region in Chinese too", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Keep notes for me")).toBeTruthy();
    expect(screen.getByRole("region", { name: "消息" })).toBeTruthy();
  });
});

describe("reading back while a turn runs", () => {
  it("is not taken to the end when the turn ends with nothing new", async () => {
    const server = new FakeServer();
    let end = () => {};
    server.finish = new Promise<void>((resolve) => (end = resolve));
    server.events = [{ type: "text", text: "Noted: and milk" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-older`);
    expect(await screen.findByText("Groceries please")).toBeTruthy();
    const view = screen.getByText("Groceries please").closest<HTMLElement>(".overflow-y-auto")!;
    let top = 0;
    Object.defineProperty(view, "scrollHeight", { configurable: true, get: () => 1000 });
    Object.defineProperty(view, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(view, "scrollTop", { configurable: true, get: () => top, set: (value: number) => (top = value) });
    send("and milk");
    expect(await screen.findByText("Noted: and milk")).toBeTruthy();
    expect(top).toBe(1000); // a new entry still goes to the end
    top = 100; // the person scrolls up to read
    fireEvent.scroll(view);
    act(() => end());
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy();
    expect(top).toBe(100);
  });
});

describe("what the model did with numbers", () => {
  // Wednesday 2 December 2026, noon: the person's today, and the clock Undo's 24 hours are counted on.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const SLEEP = { metricId: "k-sleep00001", metricName: null, metricKind: "sleep" } as const;
  const AN_HOUR_AGO = "2026-12-02T11:00:00.000Z";
  const LOGGED: NumberAction = { action: "number_logged", ...SLEEP, unit: null, currency: null, entryId: "e-0000000001", day: "2026-12-01", value: 450, at: AN_HOUR_AGO };
  const CHANGED: NumberAction = {
    action: "number_changed",
    ...SLEEP,
    unit: null,
    currency: null,
    entryId: "e-0000000001",
    day: "2026-12-01",
    value: 390,
    note: null,
    previousDay: "2026-12-01",
    previous: 450,
    previousNote: null,
    at: "2026-12-02T11:01:00.000Z",
  };
  const entryOf = (rest: Partial<Entry> = {}): Entry => ({
    id: "e-0000000001",
    metricId: SLEEP.metricId,
    day: "2026-12-01",
    at: null,
    value: 450,
    currency: null,
    tag: null,
    note: null,
    source: "chat",
    createdBy: "u1",
    createdAt: AN_HOUR_AGO,
    updatedAt: AN_HOUR_AGO,
    ...rest,
  });
  const ENTRIES_OF_THE_DAY = `GET /api/spaces/${PERSONAL}/metrics/k-sleep00001/entries?from=2026-12-01&to=2026-12-01`;

  /** A name as it is read: a value and a day keep their spaces from breaking, which no reader hears. */
  const named = (text: string) => (name: string) => name.replaceAll(" ", " ") === text;
  const undoOf = (sentence: string) => screen.queryByRole("button", { name: named(`Undo: ${sentence}`) });
  const findUndoOf = (sentence: string) => screen.findByRole("button", { name: named(`Undo: ${sentence}`) });
  /** The line of an action, and where its Undo says how it went. */
  const cardOf = (sentence: string) => screen.getByText(sentence).closest<HTMLElement>("[data-action]")!;
  const statusOf = (sentence: string) => within(cardOf(sentence)).getByRole("status");
  /** Lets what was asked for be answered and drawn. */
  const settle = async () => {
    for (let turn = 0; turn < 5; turn += 1) await act(async () => {});
  };

  it("says a number logged as it happens, with Undo, which deletes the entry", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.events = [
      { type: "chat", chatId: "c-new", title: "I slept 7.5 hours" },
      { type: "action", ...LOGGED },
      { type: "text", text: "Logged 7.5 hours of sleep." },
      { type: "done" },
    ];
    start(server);
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    send("I slept 7.5 hours");

    const line = await screen.findByText("Logged 7.5 h of Sleep for Tue, Dec 1");
    // Said by the model, for whoever cannot see where the line stands; its value and its day never break in two.
    expect(line.textContent).toBe("Your model: Logged 7.5 h of Sleep for Tue, Dec 1");
    expect(line.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
    expect(cardOf("Logged 7.5 h of Sleep for Tue, Dec 1").dataset.action).toBe("number_logged");
    // Its place in the conversation: after the message, before the reply.
    const order = line.compareDocumentPosition(screen.getByText("Logged 7.5 hours of sleep."));
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const undo = await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    expect(undo.textContent).toBe("Undo");
    expect(server.requests).toContain(ENTRIES_OF_THE_DAY);
    const status = statusOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    expect(status.textContent).toBe("");

    undo.focus();
    fireEvent.click(undo);
    await waitFor(() => expect(status.textContent).toBe("Undone: the entry is deleted."));
    expect(server.requests).toContain(`DELETE /api/spaces/${PERSONAL}/entries/e-0000000001`);
    expect(server.kept).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    // The button went with what it did: the keyboard is where the line says so, not lost on the page.
    expect(document.activeElement).toBe(status);
    // The line stays: it is what happened, and what went to the provider.
    expect(screen.getByText("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
  });

  it("offers Undo only for the last thing done to an entry, and puts a change back as it was", async () => {
    const server = new FakeServer();
    server.kept = [entryOf({ value: 390 })];
    server.entries["c-recent"] = [
      { kind: "user", text: "I slept 7.5 hours" },
      { kind: "action", ...LOGGED },
      { kind: "user", text: "No, 6.5" },
      { kind: "action", ...CHANGED },
    ];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    const change = await screen.findByText("Changed Sleep from 7.5 h to 6.5 h");
    // Kept from before this visit: drawn, and not read aloud again.
    expect(change.closest("[aria-live]")).toBeNull();
    const undo = await findUndoOf("Changed Sleep from 7.5 h to 6.5 h");
    // The entry no longer holds what was logged: taking that back would take the change with it.
    expect(undoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeNull();

    fireEvent.click(undo);
    await waitFor(() => expect(statusOf("Changed Sleep from 7.5 h to 6.5 h").textContent).toBe("Undone: the entry is as it was before."));
    expect(server.patches).toEqual([{ entryId: "e-0000000001", patch: { value: 450 } }]);
    expect(server.kept).toEqual([entryOf()]);
    expect(undoOf("Changed Sleep from 7.5 h to 6.5 h")).toBeNull();
    // The entry is as it was logged again, and that can be taken back in its turn.
    fireEvent.click(await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1"));
    await waitFor(() => expect(statusOf("Logged 7.5 h of Sleep for Tue, Dec 1").textContent).toBe("Undone: the entry is deleted."));
    expect(server.kept).toEqual([]);
  });

  it("takes Undo from a number logged once the model moves its entry to another day, while the turn still runs", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    let goOn = () => {};
    const moved: NumberAction = { ...CHANGED, value: 450, day: "2026-11-30" };
    server.events = [{ type: "chat", chatId: "c-new", title: "I slept 7.5 hours" }, { type: "action", ...LOGGED }];
    server.later = { after: new Promise<void>((resolve) => (goOn = resolve)), events: [{ type: "action", ...moved }, { type: "done" }] };
    start(server);
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));
    send("I slept 7.5 hours, no, that was the night before");
    expect(await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();

    // The model's second step, as the server has done it by the time it says so.
    server.kept = [entryOf({ day: "2026-11-30" })];
    act(() => goOn());
    const undo = await findUndoOf("Moved Sleep, 7.5 h, from Tue, Dec 1 to Mon, Nov 30");
    // What the model did is read again wherever the space's numbers are drawn: the first line's day no longer holds the entry.
    await waitFor(() => expect(undoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeNull());
    fireEvent.click(undo);
    await waitFor(() => expect(server.patches).toEqual([{ entryId: "e-0000000001", patch: { day: "2026-12-01" } }]));
  });

  it("offers no Undo after 24 hours, and asks nothing for it", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED, at: "2026-12-01T11:59:00.000Z" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    expect(server.requests.some((request) => request.includes("/entries"))).toBe(false);
  });

  it("takes Undo away when its 24 hours run out while the page stays open", async () => {
    // This test's clock runs, and the card's own timer with it.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const server = new FakeServer();
    server.kept = [entryOf()];
    // Logged a minute less than a day ago.
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED, at: "2026-12-01T12:01:00.000Z" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    act(() => vi.advanceTimersByTime(30_000));
    expect(undoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    act(() => vi.advanceTimersByTime(31_000));
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    // The line stays, and the entry: nobody pressed anything.
    expect(screen.getByText("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    expect(server.kept).toEqual([entryOf()]);
  });

  it("does nothing when Undo is pressed after its 24 hours, on a device that slept through their end", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED, at: "2026-12-01T12:01:00.000Z" }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    const undo = await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    // Asleep, a device runs no timer: two minutes on it wakes with the button still drawn.
    vi.setSystemTime(new Date("2026-12-02T12:02:00.000Z"));
    fireEvent.click(undo);
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    expect(server.requests.some((request) => request.startsWith("DELETE"))).toBe(false);
    expect(server.kept).toEqual([entryOf()]);
    expect(statusOf("Logged 7.5 h of Sleep for Tue, Dec 1").textContent).toBe("");
  });

  it("offers no Undo for a change that left the entry as it was: there is nothing to put back", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    // The model "changed" 7.5 hours to 7.5 hours, which the server keeps as it was done.
    server.entries["c-recent"] = [{ kind: "action", ...CHANGED, value: 450 }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Changed Sleep from 7.5 h to 7.5 h")).toBeTruthy();
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    expect(server.requests.some((request) => request.includes("/entries"))).toBe(false);
  });

  it("offers no Undo for an entry that is gone or that was changed since, beside one that still is as it was logged", async () => {
    const server = new FakeServer();
    // Of three numbers logged, the first was deleted on its metric's page, and the third changed there to 7 h.
    server.kept = [entryOf({ id: "e-0000000002", value: 30 }), entryOf({ id: "e-0000000003", value: 420 })];
    server.entries["c-recent"] = [
      { kind: "action", ...LOGGED },
      { kind: "action", ...LOGGED, entryId: "e-0000000002", value: 30 },
      { kind: "action", ...LOGGED, entryId: "e-0000000003", value: 480 },
    ];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await findUndoOf("Logged 0.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    expect(undoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeNull();
    expect(undoOf("Logged 8 h of Sleep for Tue, Dec 1")).toBeNull();
    // One day of one metric is read once, however many lines are about it.
    expect(server.requests.filter((request) => request === ENTRIES_OF_THE_DAY)).toHaveLength(1);
  });

  it("offers no Undo for money whose currency was changed since: the same number of dollars is not what the model left", async () => {
    const server = new FakeServer();
    const SPENDING = { metricId: "k-spending01", metricName: null, metricKind: "spending" } as const;
    const lunch = (rest: Partial<Entry>): Entry => entryOf({ metricId: SPENDING.metricId, currency: "CNY", ...rest });
    // Three lunches the model logged in yuan; it then changed the first from 40 to 35. On Spending's page, where an
    // amount and its currency change together, the person set the first and the third right: they were dollars.
    server.kept = [lunch({ value: 3500, currency: "USD" }), lunch({ id: "e-0000000002", value: 2000 }), lunch({ id: "e-0000000003", value: 1500, currency: "USD" })];
    server.entries["c-recent"] = [
      { kind: "action", ...CHANGED, ...SPENDING, currency: "CNY", previous: 4000, value: 3500 },
      { kind: "action", ...LOGGED, ...SPENDING, currency: "CNY", entryId: "e-0000000002", value: 2000 },
      { kind: "action", ...LOGGED, ...SPENDING, currency: "CNY", entryId: "e-0000000003", value: 1500 },
    ];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await findUndoOf("Logged CN¥20.00 of Spending for Tue, Dec 1")).toBeTruthy();
    // Putting 40 back would leave 40 dollars, which the entry never was; and 15 dollars are not the 15 yuan logged.
    expect(undoOf("Changed Spending from CN¥40.00 to CN¥35.00")).toBeNull();
    expect(undoOf("Logged CN¥15.00 of Spending for Tue, Dec 1")).toBeNull();
  });

  it("offers no Undo while the entry cannot be read", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entriesFail = true;
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    await waitFor(() => expect(server.requests).toContain(ENTRIES_OF_THE_DAY));
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("does not offer Undo from what an earlier visit read, before the entry is read again", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    fireEvent.click(within(conversations()).getByRole("link", { name: /Groceries/ }));
    expect(await screen.findByText("Groceries please")).toBeTruthy();

    // Deleted meanwhile on its metric's page; the answer that says so takes its time.
    server.kept = [];
    let answer = () => {};
    server.readGate = new Promise<void>((resolve) => (answer = resolve));
    fireEvent.click(within(conversations()).getByRole("link", { name: /Plan the week/ }));
    expect(await screen.findByText("Logged 7.5 h of Sleep for Tue, Dec 1")).toBeTruthy();
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    act(() => answer());
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("says so when Undo fails, and takes its words back while it is tried again", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    const undo = await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    const status = statusOf("Logged 7.5 h of Sleep for Tue, Dec 1");

    server.refuseEntry = 500;
    fireEvent.click(undo);
    await waitFor(() => expect(status.textContent).toBe("That could not be undone. Try again."));
    expect(status.className).toContain("text-down");
    expect(server.kept).toHaveLength(1);

    let letThrough = () => {};
    server.entryGate = new Promise<void>((resolve) => (letThrough = resolve));
    const again = await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    await waitFor(() => expect((again as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(again);
    // Emptied as the new try starts, so that the same words said again would be heard again.
    await waitFor(() => expect(status.textContent).toBe(""));
    expect((again as HTMLButtonElement).disabled).toBe(true);
    act(() => letThrough());
    await waitFor(() => expect(status.textContent).toBe("Undone: the entry is deleted."));
    expect(status.className).not.toContain("text-down");
    expect(server.kept).toEqual([]);
  });

  it("leaves the keyboard where the person took it while Undo was on its way", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    const undo = await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    const status = statusOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    await waitFor(() => expect((box() as HTMLTextAreaElement).disabled).toBe(false));

    let letThrough = () => {};
    server.entryGate = new Promise<void>((resolve) => (letThrough = resolve));
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(true));
    // They go back to writing before the server has answered.
    box().focus();
    act(() => letThrough());
    await waitFor(() => expect(status.textContent).toBe("Undone: the entry is deleted."));
    expect(document.activeElement).toBe(box());
  });

  it("says that an entry is gone already, when it was deleted elsewhere since the line was drawn", async () => {
    const server = new FakeServer();
    server.kept = [entryOf()];
    server.entries["c-recent"] = [{ kind: "action", ...LOGGED }];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    const undo = await findUndoOf("Logged 7.5 h of Sleep for Tue, Dec 1");
    server.kept = [];
    fireEvent.click(undo);
    await waitFor(() => expect(statusOf("Logged 7.5 h of Sleep for Tue, Dec 1").textContent).toBe("This entry is gone already."));
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("says a metric added and numbers read, which have nothing to undo", async () => {
    const server = new FakeServer();
    server.entries["c-recent"] = [
      { kind: "user", text: "Track my water, and how was my week?" },
      { kind: "action", action: "metric_added", metricId: "k-water00001", metricName: "Water", metricKind: "own", unit: "glasses" },
      { kind: "action", action: "numbers_read", metrics: [SLEEP, { metricId: "k-steps00001", metricName: null, metricKind: "steps" }], from: "2026-11-23", to: "2026-11-29", by: "day" },
    ];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    expect(await screen.findByText("Added the metric Water")).toBeTruthy();
    expect(screen.getByText("Read Sleep and Steps, Nov 23 to 29")).toBeTruthy();
    expect(cardOf("Added the metric Water").dataset.action).toBe("metric_added");
    expect(cardOf("Read Sleep and Steps, Nov 23 to 29").dataset.action).toBe("numbers_read");
    await settle();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    expect(within(cardOf("Added the metric Water")).queryByRole("status")).toBeNull();
    expect(server.requests.some((request) => request.includes("/entries"))).toBe(false);
  });

  it("says them in Chinese, in the person's own units, and undoes in Chinese", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    server.jin = true;
    const weight = { metricId: "k-weight0001", metricName: null, metricKind: "weight" } as const;
    server.kept = [entryOf({ id: "e-0000000009", metricId: weight.metricId, value: 70.2 })];
    server.entries["c-recent"] = [
      { kind: "action", action: "number_logged", ...weight, unit: null, currency: null, entryId: "e-0000000009", day: "2026-12-01", value: 70.2, at: AN_HOUR_AGO },
      { kind: "action", ...CHANGED, at: "2026-12-01T11:00:00.000Z" },
      { kind: "action", action: "numbers_read", metrics: [SLEEP, weight], from: "2026-11-23", to: "2026-11-29", by: "day" },
    ];
    start(server, `/chat?space=${PERSONAL}&chat=c-recent`);
    const line = await screen.findByText("已把 12月1日 周二 的体重记为 140.4 斤");
    expect(line.textContent).toBe("你的模型：已把 12月1日 周二 的体重记为 140.4 斤");
    expect(screen.getByText("已把睡眠从 7.5 小时改为 6.5 小时")).toBeTruthy();
    expect(screen.getByText("已读取睡眠和体重（11月23日至29日）")).toBeTruthy();
    const undo = await screen.findByRole("button", { name: named("撤销：已把 12月1日 周二 的体重记为 140.4 斤") });
    expect(undo.textContent).toBe("撤销");
    fireEvent.click(undo);
    expect(await screen.findByText("已撤销：这条记录已删除。")).toBeTruthy();
    expect(server.kept).toEqual([]);
  });
});
