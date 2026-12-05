/**
 * Groups in Settings: creating a group, its people, adding someone or
 * inviting them, changing a member's role, removing them, leaving, taking an
 * invitation back, renaming, leaving with or without what one logged in
 * the group's Wealth, and the only person's leaving, which deletes the
 * group with its metrics (docs/quantified.md, "Wealth"). The whole web app
 * is drawn against a stand-in for the server that keeps one small family.
 */
import type { Session, SpacePeople, SpaceRole } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { ROUTER_OPTIONS } from "../lib/router";

const PERSONAL = "space-personal";
const FAMILY = "space-family";

type Person = { id: string; email: string; name: string };
const SAM: Person = { id: "u1", email: "sam@example.com", name: "Sam Example" };
const LIN: Person = { id: "u2", email: "lin@example.com", name: "Lin Example" };
const KIM: Person = { id: "u3", email: "kim@example.com", name: "Kim Example" };
const NOA: Person = { id: "u4", email: "noa@example.com", name: "Noa Example" };
const PEOPLE = [SAM, LIN, KIM, NOA];

type Member = { id: string; role: SpaceRole };
/** `metrics`: how many metrics the group holds; `entries`: how many entries each person logged in its Wealth. */
type Group = {
  id: string;
  name: string;
  members: Member[];
  invitations: { email: string; role: SpaceRole }[];
  metrics: number;
  entries: Record<string, number>;
};
type Failure = { status: number; code: string };

/**
 * Stands in for the server. Sam is signed in; the family has Sam as its
 * owner, Lin and Kim as members, and accounts in its Wealth, where Lin
 * logged 12 balances. Noa uses the server and is in no group. It answers
 * the session, the routes for groups and members, the people route and how
 * many entries one logged, and records every change as "METHOD path body".
 */
class FakeServer {
  me: Person = SAM;
  locale: "en" | "zh" = "en";
  canCreateGroups = true;
  canInvitePeople = true;
  groups: Group[] = [
    {
      id: FAMILY,
      name: "Family",
      members: [
        { id: SAM.id, role: "owner" },
        { id: LIN.id, role: "member" },
        { id: KIM.id, role: "member" },
      ],
      invitations: [],
      metrics: 4,
      entries: { [LIN.id]: 12 },
    },
  ];
  /** Answer requests whose "METHOD path" ends like this with a failure, until cleared. */
  fail: { ending: string; with: Failure } | null = null;
  /** Answer requests whose "METHOD path" ends like this only after a while, as a slow network would. */
  slow: { ending: string; ms: number } | null = null;
  readonly changes: string[] = [];
  /** Every GET, as its path. */
  readonly reads: string[] = [];

  person(id: string): Person {
    const found = PEOPLE.find((person) => person.id === id);
    if (!found) throw new Error(`No sample person ${id}`);
    return found;
  }

