# Architecture

Hearth is one small server and one web app. This page describes the pieces
and the rules they keep. The chat with each person's own model is
`docs/chat.md`; what Hearth becomes, step by step, is `docs/quantified.md`.

## The pieces

| Folder | What it is |
|---|---|
| `packages/shared` | Types and schemas shared by server and web. This is the contract between them: change it first, then both sides. |
| `packages/sdk` | `@hearth/sdk`: the UI kit (`@hearth/sdk/web`) the web app is built from, and the rules the deleted apps' manifests kept to, which nothing checks any more. It imports no other Hearth package. Its kit moves into the web app in step 3 of `docs/quantified.md`, and the package goes. |
| `packages/server` | A Hono app on Node. Answers `/api`, serves the built web app for every other path, and keeps data in one SQLite file. `src/model` is each person's own model and the chat; `src/groups` creates groups and manages the people in them; `src/assistant` is each space's level for the chat; `src/outbound.ts` makes Hearth's requests to outside hosts. |
| `packages/web` | A React single-page app built with Vite: sidebar, dashboard, phone tab bar, settings (with a card for each group), quick switcher, the chat, themes, English and Chinese. It is built from the SDK's UI kit. |
| `e2e` | Playwright end-to-end tests. |
| `deploy` | The pull-based deploy script and service files. |

