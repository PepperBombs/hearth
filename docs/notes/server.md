# Notes: the server

The Hono server in `packages/server` and the contract in `packages/shared`: groups, the people route, what the deleted apps left, refusals, the process, the database's own rules, and the way out to other hosts (`src/outbound.ts`). The chat, each person's model and the assistant's switches are in `docs/notes/chat.md`.

Notes for whoever changes this part, people and agents alike. They are read when needed, not at the start of every session: add what you learn as one line, and correct a note in the change that makes it untrue.

- The server's Content-Security-Policy allows scripts from its own origin
  only: no inline scripts, no outside hosts, no outside fonts.
- With `HEARTH_AUTH=dev` the server answers only requests addressed to this
  machine (`localhost`, `127.0.0.1`, `::1`) and refuses any that a proxy or
  tunnel passed on. Reach it by one of those names, also in tests.
- Every email address goes through `normaliseEmail` in
  `packages/server/src/email.ts` before it is compared or stored.
- A JSON config file may still name `HEARTH_APPS_DIR` or `HEARTH_JOBS`,
  settings of the mini-apps framework that was removed; the server ignores
  both (`IGNORED_NAMES` in `packages/server/src/config.ts`), so that a file
  written for an earlier release still starts the server. A name it does
  not know otherwise stops it.
- Who may create a group and who may invite someone who is not on the
  server yet is `groupRights` in `packages/server/src/groups/policy.ts`, read
  from `HEARTH_GROUP_POLICY` (`owner`, the default, or `everyone`; owner's
  decision 4). The session's `canCreateGroups` and `canInvitePeople` come
  from it and the routes ask it again; the web app reads the session and
  never decides this itself.
- An invitation to a group is two rows: `invitations` (lets the person onto
  the server) and `space_invitations` (what they become in the group).
  `resolveMember` turns the second into membership in the transaction that
  creates the user (`joinInvitedSpaces` in `src/db/people.ts`). Taking back
  an address's last group invitation deletes its `invitations` row too, since
  a group is the only way in the interface offers; a new way to invite
  someone to the server alone must revisit that.