  session(): Session {
    const me = this.me;
    const mine = this.groups.filter((group) => group.members.some((member) => member.id === me.id));
    return {
      user: { ...me, locale: this.locale, theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false },
      spaces: [
        { id: PERSONAL, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: me.id, name: me.name, role: "owner" }] },
        ...mine.map((group) => {
          const mine = group.members.find((member) => member.id === me.id)!;
          return {
            id: group.id,
            kind: "group" as const,
            name: group.name,
            role: mine.role,
            assistant: "none" as const,
            members: group.members.map((member) => ({ id: member.id, name: this.person(member.id).name, role: member.role })),
            ...(mine.role === "owner" ? { pendingInvitations: group.invitations.length } : {}),
          };
        }),
      ],
      canCreateGroups: this.canCreateGroups,
      canInvitePeople: this.canInvitePeople,
      version: "test",
    };
  }

  people(group: Group): SpacePeople {
    return {
      members: group.members.map((member) => ({ ...member, name: this.person(member.id).name, email: this.person(member.id).email })),
      invitations: group.invitations.map((invitation) => ({ ...invitation })),
      metrics: group.metrics,
    };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = String(input);
    const method = init.method ?? "GET";
    const body = (typeof init.body === "string" ? JSON.parse(init.body) : undefined) as Record<string, unknown> | undefined;
    if (method === "GET") this.reads.push(path);
    if (method !== "GET") this.changes.push(`${method} ${path} ${JSON.stringify(body ?? null)}`);
    const json = (status: number, value: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    const refuse = (status: number, code: string) => json(status, { error: { code, message: "Sample failure" } });
    if (this.fail && `${method} ${path}`.endsWith(this.fail.ending)) return refuse(this.fail.with.status, this.fail.with.code);
    const slow = this.slow;
    if (slow && `${method} ${path}`.endsWith(slow.ending)) await new Promise((resolve) => setTimeout(resolve, slow.ms));

    if (path === "/api/session") return json(200, this.session());
    if (path === "/api/spaces" && method === "POST") {
      if (!this.canCreateGroups) return refuse(403, "forbidden");
      const group: Group = { id: `space-${String(body?.name).toLowerCase().replace(/\W+/g, "-")}`, name: String(body?.name), members: [{ id: this.me.id, role: "owner" }], invitations: [], metrics: 0, entries: {} };
      this.groups.push(group);
      return json(201, this.session().spaces.find((space) => space.id === group.id));
    }

    const match = /^\/api\/spaces\/([^/]+)(?:\/(.+))?$/.exec(path);
    const group = this.groups.find((candidate) => candidate.id === match?.[1]);
    const rest = match?.[2] ?? "";
    const caller = group?.members.find((member) => member.id === this.me.id);
    if (!group || !caller) return refuse(404, "not_found");
    const owner = caller.role === "owner";
    const owners = () => group.members.filter((member) => member.role === "owner").length;

    if (rest === "" && method === "PATCH") {
      if (!owner) return refuse(403, "forbidden");
      group.name = String(body?.name);
      return json(204, null);
    }
    if (rest === "people" && method === "GET") return owner ? json(200, this.people(group)) : refuse(403, "forbidden");
    if (rest === "my-entries" && method === "GET") return json(200, { count: group.entries[this.me.id] ?? 0 });
    if (rest === "members" && method === "POST") {
      if (!owner) return refuse(403, "forbidden");
      const email = String(body?.email).trim().toLowerCase();
      if (!email.includes("@")) return refuse(400, "invalid_request");
      const known = PEOPLE.find((person) => person.email === email);
      const role = (body?.role as SpaceRole | undefined) ?? "member";
      if (known) {
        if (group.members.some((member) => member.id === known.id)) return refuse(409, "conflict");
        group.members.push({ id: known.id, role });
        return json(200, { outcome: "added" });
      }
      if (!this.canInvitePeople) return refuse(403, "forbidden");
      if (group.invitations.some((invitation) => invitation.email === email)) return refuse(409, "conflict");
      group.invitations.push({ email, role });
      return json(200, { outcome: "invited" });
    }
    if (rest === "invitations" && method === "DELETE") {
      if (!owner) return refuse(403, "forbidden");
      const before = group.invitations.length;
      group.invitations = group.invitations.filter((invitation) => invitation.email !== body?.email);
      return before === group.invitations.length ? refuse(404, "not_found") : json(204, null);
    }
    const memberMatch = /^members\/(.+)$/.exec(rest);
    const target = group.members.find((member) => member.id === memberMatch?.[1]);
    if (memberMatch && method === "PATCH") {
      if (!owner) return refuse(403, "forbidden");
      if (!target) return refuse(404, "not_found");
      if (body?.role === "member" && target.role === "owner" && owners() === 1) return refuse(409, "conflict");
      if (body?.role !== undefined) target.role = body.role as SpaceRole;
      return json(204, null);
    }
    if (memberMatch && method === "DELETE") {
      if (!target) return refuse(404, "not_found");
      if (target.id !== this.me.id && !owner) return refuse(403, "forbidden");
      // The only member leaving deletes the group, once they have sent its name.
      if (target.id === this.me.id && group.members.length === 1) {
        if (typeof body?.confirm !== "string" || body.confirm.trim() !== group.name.trim()) return refuse(409, "confirm_required");
        this.groups = this.groups.filter((candidate) => candidate !== group);
        return json(204, null);
      }
      // A name sent asks to delete the group, which is not this person's alone any more.
      if (target.id === this.me.id && typeof body?.confirm === "string" && body.confirm.trim() !== "") return refuse(409, "conflict");
      if (target.role === "owner" && owners() === 1) return refuse(409, "conflict");
      group.members = group.members.filter((member) => member !== target);
      if (target.id === this.me.id && body?.deleteMyEntries === true) delete group.entries[target.id];
      return json(204, null);
    }
    return refuse(404, "not_found");
  };
}

const SOLO = "space-book-club";
/** A group Sam alone is in, with three metrics and an invitation. */
function soloGroup(): Group {
  return {
    id: SOLO,
    name: "Book club",
    members: [{ id: SAM.id, role: "owner" }],
    invitations: [{ email: "pat@example.com", role: "member" }],
    metrics: 3,
    entries: { [SAM.id]: 5 },
  };
}