There is no platform of apps: the owner deleted it in December 2026
(`docs/quantified.md`, decision 1). Hearth is spaces, groups and the chat
with each person's own model, while the numbers it keeps are built. The
deleted apps' data went with them, but for Money's and GitHub Trending's,
which Hearth holds until their pages come back (see "What the deleted apps
left"). In Settings the server's owner creates groups, the owners of a
group add and invite people (see "Groups, people and access"), and each
person saves their own model. The deploy builds every release from `main`
of this repository (see "Deployment").

## Spaces and roles

Every piece of data belongs to exactly one space and records who created it.

- Each person has one **personal** space, which only they can see.
- A **group** space is a family or team. It may have several owners and
  always keeps at least one. Its owners add and remove people, and choose
  what each person's model may do there.

Groups are created in Settings; see "Groups, people and access" below.

## Groups, people and access

Who may create a group, and who may invite someone who is not on the server
yet, is decided by one function on the server, `groupRights`
(`packages/server/src/groups/policy.ts`), from one setting,
`HEARTH_GROUP_POLICY`: the server's owner alone (`owner`, the default), or
everyone on the server (`everyone`). The session tells the web app what it
says, and the routes ask it again.

| Action | Route | Who |
|---|---|---|
| Create a group | `POST /api/spaces` | Whoever `groupRights` allows. They become its owner. |
| Rename it | `PATCH /api/spaces/:spaceId` | Its owners. |
| Add someone | `POST /api/spaces/:spaceId/members` | Its owners. Someone on the server becomes a member at once; anyone else is invited, if `groupRights` allows, and joins when they first open Hearth. |
| Change a member | `PATCH /api/spaces/:spaceId/members/:userId` | Its owners: the member's role. |
| Remove a member, or leave | `DELETE /api/spaces/:spaceId/members/:userId` | Its owners, or the member themselves. Its only member leaving deletes the group, once they send its name. |
| Take an invitation back | `DELETE /api/spaces/:spaceId/invitations` | Its owners. |
| See its people | `GET /api/spaces/:spaceId/people` | Its owners: every person with their address, the invitations, and how many of Money's rows it holds (`held`). 403 for a member, 404 for anyone else, 409 for a personal space. |

- A group may have several owners and always keeps one: the database
  refuses to remove or demote the last, and the server answers `409`.
- An invitation is two rows: one in `invitations`, which lets the person
  onto the server, and one in `space_invitations`, which says what they
  become in the group. When they first arrive, both are used up in the
  transaction that creates them. Taking back an address's last invitation
  to a group takes back its invitation to the server too.
- Someone who leaves loses their conversations with their model there.
- A personal space has no members to manage: nobody joins, leaves or
  renames it.
- The requests that once set whether a member may add apps (`canAddApps`
  in adding and changing a member) are still taken for one release, and
  ignored; the session's `canAddApps` and `apps` are sent as `false` and
  `[]` for that release, so that a page loaded before it still works.

In the web app (`packages/web/src/groups`), Settings has a card for each
group the person is in. Everyone sees its people and can leave it; its
owners also rename it, add and invite people, manage each person in a
dialog and take invitations back. When its only member leaves, the dialog
says what goes with the group, Money's data among it, and wants its name
typed.

## What the deleted apps left

Migration 11 (`apps-deleted`) deleted every app's rows, settings and
installs, the tables of apps, the chat's entries about them and the right
to add apps, in one transaction, but for the installs of Money and of
GitHub Trending, which it lists in `held_apps`: their rows, settings and
exceptions stay untouched in `app_rows`, `app_settings`, `app_access` and
`space_apps` until Wealth and GitHub Trending's own page take them over
(migrations 15 and 17, `docs/quantified.md`, "Held until moved"), and
migration 18 drops the five tables. Until then:

- Only `db/migrations.ts` and `groups/members.ts` name them; a test reads
  the source (`db/held-boundary.test.ts`).
- Deleting a group deletes its held rows, settings and installs before its
  space (`deleteGroup`).
- The people route counts a group's held rows of Money's, for the dialog
  that deletes a group, and the session marks each space that holds what
  comes back (`held` on a space: `"money"` for anyone in it, `"trending"`
  in a personal space alone), for the dashboard's notes.

The database overwrites what is deleted (`secure_delete`, on before the
first migration), and when a start has just applied migration 11 the
server writes the file anew (`VACUUM`) and empties its log before it
listens, so that nothing of the deleted apps' data stays in it
(`afterMigrating`, `src/db/database.ts`). What still holds that data
afterwards is in `docs/self-hosting.md`.

## Who is this request from?

The server has no login page. Identity sits behind one function:

```ts
type Identify = (request: Request) => Promise<{ email: string } | null>;
```

- `cloudflare-access` verifies the signed token Cloudflare Access attaches to
  each request (issuer, audience, expiry, signature) and reads the email from
  it. A plain email header is never trusted.
- `dev` treats every request as one configured address. It refuses to start
  unless the server listens on a loopback address, and then answers only
  requests addressed to this machine by a loopback name: a web page elsewhere
  that points its own host name at 127.0.0.1, or a tunnel on the same
  machine, gets nothing.

An email address has one spelling everywhere: lower case, accented letters in
composed form. An address containing a character that only stands for an
ASCII one (the Kelvin sign for "k", a full-width letter) is refused, so a
look-alike of someone's address is never taken for that person.

After identity comes membership: the owner's address is let in, as is anyone
with an invitation; everyone else gets "not a member".

## The assistant

The assistant is each person's own model, which they save in Settings
("Your model") and talk to in the chat (`docs/chat.md`). It works in one
of the person's spaces at a time, as that person.

- **Each space's owners choose what it may do there**: Off (where every
  space starts), Read only or Read and change, on the Assistant card in
  Settings; an owner can also switch an Off space to Read and change from
  the chat. Off refuses the chat in that space. Since December 2026 the
  chat has no tools, so the other two only let it talk, until the numbers
  give it tools again (`docs/quantified.md`, step 13).
- **The switches came with a connector for Claude**, which the owner
  removed in November 2026, since the chat does what it did; the switches
  stayed for the chat (`docs/chat.md`, "The assistant's switches").

## Repositories

