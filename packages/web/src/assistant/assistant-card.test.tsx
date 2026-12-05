/**
 * The Assistant card in Settings: what the assistant, each person's own
 * model in the chat (docs/chat.md, "The chat"), may do in each space: a
 * level per space, under it each of the space's metrics by its own level
 * (docs/quantified.md, "Chat tools"), and nothing per app, since Hearth
 * has none (December 2026). The whole web app is drawn against a stand-in
 * for the server with one person, their own space and a family.
 */
import type { MemberAccess, Metric, Session, Space, SpaceRole } from "@hearth/shared";
import { focusManager, QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { SESSION_QUERY_KEY } from "../session/session";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

function metricOf(id: string, kind: Metric["kind"], model: Metric["model"], rest: Partial<Metric> = {}): Metric {
  return {
    id,
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: "higher",
    target: null,
    targetPer: "day",
    color: "blue",
    model,
    position: 0,
    archivedAt: null,
    createdAt: "2026-11-01T08:00:00.000Z",
    updatedAt: "2026-11-01T08:00:00.000Z",
    currency: null,
    account: null,
    seenBy: "members",
    loggers: "members",
    people: [],
    ...rest,
  };
}

class FakeServer {
  locale: "en" | "zh" = "en";
  familyRole: SpaceRole = "owner";
  levels: Record<string, MemberAccess> = { [PERSONAL]: "none", [FAMILY]: "none" };
  /** The metrics of each space that the person sees; none at first. */
  metrics: Record<string, Metric[]> = {};
  /** The spaces whose metrics cannot be read. */
  metricsFail = new Set<string>();
  /** Every request, as `METHOD path`. */
  requests: string[] = [];
  changes: string[] = [];
  /** The ending of a request to turn down, with 409. */
  refuse: string | null = null;
  /** How many times the session was read. */
  sessionReads = 0;
  /** Groups besides the family, which the person owns. */
  moreGroups: { id: string; name: string }[] = [];
  /** Set to hold a save of the person's own preferences until it is called. */
  releaseSave: (() => void) | null = null;
  holdSaves = false;

  session(): Session {
    const me = { id: "u1", name: "Sam Example", role: "owner" as const };
    return {
      user: { id: "u1", email: "sam@example.com", name: "Sam Example", locale: this.locale, theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
      spaces: [
        { id: PERSONAL, kind: "personal", name: "", role: "owner", members: [me], assistant: this.levels[PERSONAL]! },
        {
          id: FAMILY,
          kind: "group",
          name: "Family",
          role: this.familyRole,
          members: [{ ...me, role: this.familyRole }, { id: "u2", name: "Lin Example", role: this.familyRole === "owner" ? "member" : "owner" }],
          assistant: this.levels[FAMILY]!,
        },
        ...this.moreGroups.map(
          (group): Space => ({
            ...group,
            kind: "group",
            role: "owner",
            members: [me],
            assistant: this.levels[group.id] ?? "none",
          }),
        ),
      ],
      canCreateGroups: true,
      canInvitePeople: true,
      version: "test",
    };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = String(input);
    const method = init.method ?? "GET";
    const body = (typeof init.body === "string" ? JSON.parse(init.body) : undefined) as Record<string, unknown> | undefined;
    this.requests.push(`${method} ${path}`);
    if (method !== "GET") this.changes.push(`${method} ${path} ${JSON.stringify(body ?? null)}`);
    const json = (status: number, value: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const refuse = (status: number, code: string) => json(status, { error: { code, message: "Sample failure" } });
    if (this.refuse && path.endsWith(this.refuse) && method !== "GET") return refuse(409, "conflict");

    if (path === "/api/session") {
      this.sessionReads += 1;
      return json(200, this.session());
    }
    if (path === "/api/me" && method === "PATCH") {
      if (this.holdSaves) await new Promise<void>((resolve) => (this.releaseSave = resolve));
      if (body?.locale === "en" || body?.locale === "zh") this.locale = body.locale;
      return json(204, null);
    }
    const match = /^\/api\/spaces\/([^/]+)\/(.+)$/.exec(path);
    const spaceId = match?.[1] ?? "";
    const rest = match?.[2] ?? "";
    const owner = spaceId === PERSONAL || this.familyRole === "owner";
    if (!(spaceId in this.levels)) return refuse(404, "not_found");
    if (rest === "assistant" && method === "PUT") {
      if (!owner) return refuse(403, "forbidden");
      this.levels[spaceId] = body?.level as MemberAccess;
      return json(204, null);
    }
    if (rest === "metrics" && method === "GET") {
      return this.metricsFail.has(spaceId) ? refuse(500, "internal") : json(200, { metrics: this.metrics[spaceId] ?? [] });
    }
    return refuse(404, "not_found");
  };
}

function start(server: FakeServer): QueryClient {
  vi.stubGlobal("fetch", server.fetch);
  const client = new QueryClient();
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/settings"]}>
      <App queryClient={client} />
    </MemoryRouter>,
  );
  return client;
}

/** Lets the session the page holds count as read a minute ago, as on a page that has been open for a while. */
function ageSession(client: QueryClient): void {
  client.setQueryData(SESSION_QUERY_KEY, client.getQueryData(SESSION_QUERY_KEY), { updatedAt: Date.now() - 60_000 });
}

/** The window is looked away from and at again. */
function lookAgain(): void {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
}

const pressed = (row: HTMLElement) =>
  within(row)
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent);

async function assistantCard(name = "Assistant"): Promise<HTMLElement> {
  await screen.findByRole("heading", { level: 1, name: /^(Settings|设置)$/ });
  return screen.getByRole("region", { name });
}

const spaceRow = (card: HTMLElement, spaceId: string) => within(card).getByTestId(`assistant-space-${spaceId}`);

/** A space's metrics as its list says them: each level it has, with the names at it, in the order drawn. */
const levelsOf = (list: HTMLElement): [string, string[]][] =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => [item.querySelector("span")?.textContent ?? "", within(item).getAllByRole("link").map((link) => link.textContent ?? "")]);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  focusManager.setFocused(undefined);
});