- A change to `space_members` that could take away the last owner goes
  through `keepingAnOwner` (`src/groups/members.ts`), which turns the
  triggers' `SQLITE_CONSTRAINT_TRIGGER` into 409 `conflict`. Every owner of a
  group manages it (owner's decision 3); anyone may leave; a personal space
  answers 409 to every route about members.
- The only member leaving a group deletes it (`deleteGroup` in
  `src/groups/members.ts`), once `confirm` is its name, trimmed and case for
  case, else 409 `confirm_required`. In the same transaction it deletes the
  held rows, settings and installs of the group (below), the pending
  invitations as `withdrawInvitation` does, then the `spaces` row, whose
  cascades take the members and their conversations. A new table with
  `space_id` must be emptied there: the test in `routes.test.ts` finds every
  such table from the schema, and fills the held ones. A name sent by
  someone leaving a group others are in is 409 `conflict`, never a plain
  leave: an invitee who arrived as an owner would otherwise be handed the
  group the person meant to delete.
- The session gives `pendingInvitations` for a group to its owners alone
  (`listSpacesForUser` in `src/db/people.ts`).
- `GET /api/spaces/:spaceId/people` (`listPeople` in `src/groups/members.ts`)
  gives a group's owners its people with their addresses, the invitations,
  and `held`, the count of its rows of Money's, which the dialog that
  deletes the group names. A member gets 403, anyone else 404, a personal
  space 409 (`requireGroupOwner`). It took the place of the owners' list of
  apps in December 2026.
- What the deleted apps left (`docs/quantified.md`, "Held until moved"):
  migration 11 deleted every app's data but Money's and GitHub Trending's,
  whose installs it lists in `held_apps` (`what`: `money` or `trending`),
  their rows, settings and exceptions untouched in `app_rows`,
  `app_settings`, `app_access` and `space_apps` until migrations 15 and 17
  move them and 18 drops the five tables. Only `db/migrations.ts` and
  `groups/members.ts` may name them (`deleteGroup`, `listPeople` and
  `withHeld`, which marks the session's spaces): `db/held-boundary.test.ts`
  reads the source, comments included. The session marks a space `held:
  ["money"]` for everyone in it, and `["trending"]` only in a personal
  space, since a group's GitHub Trending does not come back.
- Migration 11 deletes children before their parents and drops a table
  only once nothing refers to it: `ON DELETE RESTRICT` acts at once,
  whatever `defer_foreign_keys` says, and `foreign_keys = OFF` is ignored
  inside the transaction each migration runs in. `db/apps-deleted.test.ts`
  runs it over a database of migrations 1 to 10 filled with every kind of
  row, and reads the file after it for the deleted text.
- The database overwrites what is deleted (`secure_delete`, set in
  `openDatabase` before any migration), but not what moved inside the file
  before that, such as a row's old place after a page split. So when a
  start has just applied migration 11, `afterMigrating`
  (`src/db/database.ts`) runs `VACUUM`, outside any transaction and before
  the server listens, and then empties the log
  (`wal_checkpoint(TRUNCATE)`); it needs free disk of up to twice the
  database's size. Any start that applied a migration empties the log.
- To turn a request down, throw `Refusal` (`packages/server/src/http/errors.ts`)
  from anywhere, also inside a transaction: the error handler answers with
  its status and code, and it is not logged. Its message reaches the client,
  so it must not say what the person may not know. Read a request body with
  `readBody` and its schema from `packages/shared`.
- A check and the change it allows go in one `db.transaction(...).immediate()`,
  as in `src/groups/members.ts`, so that a revoke cannot land between them.
- `main.ts` only runs `serveHearth` (`src/serve.ts`), which is the whole
  process: the settings checked before the database opens (status 1), the
  migrations and `afterMigrating`, `startServer` (the way out to other
  hosts, the application and the listening socket), the signals, and a
  rejected promise that nothing handled, which it logs on one line
  (`unhandledRejectionLine`) instead of letting Node end the process. On
  SIGTERM or SIGINT the server stops listening, lets its connections
  finish and closes the database, within 5 seconds whatever holds things up
  (`STOP_LIMIT_MS`, on the clock it was given). `src/serve.test.ts` runs
  `startServer` with a clock that moves only when told (`fakeClock`,
  `src/test-clock.ts`), and starts `main.ts` as a whole process through
  `tsx`: it serves, logs a rejection that a preloaded module leaves on
  SIGUSR2 and goes on serving, and ends with status 0 on SIGTERM, and with
  status 1 before it opens the database when its settings are not valid. A
  request to another host leaves no rejection of its own unhandled when
  nothing waits for its answer (`fetchFor`, tested in `outbound.test.ts`).
- A space may have several owners and must keep one. Triggers on
  `space_members` enforce it: insert the owner of a new space before anyone
  else, and expect `SQLITE_CONSTRAINT_TRIGGER` when the last owner is removed
  or demoted.
- `chats` (migration 8, each person's conversations with their model)
  refers to `space_members` by space and person with `ON DELETE CASCADE`,
  and `chat_entries` to `chats` by conversation, space and person the same
  way: a person's conversations in a space go when they leave it or are
  removed, and nothing else deletes them but the person
  (`src/db/chats-schema.test.ts`). Their SQL is in `src/model/chats.ts`
  alone.
- The way out to other hosts is `src/outbound.ts`, one per process
  (`RunningServer.outbound`), unused until GitHub Trending's searches come
  back (`docs/quantified.md`, step 8): `serve.test.ts` calls it directly.
  Its rules, at every request: GET to https on the default port, no user
  name or password, the one host Hearth asks (`HOST`, `api.github.com`);
  `user-agent: Hearth` over whatever the caller sent; up to 3 redirects, on
  https to the same host; 20 seconds for each answer, its body included;
  2 MiB of body, counted after decompression. Then the pace
  (`createPace`): requests to one host start 6.5 seconds apart across the
  whole server, the request a redirect leads to as well. Then a transport,
  one request and one answer with nothing followed: Node's fetch
  (`nodeTransport`, `redirect: "manual"`), or the stand-in file. A
  transport, or a body, that ignores its signal is not waited for.
- `serve()` of `@hono/node-server` replaces the globals `Request` and `Response` with lighter classes of its own, and an answer of Node's fetch is no instance of those. `outbound.ts` once asked the global what a `Response` is, so on a server that listened every request through Node's transport failed with "the transport gave no answer", whatever the host answered; no test saw it, since made-up transports answer with `new Response` of the global of that moment and every end-to-end server answers from the stand-in file. `outbound.ts` knows an answer by `PlatformResponse`, the class kept when the module loads, never by the global: keep it so, and keep `outbound.ts` loaded before anything listens. Do not switch the replacement off instead (`overrideGlobalObjects: false`): Hono's `bodyLimit` makes a `new Request` of the listener's own request, which only the listener's class can read, and every request with a body it has to count then ends in 500. `src/serve.test.ts` holds the fix where it matters, reading a real answer of Node's fetch from a listener on this machine while `startServer` listens, and `outbound.test.ts` with the global replaced. A test of Node's transport that stands for a real server needs an answer of the real `fetch`, not `new Response`.
- The tests of `outbound.ts` give a made-up transport, or a made-up `fetch` that returns real `Response` objects, and a `Clock` that moves only when told (`fakeClock`, `src/test-clock.ts`): keep the rules tested that way, never against a real host, and nothing in them waiting for real time.
- `HEARTH_FETCH_STANDINS` names a JSON file whose stand-ins answer every request of the way out (`standInFile`), at once and unpaced, read again at every request, so a test changes the answers by writing it: write it whole, as a new file renamed into place. `loadConfig` refuses the setting unless `HEARTH_AUTH=dev`, which needs a loopback `HOST`, so a real server cannot have it, and the server says at start-up when it is on. The rules still come first, so a stand-in opens no other host. A request no entry answers, and every request while the file is missing or not a list of stand-ins, fails as `network` with a message that says so. The format is in `packages/server/README.md`.
- Server tests that need a group mostly insert it with SQL (`family()` in
  `src/test-world.ts`); `src/groups/routes.test.ts` makes groups through
  the routes, and writes held rows with SQL where a test needs them.
- Request schemas in `packages/shared` refuse unknown properties
  (`z.strictObject`); answers such as the session do not, so that a browser
  holding an older web app survives a newer server.
