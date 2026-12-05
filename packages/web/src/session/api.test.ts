import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@hearth/shared";
import { ApiRequestError, failureCode, fetchSession, onAnswer, patchPreferences } from "./api";

/** Sam's own space and Family. */
const session: Session = {
  user: { id: "u1", email: "sam@example.com", name: "Sam Example", locale: "en", theme: "system", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
  spaces: [
    {
      id: "s1",
      kind: "personal",
      name: "",
      role: "owner",
      assistant: "none",
      members: [{ id: "u1", name: "Sam Example", role: "owner" }],
    },
    {
      id: "s2",
      kind: "group",
      name: "Family",
      role: "member",
      assistant: "view",
      members: [
        { id: "u2", name: "Lin Example", role: "owner" },
        { id: "u1", name: "Sam Example", role: "member" },
      ],
    },
  ],
  canCreateGroups: false,
  canInvitePeople: false,
  version: "dev",
};

function respondWith(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchSession", () => {
  it("returns a session that matches the contract", async () => {
    const fetchMock = respondWith(200, session);
    await expect(fetchSession()).resolves.toEqual(session);
    expect(fetchMock).toHaveBeenCalledWith("/api/session", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("reports the server's error code, such as not_a_member", async () => {
    respondWith(403, { error: { code: "not_a_member", message: "Ask the owner for an invitation." } });
    const error = await fetchSession().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(failureCode(error)).toBe("not_a_member");
    expect((error as ApiRequestError).status).toBe(403);
  });

  it("copes with an error that is not in the contract's shape", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
    expect(failureCode(await fetchSession().catch((caught: unknown) => caught))).toBe("internal");
    respondWith(401, { nope: true });
    expect(failureCode(await fetchSession().catch((caught: unknown) => caught))).toBe("unauthenticated");
  });

  it("rejects a 200 whose body is not a session", async () => {
    respondWith(200, { user: { id: "u1" } });
    expect(failureCode(await fetchSession().catch((caught: unknown) => caught))).toBe("invalid_response");
  });

  it("reads past what an older server said was held of the deleted apps' data, and rejects a session that lacks the person's zone or units", async () => {
    respondWith(200, { ...session, spaces: [{ ...session.spaces[0], held: ["trending"] }, session.spaces[1]] });
    expect(await fetchSession()).toEqual(session);
    const older: Record<string, unknown> = { ...session.user };
    delete older.timeZone;
    delete older.units;
    respondWith(200, { ...session, user: older });
    expect(failureCode(await fetchSession().catch((caught: unknown) => caught))).toBe("invalid_response");
  });

  it("leaves out the apps an older server still named: Hearth has none", async () => {
    respondWith(200, { ...session, apps: [], spaces: session.spaces.map((space) => ({ ...space, canAddApps: false })) });
    await expect(fetchSession()).resolves.toEqual(session);
  });

  it("reports an unreachable server as a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const error = await fetchSession().catch((caught: unknown) => caught);
    expect(failureCode(error)).toBe("network");
    expect((error as ApiRequestError).status).toBe(0);
  });
});

describe("patchPreferences", () => {
  it("sends the change as JSON with PATCH", async () => {
    const fetchMock = respondWith(200, {});
    await patchPreferences({ theme: "dark" });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/me",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ theme: "dark" }) }),
    );
  });

  it("rejects when the server refuses", async () => {
    respondWith(400, { error: { code: "invalid_request", message: "Sample failure" } });
    await expect(patchPreferences({ name: "x" })).rejects.toMatchObject({ code: "invalid_request" });
  });
});

describe("every request", () => {
  /** The headers the last request was sent with. */
  const sentHeaders = (fetchMock: ReturnType<typeof respondWith>) => new Headers((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].headers);

  it("says it is the page's own, so that Cloudflare Access answers a sign-in that has ended with 401, and keeps the headers it was given", async () => {
    const fetchMock = respondWith(200, session);
    await fetchSession();
    expect(sentHeaders(fetchMock).get("X-Requested-With")).toBe("XMLHttpRequest");
    expect(sentHeaders(fetchMock).get("Accept")).toBe("application/json");
    await patchPreferences({ theme: "dark" });
    expect(sentHeaders(fetchMock).get("X-Requested-With")).toBe("XMLHttpRequest");
    expect(sentHeaders(fetchMock).get("Content-Type")).toBe("application/json");
  });

  it("tells Hearth's own refusals from an answer of something in front of it, or none", async () => {
    respondWith(403, { error: { code: "forbidden", message: "Sample failure" } });
    expect(await patchPreferences({ theme: "dark" }).catch((caught: unknown) => caught)).toMatchObject({ code: "forbidden", status: 403, fromHearth: true });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
    expect(await patchPreferences({ theme: "dark" }).catch((caught: unknown) => caught)).toMatchObject({ code: "internal", status: 502, fromHearth: false });
    // Access's answer to a sign-in that has ended, in no shape of Hearth's.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unauthorized", { status: 401 })));
    expect(await patchPreferences({ theme: "dark" }).catch((caught: unknown) => caught)).toMatchObject({ code: "unauthenticated", status: 401, fromHearth: false });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await patchPreferences({ theme: "dark" }).catch((caught: unknown) => caught)).toMatchObject({ code: "network", status: 0, fromHearth: false });
  });

  it("lets the shell hear the status of every answer, and nothing when none came", async () => {
    const heard: number[] = [];
    const stop = onAnswer((status) => heard.push(status));
    respondWith(200, session);
    await fetchSession();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unauthorized", { status: 401 })));
    await fetchSession().catch(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await fetchSession().catch(() => undefined);
    expect(heard).toEqual([200, 401]);
    stop();
    respondWith(200, session);
    await fetchSession();
    expect(heard).toEqual([200, 401]);
  });
});

describe("failureCode", () => {
  it("treats anything unexpected as an internal failure", () => {
    expect(failureCode(new Error("boom"))).toBe("internal");
  });
});