function start(server: FakeServer) {
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/settings"]}>
      <App queryClient={new QueryClient()} />
    </MemoryRouter>,
  );
}

const main = () => screen.getByRole("main");
/** A card in Settings, once the page is there. */
async function card(name: string): Promise<HTMLElement> {
  await screen.findByRole("heading", { level: 1, name: /^(Settings|设置)$/ });
  return within(main()).findByRole("region", { name });
}
const dialog = async (name: string) => screen.findByRole("dialog", { name });
/** The people listed in a group's card, as their row says them. */
const peopleIn = (group: HTMLElement) =>
  within(within(group).getByRole("list", { name: /^(People|成员)$/ }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("groups in Settings", () => {
  it("lets the server's owner create a group, which then has its card", async () => {
    const server = new FakeServer();
    server.groups = [];
    start(server);

    const groups = await card("Groups");
    expect(within(groups).getByText(/A group is a space you share/)).toBeTruthy();
    fireEvent.click(within(groups).getByRole("button", { name: "Create a group" }));
    const create = await dialog("Create a group");
    const confirm = within(create).getByRole("button", { name: "Create" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(create).getByLabelText("Name"), { target: { value: "  Book club " } });
    fireEvent.click(confirm);

    await waitFor(() => expect(server.changes).toEqual(['POST /api/spaces {"name":"Book club"}']));
    const book = await card("Book club");
    expect(within(book).getByText("You are an owner")).toBeTruthy();
    expect(peopleIn(book)).toEqual(["SSam Example (you)sam@example.comOwner"]);
    expect(within(await card("Groups")).getByText("Book club was created. Add the people who share it.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    // Nothing about apps: a group has none to add.
    expect(within(book).queryByText(/apps/i)).toBeNull();
    expect(within(book).queryByRole("link")).toBeNull();
  });

  it("explains groups to someone who may not create one and is in none, and offers no button", async () => {
    const server = new FakeServer();
    server.me = NOA;
    server.canCreateGroups = false;
    server.canInvitePeople = false;
    start(server);

    const groups = await card("Groups");
    expect(within(groups).getByText("You are not in a group yet. When the owner of one adds you, it appears here.")).toBeTruthy();
    expect(within(groups).queryByRole("button")).toBeNull();
  });

  it("shows an owner everyone with their address, and adds someone on the server or invites someone who is not", async () => {
    const server = new FakeServer();
    start(server);

    const family = await card("Family");
    await waitFor(() =>
      expect(peopleIn(family)).toEqual([
        "SSam Example (you)sam@example.comOwner",
        "LLin Examplelin@example.com",
        "KKim Examplekim@example.com",
      ]),
    );

    fireEvent.click(within(family).getByRole("button", { name: "Add a person" }));
    let add = await dialog("Add a person to Family");
    expect(within(add).getByText(/is invited, and joins the group when they first open Hearth/)).toBeTruthy();
    expect(within(add).getByText("Owners manage the group and the people in it.")).toBeTruthy();
    // A role, and no right to add apps to give.
    expect(within(add).queryByRole("switch")).toBeNull();
    fireEvent.change(within(add).getByLabelText("Email address"), { target: { value: " noa@example.com " } });
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(server.changes).toEqual([`POST /api/spaces/${FAMILY}/members {"email":"noa@example.com","role":"member"}`]));
    expect(await within(family).findByText("noa@example.com was added to the group.")).toBeTruthy();
    await waitFor(() => expect(peopleIn(family).at(-1)).toBe("NNoa Examplenoa@example.com"));

    fireEvent.click(within(family).getByRole("button", { name: "Add a person" }));
    add = await dialog("Add a person to Family");
    fireEvent.change(within(add).getByLabelText("Email address"), { target: { value: "pat@example.com" } });
    fireEvent.click(within(add).getByRole("button", { name: "Owner" }));
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(server.changes[1]).toBe(`POST /api/spaces/${FAMILY}/members {"email":"pat@example.com","role":"owner"}`));
    expect(await within(family).findByText("pat@example.com is invited, and joins the group when they first open Hearth.")).toBeTruthy();
    await waitFor(() => expect(peopleIn(family).at(-1)).toBe("pat@example.comInvitedOwner"));
  });

  it("says why someone could not be added, and keeps the dialog open", async () => {
    const server = new FakeServer();
    server.canInvitePeople = false;
    start(server);

    fireEvent.click(within(await card("Family")).getByRole("button", { name: "Add a person" }));
    const add = await dialog("Add a person to Family");
    expect(within(add).getByText("Only people who already use this server can be added.")).toBeTruthy();
    const email = within(add).getByLabelText("Email address");
    const submit = within(add).getByRole("button", { name: "Add" });

    fireEvent.change(email, { target: { value: "lin@example.com" } });
    fireEvent.click(submit);
    expect(await within(add).findByText("This person is already in the group, or already invited.")).toBeTruthy();

    fireEvent.change(email, { target: { value: "pat@example.com" } });
    fireEvent.click(submit);
    expect(
      await within(add).findByText("Nobody uses this server with this address yet, and only the server's owner can invite new people."),
    ).toBeTruthy();

    fireEvent.change(email, { target: { value: "pat" } });
    fireEvent.click(submit);
    expect(await within(add).findByText("Enter an email address, for example lin@example.com.")).toBeTruthy();
    expect(email.getAttribute("aria-invalid")).toBe("true");
  });

  it("lets an owner make a member an owner, and remove them after asking", async () => {
    const server = new FakeServer();
    start(server);
    const family = await card("Family");

    fireEvent.click(await within(family).findByRole("button", { name: "Manage Lin Example" }));
    const manage = await dialog("Lin Example in Family");
    expect(within(manage).getByText("lin@example.com")).toBeTruthy();
    // A role, and no right to add apps to give.
    expect(within(manage).queryByRole("switch")).toBeNull();

    fireEvent.click(within(within(manage).getByRole("group", { name: "Role" })).getByRole("button", { name: "Owner" }));
    await waitFor(() => expect(server.changes).toEqual([`PATCH /api/spaces/${FAMILY}/members/${LIN.id} {"role":"owner"}`]));
    await waitFor(() => expect(peopleIn(family)[1]).toBe("LLin Examplelin@example.comOwner"));

    fireEvent.click(within(manage).getByRole("button", { name: "Remove from the group" }));
    const confirm = await dialog("Remove Lin Example from Family?");
    expect(within(confirm).getByText("They no longer see the group, and their conversations in it are deleted.")).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(server.changes[1]).toBe(`DELETE /api/spaces/${FAMILY}/members/${LIN.id} null`));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(peopleIn(family).some((row) => row?.includes("Lin"))).toBe(false);
  });

  it("does not open someone's dialog by itself when they are added back after being removed", async () => {
    const server = new FakeServer();
    // The group's people answer after the session, as on a real network, where they are asked for second.
    server.slow = { ending: `GET /api/spaces/${FAMILY}/people`, ms: 50 };
    start(server);
    const family = await card("Family");

    fireEvent.click(await within(family).findByRole("button", { name: "Manage Lin Example" }));
    fireEvent.click(within(await dialog("Lin Example in Family")).getByRole("button", { name: "Remove from the group" }));
    fireEvent.click(within(await dialog("Remove Lin Example from Family?")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(peopleIn(family).some((row) => row?.includes("Lin"))).toBe(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Added again, perhaps after a slip: only the list changes.
    fireEvent.click(within(family).getByRole("button", { name: "Add a person" }));
    const add = await dialog("Add a person to Family");
    fireEvent.change(within(add).getByLabelText("Email address"), { target: { value: "lin@example.com" } });
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    expect(await within(family).findByText("lin@example.com was added to the group.")).toBeTruthy();
    await waitFor(() => expect(peopleIn(family).at(-1)).toBe("LLin Examplelin@example.com"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.changes).toEqual([
      `DELETE /api/spaces/${FAMILY}/members/${LIN.id} null`,
      `POST /api/spaces/${FAMILY}/members {"email":"lin@example.com","role":"member"}`,
    ]);
  });

  it("does not open an owner's own dialog by itself when they are made an owner again after stepping down", async () => {
    const server = new FakeServer();
    server.groups[0]!.members[1]!.role = "owner";
    start(server);
    const family = await card("Family");

    fireEvent.click(await within(family).findByRole("button", { name: "Manage Sam Example" }));
    fireEvent.click(within(await dialog("Sam Example in Family")).getByRole("button", { name: "Member" }));
    await waitFor(() => expect(within(family).getByText("You are a member")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();

    // An owner again, Sam starts adding someone, but Lin makes Sam a member first: the refusal reloads the session, which says so.
    server.groups[0]!.members[0]!.role = "owner";
    fireEvent.click(within(await card("Groups")).getByRole("button", { name: "Create a group" }));
    fireEvent.change(within(await dialog("Create a group")).getByLabelText("Name"), { target: { value: "Choir" } });
    fireEvent.click(within(await dialog("Create a group")).getByRole("button", { name: "Create" }));
    fireEvent.click(await within(family).findByRole("button", { name: "Add a person" }));
    const add = await dialog("Add a person to Family");
    server.groups[0]!.members[0]!.role = "member";
    fireEvent.change(within(add).getByLabelText("Email address"), { target: { value: "noa@example.com" } });
    fireEvent.click(within(add).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(within(family).getByText("You are a member")).toBeTruthy());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Lin, the other owner, makes Sam an owner again; Sam's screen learns of it with the next change Sam makes.
    server.groups[0]!.members[0]!.role = "owner";
    fireEvent.click(within(await card("Groups")).getByRole("button", { name: "Create a group" }));
    const create = await dialog("Create a group");
    fireEvent.change(within(create).getByLabelText("Name"), { target: { value: "Book club" } });
    fireEvent.click(within(create).getByRole("button", { name: "Create" }));
    expect(await card("Book club")).toBeTruthy();
    await waitFor(() => expect(within(family).getByText("You are an owner")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("tells the last owner to make someone else an owner before stepping down or leaving", async () => {
    const server = new FakeServer();
    start(server);
    const family = await card("Family");

    fireEvent.click(await within(family).findByRole("button", { name: "Manage Sam Example" }));
    const manage = await dialog("Sam Example in Family");
    // Leaving is at the foot of the card, not here.
    expect(within(manage).queryByRole("button", { name: "Remove from the group" })).toBeNull();
    fireEvent.click(within(manage).getByRole("button", { name: "Member" }));
    expect(await within(manage).findByText("A group must keep an owner. Make someone else an owner first.")).toBeTruthy();
    fireEvent.click(within(manage).getByRole("button", { name: "Close" }));

    fireEvent.click(within(family).getByRole("button", { name: "Leave the group" }));
    const leave = await dialog("Leave Family?");
    fireEvent.click(within(leave).getByRole("button", { name: "Leave" }));
    expect(await within(leave).findByText("A group must keep an owner. Make someone else an owner first.")).toBeTruthy();
    expect(server.changes).toEqual([
      `PATCH /api/spaces/${FAMILY}/members/${SAM.id} {"role":"member"}`,
      `DELETE /api/spaces/${FAMILY}/members/${SAM.id} null`,
    ]);
  });

  it("shows an owner who steps down what a member sees, and nothing of what owners read", async () => {
    const server = new FakeServer();
    server.groups[0]!.members[1]!.role = "owner";
    start(server);
    const family = await card("Family");

    fireEvent.click(await within(family).findByRole("button", { name: "Manage Sam Example" }));
    const manage = await dialog("Sam Example in Family");
    fireEvent.click(within(manage).getByRole("button", { name: "Member" }));
    await waitFor(() => expect(within(family).getByText("You are a member")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(peopleIn(family)).toEqual(["SSam Example (you)", "LLin ExampleOwner", "KKim Example"]);
    expect(within(family).queryByRole("button", { name: /Manage/ })).toBeNull();
    expect(within(family).queryByRole("button", { name: "Add a person" })).toBeNull();
  });

  it("takes an invitation back", async () => {
    const server = new FakeServer();
    server.groups[0]!.invitations = [{ email: "pat@example.com", role: "member" }];
    start(server);
    const family = await card("Family");

    fireEvent.click(await within(family).findByRole("button", { name: "Take back the invitation for pat@example.com" }));
    await waitFor(() => expect(server.changes).toEqual([`DELETE /api/spaces/${FAMILY}/invitations {"email":"pat@example.com"}`]));
    await waitFor(() => expect(peopleIn(family).some((row) => row?.includes("pat@example.com"))).toBe(false));
  });

  it("renames the group when the field is left", async () => {
    const server = new FakeServer();
    start(server);
    const family = await card("Family");

    const name = within(family).getByLabelText("Name of the group");
    fireEvent.change(name, { target: { value: " The Examples " } });
    fireEvent.blur(name);
    await waitFor(() => expect(server.changes).toEqual([`PATCH /api/spaces/${FAMILY} {"name":"The Examples"}`]));
    expect(await card("The Examples")).toBeTruthy();

    // An empty name is not sent.
    fireEvent.change(within(await card("The Examples")).getByLabelText("Name of the group"), { target: { value: " " } });
    fireEvent.blur(within(await card("The Examples")).getByLabelText("Name of the group"));
    expect(await within(await card("The Examples")).findByText("Enter a name of 1 to 80 characters.")).toBeTruthy();
    expect(server.changes).toHaveLength(1);
  });

  it("shows a plain member the people by name alone, and lets them leave", async () => {
    const server = new FakeServer();
    server.me = KIM;
    server.canCreateGroups = false;
    server.canInvitePeople = false;
    start(server);
    const family = await card("Family");

    expect(within(family).getByText("You are a member")).toBeTruthy();
    expect(peopleIn(family)).toEqual(["SSam ExampleOwner", "LLin Example", "KKim Example (you)"]);
    for (const name of [/Manage/, "Add a person"]) expect(within(family).queryByRole("button", { name })).toBeNull();
    expect(within(family).queryByLabelText("Name of the group")).toBeNull();
    expect(within(family).queryByRole("link")).toBeNull();
    // A member never asks for the group's people, which are its owners' to read.
    expect(server.reads.filter((path) => path.endsWith("/people"))).toEqual([]);
    expect(server.changes).toEqual([]);

    fireEvent.click(within(family).getByRole("button", { name: "Leave the group" }));
    fireEvent.click(within(await dialog("Leave Family?")).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(server.changes).toEqual([`DELETE /api/spaces/${FAMILY}/members/${KIM.id} null`]));
    await waitFor(() => expect(within(main()).queryByRole("region", { name: "Family" })).toBeNull());
    // In no group now, and not one who creates them: the card that explains groups is back.
    expect(within(await card("Groups")).getByText(/You are not in a group yet/)).toBeTruthy();
  });

  it("offers to take what one logged in the group's Wealth along when leaving, unticked at first", async () => {
    const server = new FakeServer();
    server.me = LIN;
    start(server);
    const family = await card("Family");

    fireEvent.click(within(family).getByRole("button", { name: "Leave the group" }));
    const leave = await dialog("Leave Family?");
    const tick = (await within(leave).findByRole("checkbox", { name: "Also delete the 12 entries I logged in Family's Wealth" })) as HTMLInputElement;
    expect(tick.checked).toBe(false);
    expect(within(leave).getByText("Left unticked, they stay with the group, shown as by a former member.")).toBeTruthy();
    expect(server.reads).toContain(`/api/spaces/${FAMILY}/my-entries`);
    fireEvent.click(tick);
    fireEvent.click(within(leave).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(server.changes).toEqual([`DELETE /api/spaces/${FAMILY}/members/${LIN.id} {"deleteMyEntries":true}`]));
    expect(server.groups[0]?.entries[LIN.id]).toBeUndefined();
  });

  it("leaves what one logged with the group when the tick stays off, and says so in Chinese", async () => {
    const server = new FakeServer();
    server.me = LIN;
    server.locale = "zh";
    server.groups[0]!.entries[LIN.id] = 1;
    start(server);
    const family = await card("Family");

    fireEvent.click(within(family).getByRole("button", { name: "退出群组" }));
    const leave = await dialog("退出Family？");
    const tick = (await within(leave).findByRole("checkbox", { name: "同时删除我在 Family 的“财富”中记录的 1 条" })) as HTMLInputElement;
    expect(tick.checked).toBe(false);
    fireEvent.click(within(leave).getByRole("button", { name: "退出" }));
    await waitFor(() => expect(server.changes).toEqual([`DELETE /api/spaces/${FAMILY}/members/${LIN.id} null`]));
    expect(server.groups[0]?.entries[LIN.id]).toBe(1);
  });

  it("lets the only person in a group leave it, deleting it once they have typed its name", async () => {
    const server = new FakeServer();
    server.groups.push(soloGroup());
    start(server);
    const solo = await card("Book club");

    fireEvent.click(within(solo).getByRole("button", { name: "Leave the group" }));
    const leave = await dialog("Leave and delete Book club?");
    // Its metrics, the person's conversations and its one invitation go.
    expect(await within(leave).findByText(/You are the only person in this group/)).toBeTruthy();
    expect(within(leave).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "its 3 metrics, with their history",
      "your conversations in it",
      "its pending invitation",
    ]);
    expect(within(leave).getByText("This cannot be undone.")).toBeTruthy();
    const confirm = within(leave).getByRole("button", { name: "Leave and delete" }) as HTMLButtonElement;
    const box = within(leave).getByLabelText("Type “Book club” to confirm");
    expect(confirm.disabled).toBe(true);
    for (const wrong of ["Book", "book club", "Book club!"]) {
      fireEvent.change(box, { target: { value: wrong } });
      expect(confirm.disabled).toBe(true);
    }
    fireEvent.change(box, { target: { value: "  Book club " } });
    expect(confirm.disabled).toBe(false);
    const readsBefore = server.reads.length;
    fireEvent.click(confirm);

    await waitFor(() => expect(server.changes).toEqual([`DELETE /api/spaces/${SOLO}/members/${SAM.id} {"confirm":"Book club"}`]));
    await waitFor(() => expect(within(main()).queryByRole("region", { name: "Book club" })).toBeNull());
    const note = await within(await card("Groups")).findByText("Book club was deleted.");
    await waitFor(() => expect(document.activeElement).toBe(note));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The other group stays, and the deleted group's people, which would answer 404, are not asked for again.
    expect(await card("Family")).toBeTruthy();
    expect(server.reads.slice(readsBefore).filter((path) => path.includes(SOLO))).toEqual([]);
  });

  it("says why the group was not deleted, and keeps the dialog open", async () => {
    const server = new FakeServer();
    server.groups.push(soloGroup());
    start(server);
    const solo = await card("Book club");
    fireEvent.click(within(solo).getByRole("button", { name: "Leave the group" }));
    const leave = await dialog("Leave and delete Book club?");
    fireEvent.change(within(leave).getByLabelText("Type “Book club” to confirm"), { target: { value: "Book club" } });
    const confirm = within(leave).getByRole("button", { name: "Leave and delete" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));

    const cases: [Failure, string][] = [
      [{ status: 409, code: "confirm_required" }, "That is not the group's name. Type it as shown."],
      [{ status: 409, code: "conflict" }, "Someone else is in this group now, so nothing was deleted."],
      [{ status: 404, code: "not_found" }, "This group is no longer here."],
      [{ status: 500, code: "internal" }, "The group could not be deleted. Try again."],
    ];
    for (const [failure, text] of cases) {
      server.fail = { ending: `DELETE /api/spaces/${SOLO}/members/${SAM.id}`, with: failure };
      fireEvent.click(confirm);
      expect(await within(leave).findByText(text)).toBeTruthy();
    }
    expect(within(main()).getByRole("region", { name: "Book club" })).toBeTruthy();
    expect(server.groups.some((group) => group.id === SOLO)).toBe(true);
  });

  it("does not say a group was deleted when someone joined it after the session was loaded", async () => {
    const server = new FakeServer();
    server.groups.push(soloGroup());
    start(server);
    const solo = await card("Book club");
    // Lin takes up an invitation as an owner; this screen still shows Sam alone.
    server.groups.find((group) => group.id === SOLO)?.members.push({ id: LIN.id, role: "owner" });
    fireEvent.click(within(solo).getByRole("button", { name: "Leave the group" }));
    const stale = await dialog("Leave and delete Book club?");
    fireEvent.change(within(stale).getByLabelText("Type “Book club” to confirm"), { target: { value: "Book club" } });
    const confirm = within(stale).getByRole("button", { name: "Leave and delete" }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);

    // The server refuses; the session loaded again shows Lin, and the dialog becomes the plain one.
    const leave = await dialog("Leave Book club?");
    expect(within(leave).getByText("Someone else is in this group now, so nothing was deleted.")).toBeTruthy();
    expect(within(leave).queryByText("A group must keep an owner. Make someone else an owner first.")).toBeNull();
    expect(screen.queryByText("Book club was deleted.")).toBeNull();
    expect(server.groups.some((group) => group.id === SOLO)).toBe(true);
    expect(within(main()).getByRole("region", { name: "Book club" })).toBeTruthy();

    // Leaving now is a plain leave, which keeps the group for Lin.
    fireEvent.click(within(leave).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(within(main()).queryByRole("region", { name: "Book club" })).toBeNull());
    expect(server.changes).toEqual([
      `DELETE /api/spaces/${SOLO}/members/${SAM.id} {"confirm":"Book club"}`,
      `DELETE /api/spaces/${SOLO}/members/${SAM.id} null`,
    ]);
    expect(server.groups.find((group) => group.id === SOLO)?.members.map((member) => member.id)).toEqual([LIN.id]);
    expect(screen.queryByText("Book club was deleted.")).toBeNull();
  });

  it("asks for the name without blaming a typo when everyone else left after the session was loaded", async () => {
    const server = new FakeServer();
    const group = soloGroup();
    group.members.push({ id: LIN.id, role: "member" });
    server.groups.push(group);
    start(server);
    const shared = await card("Book club");
    // Lin leaves from her phone; this screen still shows her.
    group.members = group.members.filter((member) => member.id !== LIN.id);
    fireEvent.click(within(shared).getByRole("button", { name: "Leave the group" }));
    const plain = await dialog("Leave Book club?");
    fireEvent.click(within(plain).getByRole("button", { name: "Leave" }));

    // Refused for want of the name; the session loaded again makes it the delete dialog, with nothing typed and no error.
    const leave = await dialog("Leave and delete Book club?");
    expect(within(leave).getByText("Nobody else is in this group any more, so leaving it now deletes it.")).toBeTruthy();
    expect(await within(leave).findByText("its 3 metrics, with their history")).toBeTruthy();
    expect((within(leave).getByLabelText("Type “Book club” to confirm") as HTMLInputElement).value).toBe("");
    expect(within(leave).queryByText("That is not the group's name. Type it as shown.")).toBeNull();
    expect(within(leave).queryByText("You could not leave the group. Try again.")).toBeNull();
    expect(server.groups.some((candidate) => candidate.id === SOLO)).toBe(true);

    // A wrong name typed now is told as such.
    server.fail = { ending: `DELETE /api/spaces/${SOLO}/members/${SAM.id}`, with: { status: 409, code: "confirm_required" } };
    fireEvent.change(within(leave).getByLabelText("Type “Book club” to confirm"), { target: { value: "Book club" } });
    const confirm = within(leave).getByRole("button", { name: "Leave and delete" }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    expect(await within(leave).findByText("That is not the group's name. Type it as shown.")).toBeTruthy();
  });

  it("deletes nothing until it knows what the group holds, and offers to try again", async () => {
    const server = new FakeServer();
    server.groups.push(soloGroup());
    server.fail = { ending: `GET /api/spaces/${SOLO}/people`, with: { status: 500, code: "internal" } };
    start(server);
    const solo = await card("Book club");
    fireEvent.click(within(solo).getByRole("button", { name: "Leave the group" }));
    const leave = await dialog("Leave and delete Book club?");
    fireEvent.change(within(leave).getByLabelText("Type “Book club” to confirm"), { target: { value: "Book club" } });
    const alert = await within(leave).findByRole("alert");
    expect(within(alert).getByText("What it holds could not be checked.")).toBeTruthy();
    expect((within(leave).getByRole("button", { name: "Leave and delete" }) as HTMLButtonElement).disabled).toBe(true);

    server.fail = null;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await within(leave).findByText("its 3 metrics, with their history")).toBeTruthy();
    expect((within(leave).getByRole("button", { name: "Leave and delete" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says in Chinese what goes when the only person leaves a group, leaving out what it does not have", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    server.groups.push({ ...soloGroup(), metrics: 0, invitations: [] });
    start(server);
    const solo = await card("Book club");
    fireEvent.click(within(solo).getByRole("button", { name: "退出群组" }));
    const leave = await dialog("要退出并删除Book club吗？");
    expect(await within(leave).findByText("你是这个群组唯一的成员，退出会永久删除这个群组及其中的一切：")).toBeTruthy();
    expect(within(leave).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["你在其中的对话"]);
    fireEvent.change(within(leave).getByLabelText("输入“Book club”以确认"), { target: { value: "Book club" } });
    fireEvent.click(within(leave).getByRole("button", { name: "退出并删除" }));
    expect(await within(await card("群组")).findByText("Book club已删除。")).toBeTruthy();
  });

  it("speaks Chinese", async () => {
    const server = new FakeServer();
    server.locale = "zh";
    start(server);
    const family = await card("Family");

    expect(within(family).getByText("你是所有者")).toBeTruthy();
    expect(within(await card("群组")).getByText("群组是你与家人或团队共享的空间。群组的所有者负责添加和移除成员。")).toBeTruthy();
    await waitFor(() => expect(peopleIn(family)[0]).toBe("SSam Example（你）sam@example.com所有者"));

    fireEvent.click(within(family).getByRole("button", { name: "添加成员" }));
    const add = await dialog("向Family添加成员");
    fireEvent.change(within(add).getByLabelText("电子邮件地址"), { target: { value: "pat@example.com" } });
    fireEvent.click(within(add).getByRole("button", { name: "添加" }));
    expect(await within(family).findByText("已邀请 pat@example.com，对方第一次打开 Hearth 时会加入群组。")).toBeTruthy();
    expect(within(await card("群组")).getByRole("button", { name: "创建群组" })).toBeTruthy();
  });
});
