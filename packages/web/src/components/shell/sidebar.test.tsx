/**
 * The desktop sidebar and the phone's tab bar: the pages they lead to, and
 * which of them is marked as the one open. Hearth has no apps to list
 * since December 2026 (docs/quantified.md).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import type { Session } from "@hearth/shared";
import { Device, DeviceContext } from "../../session/device";
import { memoryStore } from "../../session/device-store";
import { PreferencesProvider } from "../../session/preferences";
import { SessionContext } from "../../session/session";
import { Shell } from "./shell";
import { ROUTER_OPTIONS } from "../../lib/router";

const me = { id: "u1", name: "Sam Example", role: "owner" as const };
const session: Session = {
  user: { id: "u1", email: "sam@example.com", name: "Sam Example", locale: "en", theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
  spaces: [
    { id: "p", kind: "personal", name: "", role: "owner", assistant: "none", members: [me] },
    { id: "f", kind: "group", name: "Family", role: "owner", assistant: "none", members: [me] },
  ],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "dev",
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderShell(value: Session = session) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      {/* The shell's banner says what waits on the device. */}
      <DeviceContext value={new Device(memoryStore())}>
        <PreferencesProvider>
          <SessionContext value={value}>
            <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/"]}>
              <Routes>
                <Route element={<Shell />}>
                  <Route path="*" element={<Where />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </SessionContext>
        </PreferencesProvider>
      </DeviceContext>
    </QueryClientProvider>,
  );
}

const sidebar = () => screen.getByRole("navigation", { name: "Main" });
const tabs = () => screen.getByRole("navigation", { name: "Tabs" });
const current = (link: HTMLElement) => link.getAttribute("aria-current") === "page";

describe("the sidebar", () => {
  it("leads to the dashboard, the chat and Settings, and marks the one open", () => {
    renderShell();
    expect(within(sidebar()).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Dashboard", "/"],
      ["Chat", "/chat"],
      ["Settings", "/settings"],
    ]);
    expect(current(within(sidebar()).getByRole("link", { name: "Dashboard" }))).toBe(true);

    fireEvent.click(within(sidebar()).getByRole("link", { name: "Chat" }));
    expect(screen.getByTestId("where").textContent).toBe("/chat");
    expect(current(within(sidebar()).getByRole("link", { name: "Chat" }))).toBe(true);
    expect(current(within(sidebar()).getByRole("link", { name: "Dashboard" }))).toBe(false);
  });

  it("lists no apps, and leads to no Apps page", () => {
    renderShell();
    expect(within(sidebar()).queryByRole("link", { name: "Apps" })).toBeNull();
    expect(within(sidebar()).queryByRole("region")).toBeNull();
    expect(within(sidebar()).queryByText("No apps yet")).toBeNull();
  });

  it("speaks Chinese", () => {
    window.localStorage.setItem("hearth.locale", "zh");
    renderShell({ ...session, user: { ...session.user, locale: "zh" } });
    const nav = screen.getByRole("navigation", { name: "主导航" });
    expect(within(nav).getByRole("link", { name: "对话" }).getAttribute("href")).toBe("/chat");
    expect(within(nav).queryByRole("link", { name: "应用" })).toBeNull();
    window.localStorage.removeItem("hearth.locale");
  });
});

describe("the phone's tab bar", () => {
  it("is Home, Search and Me, Home lit on the dashboard alone", () => {
    renderShell();
    expect(within(tabs()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Home", "Me"]);
    expect(within(tabs()).getByRole("button", { name: "Search" })).toBeTruthy();
    expect([...tabs().children].map((tab) => tab.textContent)).toEqual(["Home", "Search", "Me"]);
    expect(current(within(tabs()).getByRole("link", { name: "Home" }))).toBe(true);

    fireEvent.click(within(tabs()).getByRole("link", { name: "Me" }));
    expect(screen.getByTestId("where").textContent).toBe("/settings");
    expect(current(within(tabs()).getByRole("link", { name: "Home" }))).toBe(false);
    expect(current(within(tabs()).getByRole("link", { name: "Me" }))).toBe(true);
  });
});
