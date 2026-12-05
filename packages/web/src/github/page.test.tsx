/**
 * GitHub Trending's page (`/github`, docs/quantified.md, "GitHub Trending,
 * as Hearth's own"): turned on from what it says it is, the lists by range
 * and language, Hide and "Hid owner/name. Undo" in its place, "Hidden (n)"
 * with Show again, the banner when the last run failed, Refresh now and
 * its refusal within 10 minutes, the person's own range, the languages
 * followed, Hide descriptions, and Turn off, in both languages. The whole
 * web app is drawn against a stand-in for the server that keeps Sam's own
 * GitHub Trending as the server would, and runs a search at once.
 */
import type { Github, GithubLanguage, GithubRange, GithubRepo, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const NOW = "2026-12-02T12:00:00.000Z";

const repo = (id: number, name: string, extra: Partial<GithubRepo> = {}): GithubRepo => ({
  githubId: id,
  fullName: `sample-org/${name}`,
  description: `About ${name}`,
  language: "Rust",
  stars: 2000 - id,
  forks: 30,
  createdAt: "2026-12-01T06:00:00.000Z",
  ...extra,
});

/** What a run finds: three a list, the first of each range everywhere. */
function listsFor(languages: readonly GithubLanguage[]): Github["lists"] {
  return (["day", "week", "month"] as const).flatMap((range) =>
    (["", ...languages] as const).map((language) => ({
      range,
      language,
      repos: [repo(1, "quill"), repo(10 + range.length, `${range}-${language || "all"}`), repo(20 + range.length + language.length, `${range}-${language || "all"}-more`)],
    })),
  );
}

/** Stands in for the server: Sam's own GitHub Trending, every change recorded as "METHOD path body". */
class FakeServer {
  locale: "en" | "zh" = "en";
  github: Github = {
    on: false,
    off: false,
    languages: [],
    range: "week",
    hideDescriptions: false,
    lists: [],
    hidden: [],
    run: { running: false, done: 0, total: 0, startedAt: null, updatedAt: null, failedAt: null, due: false },
  };
  /** Everything a run would find, by repository, the Hide list left out when answered. */
  found: Github["lists"] = [];
  /** How a run asked for answers: at once, or 409 as within 10 minutes. */
  refuseNow = false;
  fullHideList = false;
  readonly changes: string[] = [];

  session(): Session {
    return {
      user: { id: "u1", email: "sam@example.com", name: "Sam Example", locale: this.locale, theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
      spaces: [{ id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: "u1", name: "Sam Example", role: "owner" }] }],
      canCreateGroups: true,
      canInvitePeople: true,
      version: "test",
    };
  }

  /** As GET answers it: the lists without the Hide list, of every language and those followed. */
  answer(): Github {
    const hidden = new Set(this.github.hidden.map((entry) => entry.githubId));
    const lists = this.found
      .filter((list) => list.language === "" || this.github.languages.includes(list.language))
      .map((list) => ({ ...list, repos: list.repos.filter((one) => !hidden.has(one.githubId)) }))
      .filter((list) => list.repos.length > 0);
    return { ...this.github, lists };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = String(input);
    const method = init.method ?? "GET";
    const body = (typeof init.body === "string" ? JSON.parse(init.body) : undefined) as Record<string, unknown> | undefined;
    if (method !== "GET") this.changes.push(`${method} ${path.replace(`/api/spaces/${PERSONAL}/`, "")} ${JSON.stringify(body ?? null)}`);
    const json = (status: number, value: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const refuse = (status: number, code: string) => json(status, { error: { code, message: "Sample failure" } });

    if (path === "/api/session") return json(200, this.session());
    if (path === `/api/spaces/${PERSONAL}/wealth?range=3m`) return refuse(404, "not_found");
    const rest = path.startsWith(`/api/spaces/${PERSONAL}/github`) ? path.slice(`/api/spaces/${PERSONAL}/github`.length) : null;
    if (rest === null) return refuse(404, "not_found");
    if (rest === "" && method === "GET") return json(200, this.answer());
    if (rest === "" && method === "PUT") {
      const languages = body?.["languages"] as GithubLanguage[];
      const on = body?.["on"] === true;
      this.github = { ...this.github, on, off: !on, languages, run: { ...this.github.run, due: on && this.github.run.startedAt === null } };
      return json(200, this.answer());
    }
    if (rest === "/run" && method === "POST") {
      if (body?.["now"] === true && this.refuseNow) return refuse(409, "conflict");
      // The run goes well at once.
      this.found = listsFor(this.github.languages);
      this.github = { ...this.github, run: { running: false, done: 3, total: 3, startedAt: NOW, updatedAt: NOW, failedAt: null, due: false } };
      return json(202, { started: true });
    }
    const hidden = /^\/hidden\/(\d+)$/.exec(rest);
    if (hidden && method === "PUT") {
      if (this.fullHideList) return refuse(409, "conflict");
      const githubId = Number(hidden[1]);
      this.github = { ...this.github, hidden: [{ githubId, fullName: String(body?.["fullName"]), hiddenAt: NOW }, ...this.github.hidden] };
      return json(204, null);
    }
    if (hidden && method === "DELETE") {
      this.github = { ...this.github, hidden: this.github.hidden.filter((entry) => entry.githubId !== Number(hidden[1])) };
      return json(204, null);
    }
    if (rest === "/me" && method === "PATCH") {
      this.github = {
        ...this.github,
        ...(body?.["range"] ? { range: body["range"] as GithubRange } : {}),
        ...(body?.["hideDescriptions"] !== undefined ? { hideDescriptions: body["hideDescriptions"] === true } : {}),
      };
      return json(204, null);
    }
    return refuse(404, "not_found");
  };
}

/** Sam's, turned on, following Rust, the lists fetched at 11:48. */
function turnedOn(server: FakeServer): FakeServer {
  server.github = {
    ...server.github,
    on: true,
    languages: ["rust"],
    run: { running: false, done: 6, total: 6, startedAt: "2026-12-02T11:47:00.000Z", updatedAt: "2026-12-02T11:48:00.000Z", failedAt: null, due: false },
  };
  server.found = listsFor(["rust"]);
  return server;
}

function start(server: FakeServer) {
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/github"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
}

/** The names in the list shown. */
const shown = async (name: string) => within(await screen.findByRole("list", { name })).getAllByRole("link").map((link) => link.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GitHub Trending's page", () => {
  it("says what it is until the person turns it on, then asks for its first run and shows the lists", async () => {
    const server = new FakeServer();
    start(server);
    expect(await screen.findByRole("heading", { level: 1, name: "GitHub Trending" })).toBeTruthy();
    expect(await screen.findByText("New repositories on GitHub with the most stars, by day, week and month.")).toBeTruthy();
    expect(server.changes).toEqual([]);
    // The languages to follow, chosen before its first run searches for them.
    fireEvent.click(screen.getByRole("checkbox", { name: "Rust" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "TypeScript" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    // A look at a GitHub Trending never run asks for a run.
    expect(await shown("Past week · All")).toEqual(["sample-org/quill", "sample-org/week-all", "sample-org/week-all-more"]);
    expect(server.changes).toEqual(['PUT github {"on":true,"languages":["typescript","rust"]}', "POST github/run {}"]);
    expect(within(screen.getByRole("group", { name: "Language" })).getAllByRole("button").map((chip) => chip.textContent)).toEqual(["All", "TypeScript", "Rust"]);
    expect(screen.getByText("Updated just now")).toBeTruthy();
    expect(screen.getByText("When you look, at most once an hour, this server searches api.github.com: three searches, and three more for each language followed.")).toBeTruthy();
  });

  it("shows each repository with its description, language, stars, forks and age, linked to GitHub in a new tab", async () => {
    start(turnedOn(new FakeServer()));
    const list = await screen.findByRole("list", { name: "Past week · All" });
    const first = within(list).getAllByRole("listitem")[0]!;
    expect(first.textContent).toBe("1sample-org/quillAbout quillRust1,999 stars30 forks30 h oldHide");
    const link = within(first).getByRole("link", { name: "sample-org/quill" });
    expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["https://github.com/sample-org/quill", "_blank", "noopener noreferrer"]);
    expect(document.getElementById(link.getAttribute("aria-describedby") ?? "")?.textContent).toBe("opens in a new tab");
    // Hide is described by the repository it hides.
    expect(within(first).getByRole("button", { name: "Hide" }).getAttribute("aria-describedby")).toBe(link.id);
  });

  it("picks the range as the person's own, and a language followed", async () => {
    const server = turnedOn(new FakeServer());
    start(server);
    await screen.findByRole("list", { name: "Past week · All" });
    fireEvent.click(screen.getByRole("button", { name: "Past month" }));
    expect(await shown("Past month · All")).toEqual(["sample-org/quill", "sample-org/month-all", "sample-org/month-all-more"]);
    expect(server.changes).toEqual(['PATCH github/me {"range":"month"}']);
    const chips = screen.getByRole("group", { name: "Language" });
    expect(within(chips).getAllByRole("button").map((chip) => [chip.textContent, chip.getAttribute("aria-pressed")])).toEqual([
      ["All", "true"],
      ["Rust", "false"],
    ]);
    fireEvent.click(within(chips).getByRole("button", { name: "Rust" }));
    expect(await shown("Past month · Rust")).toEqual(["sample-org/quill", "sample-org/month-rust", "sample-org/month-rust-more"]);
  });

  it("hides a repository from every list, says so in its place with Undo, and lists it under Hidden (n) to show again", async () => {
    const server = turnedOn(new FakeServer());
    start(server);
    const list = await screen.findByRole("list", { name: "Past week · All" });
    fireEvent.click(within(within(list).getAllByRole("listitem")[1]!).getByRole("button", { name: "Hide" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    // Where it stood, second, and the keyboard is on Undo.
    expect(within(screen.getByRole("list", { name: "Past week · All" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("sample-org/quill"),
      "Hid sample-org/week-all.Undo",
      expect.stringContaining("sample-org/week-all-more"),
    ]);
    await waitFor(() => expect(document.activeElement).toBe(undo));
    expect(server.changes).toEqual(['PUT github/hidden/14 {"fullName":"sample-org/week-all"}']);
    expect(screen.getByRole("button", { name: "Hidden (1)" }).getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(undo);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
    expect(await shown("Past week · All")).toEqual(["sample-org/quill", "sample-org/week-all", "sample-org/week-all-more"]);
    // The keyboard is on its Hide again.
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-describedby")).toBe(screen.getByRole("link", { name: "sample-org/week-all" }).id));

    // Hidden from another list: every list leaves it out, and Hidden (1) shows it again.
    fireEvent.click(within(within(screen.getByRole("list", { name: "Past week · All" })).getAllByRole("listitem")[0]!).getByRole("button", { name: "Hide" }));
    const toggle = await screen.findByRole("button", { name: "Hidden (1)" });
    fireEvent.click(screen.getByRole("button", { name: "Past day" }));
    expect(await shown("Past day · All")).toEqual(["sample-org/day-all", "sample-org/day-all-more"]);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Show again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Hidden/ })).toBeNull());
    expect(await shown("Past day · All")).toEqual(["sample-org/quill", "sample-org/day-all", "sample-org/day-all-more"]);
  });

  it("after Show again, puts the keyboard on Hidden (n) when the repository is not on the list shown, and never takes it there later", async () => {
    const server = turnedOn(new FakeServer());
    start(server);
    await screen.findByRole("list", { name: "Past week · All" });
    // The week's own two, on no other list: week-all (14) and week-all-more (24).
    for (const name of ["sample-org/week-all", "sample-org/week-all-more"]) {
      const row = screen.getAllByRole("listitem").find((item) => within(item).queryByRole("link", { name }) !== null);
      fireEvent.click(within(row ?? document.body).getByRole("button", { name: "Hide" }));
      await waitFor(() => expect(screen.queryByRole("link", { name })).toBeNull());
    }
    fireEvent.click(screen.getByRole("button", { name: "Past day" }));
    expect(await shown("Past day · All")).toEqual(["sample-org/quill", "sample-org/day-all", "sample-org/day-all-more"]);
    fireEvent.click(screen.getByRole("button", { name: "Hidden (2)" }));
    const again = (name: string) => within(screen.getByRole("link", { name }).closest("li") ?? document.body).getByRole("button", { name: "Show again" });

    // Not on the day's list: the keyboard goes to what is left of the Hide list.
    fireEvent.click(again("sample-org/week-all"));
    const toggle = await screen.findByRole("button", { name: "Hidden (1)" });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
    // The last: nothing of it is left on the page, and the keyboard stays where the person puts it.
    fireEvent.click(again("sample-org/week-all-more"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Hidden/ })).toBeNull());
    const week = screen.getByRole("button", { name: "Past week" });
    week.focus();
    fireEvent.click(week);
    expect(await shown("Past week · All")).toEqual(["sample-org/quill", "sample-org/week-all", "sample-org/week-all-more"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Past week" }));
  });

  it("says when the Hide list is full", async () => {
    const server = turnedOn(new FakeServer());
    server.fullHideList = true;
    start(server);
    const list = await screen.findByRole("list", { name: "Past week · All" });
    fireEvent.click(within(within(list).getAllByRole("listitem")[0]!).getByRole("button", { name: "Hide" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The Hide list holds 1000 repositories, as many as it can. Show some of them again first.");
  });

  it("shows the banner when the last run failed, Try again, and the refusal within 10 minutes", async () => {
    const server = turnedOn(new FakeServer());
    server.github = { ...server.github, run: { ...server.github.run, startedAt: "2026-12-02T11:55:00.000Z", failedAt: "2026-12-02T11:56:00.000Z" } };
    server.refuseNow = true;
    start(server);
    expect(await screen.findByText("Couldn't reach GitHub at 11:56. Showing results from 11:48.")).toBeTruthy();
    // The lists of the last good run stay.
    expect(await shown("Past week · All")).toEqual(["sample-org/quill", "sample-org/week-all", "sample-org/week-all-more"]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Refreshed less than 10 minutes ago. Try again later.");
    expect(server.changes).toEqual(['POST github/run {"now":true}']);

    server.refuseNow = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Updated just now")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh now" })).toBeTruthy();
  });

  it("shows a run going on, with its searches done", async () => {
    const server = turnedOn(new FakeServer());
    server.github = { ...server.github, run: { ...server.github.run, running: true, done: 2, total: 6 } };
    start(server);
    const button = await screen.findByRole("button", { name: "Refreshing… 2/6" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(server.changes).toEqual([]);
  });

  it("follows a language, hides descriptions, and turns off, keeping the Hide list and languages", async () => {
    const server = turnedOn(new FakeServer());
    start(server);
    await screen.findByRole("list", { name: "Past week · All" });
    const settings = screen.getByTestId("github-settings");
    expect(within(settings).getByText("Each language adds three searches to every refresh.")).toBeTruthy();
    fireEvent.click(within(settings).getByRole("checkbox", { name: "Go" }));
    await waitFor(() => expect(within(screen.getByRole("group", { name: "Language" })).getAllByRole("button").map((chip) => chip.textContent)).toEqual(["All", "Go", "Rust"]));
    expect(screen.getByText("About quill")).toBeTruthy();
    fireEvent.click(within(settings).getByRole("switch", { name: "Hide descriptions" }));
    await waitFor(() => expect(screen.queryByText("About quill")).toBeNull());
    fireEvent.click(within(settings).getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Turned off. Its Hide list and languages are kept.")).toBeTruthy();
    expect(server.changes).toEqual([
      'PUT github {"on":true,"languages":["go","rust"]}',
      'PATCH github/me {"hideDescriptions":true}',
      'PUT github {"on":false,"languages":["go","rust"]}',
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await shown("Past week · All")).toEqual(["sample-org/quill", "sample-org/week-all", "sample-org/week-all-more"]);
    expect(server.changes.at(-1)).toBe('PUT github {"on":true,"languages":["go","rust"]}');
  });

  it("speaks the reader's language", async () => {
    const server = turnedOn(new FakeServer());
    server.locale = "zh";
    server.github = { ...server.github, run: { ...server.github.run, startedAt: "2026-12-02T11:55:00.000Z", failedAt: "2026-12-02T11:56:00.000Z" } };
    start(server);
    expect(await screen.findByRole("heading", { level: 1, name: "GitHub 热门" })).toBeTruthy();
    expect(await screen.findByText("11:56 时无法连接 GitHub。现在显示的是 11:48 的结果。")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "时间范围" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["近 1 天", "近 7 天", "近 30 天"]);
    const list = await screen.findByRole("list", { name: "近 7 天 · 全部" });
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toBe("1sample-org/quillAbout quillRust1,999 星30 个分叉30 小时前创建隐藏");
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.getByText("你查看时，这台服务器最多每小时搜索一次 api.github.com：三次搜索，每关注一种语言再加三次。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });
});