describe("the Assistant card", () => {
  it("says what the assistant is, and links to the chat, with nothing else to follow or copy", async () => {
    start(new FakeServer());
    const card = await assistantCard();
    const chat = within(card).getByRole("link", { name: "the chat" });
    expect(chat.getAttribute("href")).toBe("/chat");
    expect(chat.closest("p")!.textContent).toBe(
      "The assistant is your own model, which you save under “Your model” and talk to in the chat. It acts as you, with your access, and only in the spaces below that allow it.",
    );
    // The assistant lives in Hearth: there is no address to copy, and no link out of it.
    expect(within(card).getAllByRole("link")).toEqual([chat]);
    expect(within(card).queryByRole("textbox")).toBeNull();
    fireEvent.click(chat);
    await screen.findByRole("heading", { level: 1, name: "Chat" });
  });

  it("lets an owner switch a space on, with no apps to choose from", async () => {
    const server = new FakeServer();
    start(server);
    const card = await assistantCard();
    const personal = spaceRow(card, PERSONAL);
    const levels = within(personal).getByRole("group", { name: "What the assistant may do in your personal space" });
    expect(within(levels).getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(levels).getByRole("button", { name: "Read and change" }));
    await waitFor(() => expect(server.levels[PERSONAL]).toBe("edit"));
    await waitFor(() => expect(within(levels).getByRole("button", { name: "Read and change" }).getAttribute("aria-pressed")).toBe("true"));
    // On, and still nothing per app: Hearth has none.
    expect(within(card).queryByRole("checkbox")).toBeNull();
    expect(within(personal).queryByRole("group", { name: /Apps the assistant may use/ })).toBeNull();
    expect(server.changes).toEqual([`PUT /api/spaces/${PERSONAL}/assistant {"level":"edit"}`]);
    // Nothing on the page asks for a space's apps.
    expect(server.requests.filter((request) => /\/apps(\/|$)/.test(request))).toEqual([]);
  });

  it("shows a member what the group's owners chose, with nothing to change", async () => {
    const server = new FakeServer();
    server.familyRole = "member";
    server.levels[FAMILY] = "view";
    const client = start(server);
    const family = spaceRow(await assistantCard(), FAMILY);
    expect(within(family).getByText("Read only")).toBeTruthy();
    expect(within(family).getByText("Set by the group's owners.")).toBeTruthy();
    expect(within(family).queryByRole("button")).toBeNull();
    expect(within(family).queryByRole("checkbox")).toBeNull();
    // An owner switches the group off: the member's page says so the next time it is looked at.
    server.levels[FAMILY] = "none";
    ageSession(client);
    lookAgain();
    await within(family).findByText("Off");
    expect(within(family).queryByText("Read only")).toBeNull();
    // The member's own space is still theirs to switch.
    expect(
      within(spaceRow(await assistantCard(), PERSONAL)).getByRole("group", { name: "What the assistant may do in your personal space" }),
    ).toBeTruthy();
  });

  it("says when a change was turned down, and shows what is saved", async () => {
    const server = new FakeServer();
    server.refuse = `/${FAMILY}/assistant`;
    start(server);
    const family = spaceRow(await assistantCard(), FAMILY);
    // Where the failure will be said is on the page first: a screen reader announces what comes into it.
    const said = within(family).getAllByRole("status");
    expect(said.map((region) => region.textContent)).toEqual([""]);
    fireEvent.click(within(family).getByRole("button", { name: "Read only" }));
    await within(family).findByText("That change could not be saved. Try again.");
    expect(said[0]!.textContent).toBe("That change could not be saved. Try again.");
    await waitFor(() => expect(within(family).getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true"));
    expect(server.levels[FAMILY]).toBe("none");
  });

  it("shows the level that is saved now, not the one the page loaded: another owner may have changed it since", async () => {
    const server = new FakeServer();
    const client = start(server);
    const family = spaceRow(await assistantCard(), FAMILY);
    expect(pressed(family)).toEqual(["Off"]);
    // Opened straight after loading, Settings reads the session once.
    expect(server.sessionReads).toBe(1);

    // Lin, who owns the family too, lets the assistant change things there. This page has been open for a while.
    server.levels[FAMILY] = "edit";
    ageSession(client);
    lookAgain();
    await waitFor(() => expect(pressed(family)).toEqual(["Read and change"]));

    // And coming back to Settings from another page reads it again too.
    server.levels[FAMILY] = "view";
    fireEvent.click(screen.getAllByRole("link", { name: "Dashboard" })[0]!);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    ageSession(client);
    fireEvent.click(screen.getAllByRole("link", { name: "Settings" })[0]!);
    const again = spaceRow(await assistantCard(), FAMILY);
    await waitFor(() => expect(pressed(again)).toEqual(["Read only"]));
    // Nothing was changed from here.
    expect(server.changes).toEqual([]);
  });

  it("does not put an old language back when the session is read again while a new one is being saved", async () => {
    const server = new FakeServer();
    server.holdSaves = true;
    const client = start(server);
    await assistantCard();
    // The person chooses Chinese; the save is on its way and the server still has English.
    fireEvent.click(screen.getAllByRole("button", { name: /Switch language/ })[0]!);
    await assistantCard("AI 助手");
    await waitFor(() => expect(server.releaseSave).not.toBeNull());
    // The window is looked at again meanwhile: the session comes back as the server still has it.
    const reads = server.sessionReads;
    ageSession(client);
    lookAgain();
    await waitFor(() => expect(server.sessionReads).toBe(reads + 1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("region", { name: "AI 助手" })).toBeTruthy();
    // Once it is saved, the session is read anew and says the same.
    server.releaseSave!();
    await waitFor(() => expect(server.sessionReads).toBe(reads + 2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("region", { name: "AI 助手" })).toBeTruthy();
    expect(server.locale).toBe("zh");
  });

  it("lists each metric's level under its space, what the model may read first, each a link to where it is changed", async () => {
    const server = new FakeServer();
    server.levels[PERSONAL] = "edit";
    server.metrics[PERSONAL] = [
      metricOf("k-sleep00001", "sleep", "read"),
      metricOf("k-weigh00001", "weight", "log", { daily: "last" }),
      metricOf("k-water00001", "own", "read", { name: "Water", unit: "glasses" }),
      metricOf("k-check00001", "balance", "hidden", { name: "Everyday checking", daily: "last", currency: "USD", account: "checking" }),
      metricOf("k-spend00001", "spending", "log", { better: "lower" }),
      // Archived: no one's model is told of it, whatever its level.
      metricOf("k-mood000001", "mood", "read", { daily: "mean", archivedAt: "2026-11-20T08:00:00.000Z" }),
    ];
    server.metrics[FAMILY] = [
      metricOf("k-groce00001", "spending", "log", { name: "Family groceries", better: "lower" }),
      metricOf("k-joint00001", "balance", "log", { name: "Joint savings", daily: "last", currency: "USD", account: "savings" }),
    ];
    start(server);
    const card = await assistantCard();
    expect(
      within(card).getByText(
        "It logs numbers only where a space is at “Read and change”, and reads only the metrics at “Log and read”. A metric's level is changed in its settings.",
      ),
    ).toBeTruthy();

    const mine = await within(spaceRow(card, PERSONAL)).findByRole("list", { name: "Each metric's level in your personal space" });
    expect(levelsOf(mine)).toEqual([
      ["Log and read:", ["Sleep", "Water"]],
      ["Log only:", ["Weight", "Spending"]],
      ["Hidden:", ["Everyday checking"]],
    ]);
    const link = (list: HTMLElement, name: string) => within(list).getByRole("link", { name }).getAttribute("href");
    expect(link(mine, "Sleep")).toBe(`/trends/${PERSONAL}/k-sleep00001`);
    expect(link(mine, "Spending")).toBe(`/trends/${PERSONAL}/k-spend00001`);
    // An account's level is in its dialog, on Wealth.
    expect(link(mine, "Everyday checking")).toBe("/wealth");

    // A group's are listed under the group, with no level that holds nothing.
    const theirs = await within(spaceRow(card, FAMILY)).findByRole("list", { name: "Each metric's level in Family" });
    expect(levelsOf(theirs)).toEqual([["Log only:", ["Family groceries", "Joint savings"]]]);
    expect(link(theirs, "Family groceries")).toBe(`/trends/${FAMILY}/k-groce00001`);
    expect(link(theirs, "Joint savings")).toBe(`/wealth/${FAMILY}`);
    expect(server.requests).toContain(`GET /api/spaces/${FAMILY}/metrics`);

    // A link leads to the metric's page, where its settings are.
    fireEvent.click(within(mine).getByRole("link", { name: "Water" }));
    await screen.findByRole("heading", { level: 1, name: "Water" });
  });

  it("shows a member the levels the group's owners chose, of the metrics that member sees", async () => {
    const server = new FakeServer();
    server.familyRole = "member";
    server.levels[FAMILY] = "view";
    server.metrics[FAMILY] = [metricOf("k-groce00001", "spending", "read", { name: "Family groceries", better: "lower" })];
    start(server);
    const family = spaceRow(await assistantCard(), FAMILY);
    const list = await within(family).findByRole("list", { name: "Each metric's level in Family" });
    expect(levelsOf(list)).toEqual([["Log and read:", ["Family groceries"]]]);
    expect(within(family).getByText("Set by the group's owners.")).toBeTruthy();
    expect(within(family).queryByRole("button")).toBeNull();
  });

  it("lists nothing under a space with no metrics, and says so when a space's metrics cannot be read", async () => {
    const server = new FakeServer();
    server.metrics[PERSONAL] = [metricOf("k-sleep00001", "sleep", "log")];
    server.metricsFail.add(FAMILY);
    server.moreGroups = [{ id: "space-flat", name: "Flat" }];
    server.levels["space-flat"] = "none";
    start(server);
    const card = await assistantCard();
    await within(spaceRow(card, PERSONAL)).findByRole("list", { name: "Each metric's level in your personal space" });
    expect(await within(spaceRow(card, FAMILY)).findByText("Its metrics could not be loaded.")).toBeTruthy();
    expect(within(spaceRow(card, FAMILY)).queryByRole("list")).toBeNull();
    await waitFor(() => expect(server.requests).toContain("GET /api/spaces/space-flat/metrics"));
    expect(within(spaceRow(card, "space-flat")).queryByRole("list")).toBeNull();
    expect(within(spaceRow(card, "space-flat")).queryByText("Its metrics could not be loaded.")).toBeNull();
  });

  it("lets a long name without a space break anywhere, so that it fits a phone", async () => {
    const server = new FakeServer();
    server.moreGroups = [{ id: "space-hikers", name: "TheExampleFamilyOfTheNorthernHillsAndValleysWhoWalkEveryWeekend" }];
    start(server);
    const hikers = spaceRow(await assistantCard(), "space-hikers");
    expect(within(hikers).getByText("TheExampleFamilyOfTheNorthernHillsAndValleysWhoWalkEveryWeekend").className).toContain("wrap-anywhere");
  });

  it("speaks Chinese to someone who reads it", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    server.levels[FAMILY] = "edit";
    server.levels[PERSONAL] = "view";
    start(server);
    const card = await assistantCard("AI 助手");
    const personal = spaceRow(card, PERSONAL);
    expect(within(personal).getByText("个人")).toBeTruthy();
    // The person's own space is spoken of as theirs, not put into the sentence as a name.
    expect(within(personal).getByRole("group", { name: "AI 助手在你的个人空间里可以做什么" })).toBeTruthy();
    const chat = within(card).getByRole("link", { name: "对话" });
    expect(chat.getAttribute("href")).toBe("/chat");
    expect(chat.closest("p")!.textContent).toBe(
      "AI 助手就是你自己的模型：你在“你的模型”里保存它，在对话里和它交谈。它以你的身份、按你的权限办事，而且只在下面允许它的空间里。",
    );
    const family = spaceRow(card, FAMILY);
    const levels = within(family).getByRole("group", { name: "AI 助手在Family里可以做什么" });
    expect(within(levels).getAllByRole("button").map((button) => button.textContent)).toEqual(["关闭", "只读", "读写"]);
    expect(within(levels).getByRole("button", { name: "读写" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("names the levels and the metrics in Chinese, and a metric of the person's own naming as they wrote it", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    server.metrics[PERSONAL] = [metricOf("k-sleep00001", "sleep", "read"), metricOf("k-water00001", "own", "hidden", { name: "Water", unit: "glasses" })];
    server.metrics[FAMILY] = [metricOf("k-groce00001", "spending", "log", { better: "lower" })];
    start(server);
    const card = await assistantCard("AI 助手");
    expect(within(card).getByText("只有空间设为“读写”时，它才能记录数据；它只能读取设为“记录和读取”的指标。指标的级别在它的设置中更改。")).toBeTruthy();
    const mine = await within(spaceRow(card, PERSONAL)).findByRole("list", { name: "你的个人空间里每个指标的级别" });
    expect(levelsOf(mine)).toEqual([
      ["记录和读取：", ["睡眠"]],
      ["隐藏：", ["Water"]],
    ]);
    const theirs = await within(spaceRow(card, FAMILY)).findByRole("list", { name: "Family里每个指标的级别" });
    expect(levelsOf(theirs)).toEqual([["仅记录：", ["支出"]]]);
  });
});
