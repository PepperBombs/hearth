# Architecture

Hearth is one small server (`packages/server`) and one web app
(`packages/web`), with the contract between them in `packages/shared`. This
page holds the rules they keep. The server's settings, routes and database
are in `packages/server/README.md`, the chat in `docs/chat.md`, running a
server in `docs/self-hosting.md`, and what Hearth becomes in
`docs/quantified.md`.

## Spaces and roles

Every piece of data belongs to exactly one space and records who created it.

- Each person has one **personal** space, which only they can see.
- A **group** space is a family or team. It may have several owners and
  always keeps at least one. Its owners add and remove people, and choose
  what each person's model may do there (`docs/chat.md`).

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
| See its people | `GET /api/spaces/:spaceId/people` | Its owners: every person with their address, the invitations, and how many metrics it holds (`metrics`). 403 for a member, 404 for anyone else, 409 for a personal space. |

- A group may have several owners and always keeps one: the database
  refuses to remove or demote the last, and the server answers `409`.
- An invitation is two rows: one in `invitations`, which lets the person
  onto the server, and one in `space_invitations`, which says what they
  become in the group. When they first arrive, both are used up in the
  transaction that creates them. Taking back an address's last invitation
  to a group takes back its invitation to the server too.
- Someone who leaves, or is removed, loses their conversations with their
  model there. What they logged in its Wealth stays with the group, shown
  as a former member's, unless they leave with "Also delete the entries I
  logged" (`deleteMyEntries`).
- A personal space has no members to manage: nobody joins, leaves or
  renames it.

In the web app (`packages/web/src/groups`), Settings has a card for each
group the person is in. Everyone sees its people and can leave it; its
owners also rename it, add and invite people, manage each person in a
dialog and take invitations back. When its only member leaves, the dialog
says what goes with the group, its metrics among it, and wants its name
typed; when anyone else leaves, a tick offers to take what they logged in
its Wealth along.

## Numbers

What a person logs is Hearth's own tables, `metrics` and `entries`, one
entry per log, added up when read (`docs/quantified.md`, "Data model").
Each person's metrics are in their personal space; a group keeps Wealth's
kinds alone: its accounts, from step 6 of the plan, and its Spending and
Income, from step 7. Wealth (`packages/server/src/wealth`, `/wealth` in the
web app) is each space's accounts and net worth, and its spending and
income over the month against Spending's budgets, never across spaces.

- Who may see a number is decided in one place, `SEEN`
  (`packages/server/src/numbers/seen.ts`), the one SQL fragment that reads
  across spaces: every read of numbers for a person goes through it.
- The SQL about numbers is in `packages/server/src/numbers` alone, every
  statement named by its space; a test reads the source
  (`src/numbers/seen.test.ts`).
- In a person's own space they do everything; in a group, its owners define,
  change and delete its metrics and choose who sees each (everyone, its
  owners, or its owners and the people they name) and who logs it, and an
  entry is changed or deleted by its writer or an owner. Anything outside a
  person's reach answers 404, as what does not exist.
- A day is the writer's own date, in their time zone, at most one day after
  their today; values travel in their kind's stored unit, and the web app
  converts them for the reader (`packages/web/src/numbers/units.ts`) and
  draws them in charts of its own, each an image with a title and a table
  of its values (`packages/web/src/numbers`).

GitHub Trending (`packages/server/src/github`, `/github` in the web app,
from step 8) is a person's own lists of the new repositories on GitHub
with the most stars, in their personal space alone: the server searches
GitHub through its one way out to other hosts (`src/outbound.ts`) when
they look, at most once an hour, and keeps the lists of the last search
that went well whole. A group has none.

## Signing in, and what a device keeps

Cloudflare Access signs people in and out; the server only checks the
identity it signs. Every `/api` request from the web app sends
`X-Requested-With: XMLHttpRequest`, so that Access answers an ended
sign-in with 401 instead of its sign-in page, which a page's request cannot
follow (`packages/web/src/session/api.ts`).

The service worker (`packages/web/src/sw/sw.js`) caches the shell alone
and never handles `/api`. What a phone needs to start and log with no
connection the page keeps itself, in IndexedDB on Hearth's own origin
(`packages/web/src/session/device-store.ts`, from step 11 of the plan):

- **The queue** (`packages/web/src/numbers/queue.ts`): every value logged
  and every "Update balances", kept under the person who logged it before
  it is sent, then sent oldest first with the key it was logged with,
  which the server keeps once. A person's entries are sent only once the
  server has answered their own session, never another person's; one that
  Hearth turns down is not sent again, and the page says so. Each send
  names who logged it (`X-Hearth-Logged-By`, `LOGGED_BY_HEADER` in
  `packages/shared`), and the server answers 401 to it under anyone else's
  sign-in (`requireMember`), so that a page left open for one person after
  another signed in on the device sends nothing of theirs as the other's.
- **The kept copy**: the last session the server answered and the
  definitions of that person's Today's metrics, one copy a device, kept
  only from a Today whose space is the drawn person's own. With no answer
  to the session, `SessionGate` starts from it, marked "Offline", and
  Today logs into the queue, until the server answers; an answer that
  whoever is signed in is no member ends it.

"Sign out" (`packages/web/src/session/sign-out.ts`) counts the person's
waiting entries on the device afresh and asks first when there are any,
then forgets them, the copy, their answers to the time zone's question,
the theme and language the browser remembered, session storage, every
cache and the service worker, and sends the page to Access's sign-out.
Hearth's other pages open for the person in that browser hear of it on a
`BroadcastChannel` and do the same (`followSignOuts`), and a page that is
signing out keeps nothing more. Another person's waiting entries and
answers stay on a shared device; theirs are sent once they sign in again.

## Checks

`pnpm check` runs type checking, lint, unit tests and the deploy script's
tests; `pnpm e2e` runs the end-to-end tests. CI runs both on GitHub's own
runners, for every pull request and every push to `main`.

Type checking covers the three packages and, with its own `tsconfig.json`,
the `e2e` folder and the Playwright configuration. The web app's unit tests
run in a simulated browser, which cannot see styles: the classes become a
stylesheet only in the web app's build, and an end-to-end test
(`e2e/shell.spec.ts`) checks that the UI kit's arrive.

The server's tests run against databases of their own, mostly in memory,
and play the model themselves; `src/serve.test.ts` also starts the server as a whole process.
The end-to-end tests run the built web app against a stand-in for `/api`
(`e2e/fixtures.ts`), and a few against copies of the real server
(`docs/notes/e2e.md`). `deploy/tests/deploy.test.sh` drives the real deploy
script with stand-ins for git, pnpm and systemctl (`docs/notes/deploy.md`).
Nothing in them reaches an outside host.

TypeScript is held at version 6 on purpose: the lint tooling
(`typescript-eslint`) does not support TypeScript 7 yet. With TypeScript 7
installed, `eslint.config.js` warns that TypeScript files are not being
linted, and CI, which sets `HEARTH_LINT_STRICT=1`, fails rather than skip
them. The fix is in the dependencies: keep `typescript` on version 6 until
`typescript-eslint` supports 7.
