/**
 * Home while it is a stub (docs/quantified.md, "What goes"): the date, the
 * chat, and a note where a space holds what a page to come brings back:
 * Money's data, to whoever is in a space that holds it, and GitHub
 * Trending's, to whoever's own space holds it. The whole web app is drawn
 * against a stand-in for the server that answers the session.
 */
import type { Held, Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

const MONEY_BACK = "Money comes back as Wealth. What it held is kept until then.";
const TRENDING_BACK = "GitHub Trending comes back as a page of its own, in your personal space. What it held there is kept until then.";

function sessionWith(held: { personal?: Held[]; family?: Held[] } = {}, user: Partial<Session["user"]> = {}): Session {
  const me: Session["user"] = {
    id: "u1",
    email: "sam@example.com",
    name: "Sam Example",
    locale: "en",
    theme: "light",
    timeZone: "UTC",
    units: "metric",
    jin: false,
    currency: null,
    ...user,
  };
  return {
    user: me,
    spaces: [
      {
        id: PERSONAL,
        kind: "personal",
        name: "",
        role: "owner",
        assistant: "none",
        members: [{ id: me.id, name: me.name, role: "owner" }],
        ...(held.personal ? { held: held.personal } : {}),
      },
      {
        id: FAMILY,
        kind: "group",
        name: "Family",
        role: "member",
        assistant: "none",
        members: [
          { id: "u2", name: "Lin Example", role: "owner" },
          { id: me.id, name: me.name, role: "member" },
        ],
        ...(held.family ? { held: held.family } : {}),
      },
    ],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "test",
  };
}

/** Answers the session; nothing else is asked of it. */
function start(session: Session) {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    requests.push(`${init.method ?? "GET"} ${String(input)}`);
    if (String(input) === "/api/session") return new Response(JSON.stringify(session), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ error: { code: "not_found", message: "No such route." } }), { status: 404 });
  });
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
  return requests;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the dashboard, a stub", () => {
  it("says the person's numbers will show here, and leads to the chat", async () => {
    const requests = start(sessionWith());
    expect(await screen.findByRole("heading", { level: 1, name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Nothing here yet" })).toBeTruthy();
    expect(screen.getByText("Your numbers will show here. Until then, you can talk with your model in the chat.")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Chat" }).some((link) => link.getAttribute("href") === "/chat")).toBe(true);
    // No app, and no way to add one.
    expect(screen.queryByRole("link", { name: /Apps/ })).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.queryByText(MONEY_BACK)).toBeNull();
    expect(screen.queryByText(TRENDING_BACK)).toBeNull();
    // The shell asked for nothing but the session.
    expect(requests).toEqual(["GET /api/session"]);
  });

  it("says Money comes back to whoever is in a space that holds it, a group's too", async () => {
    start(sessionWith({ family: ["money"] }));
    expect(await screen.findByText(MONEY_BACK)).toBeTruthy();
    expect(screen.queryByText(TRENDING_BACK)).toBeNull();
  });

  it("says GitHub Trending comes back to whoever's own space holds it, and says each note once", async () => {
    start(sessionWith({ personal: ["money", "trending"], family: ["money"] }));
    expect(await screen.findByText(TRENDING_BACK)).toBeTruthy();
    expect(screen.getAllByText(MONEY_BACK)).toHaveLength(1);
  });

  it("never says GitHub Trending comes back for a group's, which does not", async () => {
    start(sessionWith({ family: ["trending"] }));
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing here yet" })).toBeTruthy();
    expect(screen.queryByText(TRENDING_BACK)).toBeNull();
  });

  it("speaks the reader's language", async () => {
    start(sessionWith({ personal: ["trending"], family: ["money"] }, { locale: "zh" }));
    expect(await screen.findByRole("heading", { level: 2, name: "这里还没有内容" })).toBeTruthy();
    expect(screen.getByText("“记账”将以“财富”的形式回来。在那之前，它的数据都保留着。")).toBeTruthy();
    expect(screen.getByText("GitHub 热门会以单独页面的形式回到你的个人空间。在那之前，它在那里的数据都保留着。")).toBeTruthy();
  });
});