`hearth`, this one, is the whole of Hearth, and public. `hearth-data`
(private, the owner's content) is for later, and will lie beside it on the
server. The database file and secrets live in neither.

Until November 2026 a third, `hearth-stones` (public, one folder per
mini-app), lay beside them, and the deploy's `APPS_REPO` could name more
repositories of mini-apps, the owner's or anyone's, whose code ran inside
the server. No release has built them since, and Hearth has no apps at all
since December 2026, so no repository holds apps, and none needs to be
trusted for them.

## Deployment

A timer on the server runs `deploy/hearth-deploy.sh` every minute. It fetches
`main` of the framework, and only when it moved builds a fresh release: the
framework at its new commit, in a folder of its own. The script then tries
the release on a spare port against a copy of the database, switches a
`current` link to it and restarts the service. If the build or the trial
fails, the old release keeps running untouched. If the new release fails as the live
service, the script goes back to the old release and puts the database back
as it was just before the switch, because an older build refuses a database
that a newer build has migrated. There is no self-hosted GitHub Actions
runner, because the repository is public. See
[self-hosting.md](self-hosting.md).

The copy of the script that is installed on the server only starts a run.
It fetches the framework, and when the newest commit's
`deploy/hearth-deploy.sh` differs from itself, it hands the whole run over
to that one, which the deploy user then runs from `state/deploy-script`.
So every commit is built, tried and switched to by its own deploy script,
also the commit that changes the script, and the installed copy is
installed once. That commit's code runs as the deploy user in the build
anyway, so its deploy script gains no right by this; the systemd units and
the polkit rule, which need root, are still installed by hand. A commit
whose deploy script is missing, empty or cannot be parsed is not deployed:
the installed copy does that run itself as far as the build. `SELF_UPDATE=off`
in the deploy's settings makes the installed copy do all the work itself.
What an installed copy counts on in every later version of the script, for
handing a run over and for the run it cannot hand over, is listed at the
top of the script.

Until November 2026 every release was also built with the mini-apps of
`hearth-stones` and of any other repository the deploy's `APPS_REPO`
named. A `deploy.conf` written then may still name it: the script ignores
it, fetches none of those clones, and says so once when it builds.

## Checks

`pnpm check` runs type checking, lint, unit tests and the deploy script's
tests; `pnpm e2e` runs the end-to-end tests. CI runs both on GitHub's own
runners, for every pull request and every push to `main`.

Type checking covers the four packages and, with its own `tsconfig.json`,
the `e2e` folder and the Playwright configuration. The UI kit's unit tests
run in the SDK, in a simulated browser. They cannot see styles: the kit's
classes are turned into a stylesheet by the web app's build, and an
end-to-end test (`e2e/shell.spec.ts`) checks that they arrive.

The server's tests run against databases in memory, with a family written
into them (`packages/server/src/test-world.ts`) or made through the routes;
the chat's tests play the model themselves. `src/serve.test.ts` also starts
the server as a whole process. Nothing in them reaches a network.

The end-to-end tests build the web app and the server. Most of them run the
built web app against a stand-in for `/api` (`e2e/fixtures.ts`) that each
test tells what to answer. A few (`e2e/real-server.spec.ts` and
`e2e/chat-history.spec.ts`) run against the real server, built once and
started three times: one copy signed in as the owner, one as a member of
the owner's family and one as a stranger. The owner's and the member's
share one database file, so that one test can be two people: the owner
adds the member to a group, where neither sees the other's conversations.
Every copy answers the requests it makes to outside hosts from one file of
stand-in answers that the tests write (`HEARTH_FETCH_STANDINS`), and its
chat asks a stand-in model, so nothing reaches the network.

`pnpm test` also runs `deploy/tests/deploy.test.sh`, which drives the real
deploy script through a failed trial, a failed switch with the database put
back, and a restart that cannot be confirmed, using stand-ins for git, pnpm
and systemctl. It also tries a commit that fails to install or to build, and
a config file that still names `APPS_REPO`.
And it follows the runs that one copy of the script hands over to another:
a newer deploy script that deploys the commit which brought it, with one
fetch and under the lock; a commit whose script is missing or broken, which
is not deployed; settings that only a newer script knows; a fetch that
fails; a run that finds the lock taken, or is started as root. One of
these tests uses the real git, on a repository it makes up.

TypeScript is held at version 6 on purpose. The lint tooling
(`typescript-eslint`) does not yet support TypeScript 7; if TypeScript is
upgraded before it does, `eslint.config.js` warns that TypeScript files are
not being linted, and CI fails rather than skip them.
