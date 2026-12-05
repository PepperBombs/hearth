# Notes: the server

`packages/server` and the contract in `packages/shared`. The chat, each person's model and the assistant's switches are in `docs/notes/chat.md`; numbers (`src/numbers`) in `docs/notes/numbers.md`; GitHub Trending (`src/github`) in `docs/notes/github.md`; the settings, routes and database in `packages/server/README.md`; who may do what in a group in `docs/architecture.md`.

- Request schemas in `packages/shared` refuse unknown properties
  (`z.strictObject`); answers such as the session do not, so that a browser
  holding an older web app survives a newer server.
- To turn a request down, throw `Refusal` (`src/http/errors.ts`) from
  anywhere, also inside a transaction: the error handler answers with its
  status and code, and it is not logged. Its message reaches the client, so
  it must not say what the person may not know. Give it a `place`, the
  property of the request it is about, when there is one: the message is
  English, and a page words the code and the place. Read a request body
  with `readBody` and a query string with `readQuery`, each with its schema
  from `packages/shared`; a schema's refusal names its place itself.
- A check and the change it allows go in one `db.transaction(...).immediate()`,
  as in `src/groups/members.ts`, so that a revoke cannot land between them.
- Every email address goes through `normaliseEmail` (`src/email.ts`) before
  it is compared or stored.
- `requireMember` (`src/app.ts`) answers 401 `unauthenticated`, changing
  nothing, to a request whose `X-Hearth-Logged-By` (`LOGGED_BY_HEADER` in
  `packages/shared`) names anyone but the person signed in: the web app's
  queue sends it with each log a device kept, so that a log waits there
  for its own person rather than be kept as whoever signed in since.
- With `HEARTH_AUTH=dev` the server answers only requests addressed to this
  machine (`localhost`, `127.0.0.1`, `::1`) and refuses any that a proxy or
  tunnel passed on. Reach it by one of those names, also in tests.
- A space must keep an owner. Triggers on `space_members` enforce it:
  insert the owner of a new space before anyone else, and expect
  `SQLITE_CONSTRAINT_TRIGGER` when the last owner is removed or demoted.
  A change that could do that goes through `keepingAnOwner`
  (`src/groups/members.ts`), which turns it into 409 `conflict`. A personal
  space answers 409 to every route about members.
- An invitation to a group is two rows: `invitations` (lets the person onto
  the server) and `space_invitations` (what they become in the group).
  `resolveMember` turns the second into membership in the transaction that
  creates the user (`joinInvitedSpaces` in `src/db/people.ts`). Taking back
  an address's last group invitation deletes its `invitations` row too, since
  a group is the only way in the interface offers; a new way to invite
  someone to the server alone must revisit that.
- The only member leaving a group deletes it (`deleteGroup` in
  `src/groups/members.ts`), once `confirm` is its name, trimmed and case for
  case, else 409 `confirm_required`. In the same transaction it deletes
  its metrics with their entries (through `src/numbers/store.ts`, since no
  cascade from the space reaches them), the pending invitations as
  `withdrawInvitation` does, then the `spaces` row, whose cascades take the
  members and their conversations. A new table with
  `space_id` must be emptied there: the test in `routes.test.ts` finds every
  such table from the schema and wants a row of the group in each, but in
  the ones a group never has (`PERSONAL_ONLY`: GitHub Trending's four and `rest_days`).
  `leaderboard_metrics` (migration 20) needs no statement there: its key
  to `space_members` takes a group's places with its members, and the
  test's `beforeEach` writes one in the group and two in the family,
  which stay. A name sent by
  someone leaving a group others are in is 409 `conflict`, never a plain
  leave: an invitee who arrived as an owner would otherwise be handed the
  group the person meant to delete.
- What the deleted apps left was held from migration 11 until Hearth's own
  pages took it in: migration 15 moved Money's into Wealth, 17 each
  personal space's GitHub Trending, and 18 dropped the platform's last
  tables (`held_apps`, `space_apps`, `app_rows`, `app_settings`,
  `app_access`) with a group's GitHub Trending; no code reads them since.
- A migration deletes children before their parents and drops a table only
  once nothing refers to it: `ON DELETE RESTRICT` acts at once, whatever
  `defer_foreign_keys` says, and `foreign_keys = OFF` is ignored inside the
  transaction each migration runs in. `db/apps-deleted.test.ts` runs
  migration 11 over a database of migrations 1 to 10 filled with every kind
  of row, and reads the file after it for the deleted text.
- `secure_delete` (set in `openDatabase` before any migration) overwrites
  what is deleted while it is on, but not what moved inside the file
  before, such as a row's old place after a page split. So when a start has
  just applied migration 11, `afterMigrating` (`src/db/database.ts`) runs
  `VACUUM`, outside any transaction and before the server listens, and
  then empties the log (`wal_checkpoint(TRUNCATE)`).
- `main.ts` only runs `serveHearth` (`src/serve.ts`), which is the whole
  process: the settings checked before the database opens (status 1), the
  migrations and `afterMigrating`, `startServer` (the way out to other
  hosts, the application and the listening socket), the signals, and a
  rejected promise that nothing handled, which it logs on one line
  (`unhandledRejectionLine`) instead of letting Node end the process. On
  SIGTERM or SIGINT it stops within `STOP_LIMIT_MS`, on the clock it was
  given. `src/serve.test.ts` runs `startServer` with a clock that moves only
  when told (`fakeClock`, `src/test-clock.ts`), and starts `main.ts` as a
  whole process through `tsx`.
- The way out to other hosts is `src/outbound.ts`, one per process
  (`RunningServer.outbound`), which `startServer` gives GitHub Trending's
  runs (`src/github/runs.ts`, `createApp`'s `github`); an application made
  without one (`createApp` in tests) gets `NO_WAY_OUT`, which fails every
  request at once. Its header says its rules. A request whose answer
  nothing waits for leaves no rejection unhandled (`fetchFor`).
- `serve()` of `@hono/node-server` replaces the globals `Request` and `Response` with lighter classes of its own, and an answer of Node's fetch is no instance of those. `outbound.ts` once asked the global what a `Response` is, so on a server that listened every request through Node's transport failed with "the transport gave no answer", whatever the host answered; no test saw it, since made-up transports answer with `new Response` of the global of that moment and every end-to-end server answers from the stand-in file. `outbound.ts` knows an answer by `PlatformResponse`, the class kept when the module loads, never by the global: keep it so, and keep `outbound.ts` loaded before anything listens. Do not switch the replacement off instead (`overrideGlobalObjects: false`): Hono's `bodyLimit` makes a `new Request` of the listener's own request, which only the listener's class can read, and every request with a body it has to count then ends in 500. `src/serve.test.ts` holds the fix where it matters, reading a real answer of Node's fetch from a listener on this machine while `startServer` listens, and `outbound.test.ts` with the global replaced. A test of Node's transport that stands for a real server needs an answer of the real `fetch`, not `new Response`.
- The tests of `outbound.ts` give a made-up transport, or a made-up `fetch` that returns real `Response` objects, and a `Clock` that moves only when told (`fakeClock`, `src/test-clock.ts`): keep the rules tested that way, never against a real host, and nothing in them waiting for real time.
- `HEARTH_FETCH_STANDINS` names a file of stand-ins (its format is in
  `packages/server/README.md`) that answer every request of the way out,
  read again at every request: write it whole, as a new file renamed into
  place. `loadConfig` refuses the setting unless `HEARTH_AUTH=dev`, and the
  rules still come first, so a stand-in opens no other host.
- Server tests that need a group mostly insert it with SQL (`family()` in
  `src/test-world.ts`); `src/groups/routes.test.ts` makes groups through
  the routes, and writes Wealth's rows with SQL where a test needs them.
- A person's days follow their own time zone, `users.time_zone`
  (migration 12), UTC's while it is null (`timeZoneOf` in
  `@hearth/shared`). SQLite knows no zones and the server's own zone is
  nobody's: what an instant is for a person comes from `localTime` in
  `src/days.ts`, by Intl in their zone. `PATCH /api/me` keeps a zone as
  sent once the contract has refused anything but a name (an offset such
  as `+08:00`, which Intl takes too) and `knowsTimeZone` has asked the
  server's Intl; it never unsets one. Someone new gets US units when the
  language their browser prefers is `en-US` (`unitsFromAcceptLanguage`).
- A test of one migration applies the migrations up to it
  (`MIGRATIONS.filter(...)`, `upTo(n)`): `migrate(db)` applies every later
  one too, and each new migration would change what it sees.
- A field of the session's user (`leaderboardsHidden`, step 14, as step
  4's four) is a column of `users` with a default, carried by
  `src/db/people.ts` (`UserRow`, `USER_COLUMNS`, `userOf`,
  `createUserWithPersonalSpace`, `updatePreferences`), `userSchema` and
  `preferencesPatchSchema` in `packages/shared`; `app.test.ts` reads the
  session strictly, and every session written by hand in a test needs it
  (`docs/notes/web.md` lists where).
- From migration 20, `space_members.created_at` is the order people joined
  a group in, not always the time: a trigger moves whoever joins a group
  whose leaderboard has places to a millisecond after the latest of them
  was confirmed, when the clock says they joined earlier
  (`docs/notes/numbers.md`).
- A route under `/api/me` that reads or writes numbers (`/api/today`,
  `/api/me/rest-days`) has no `:spaceId`: it finds the person's own space
  with `personalSpaceOf` (`src/db/people.ts`) inside its transaction and
  binds it to every statement, so the rule that each statement names its
  space holds there too, and anything of another space is `404`.
- An answer sent as it is read (`c.body(stream)`, the file of one's
  numbers) has its status and headers out before its last line: a failure
  after them can only cut it off, so the stream errors (Node's server then
  ends the answer unfinished) and is told to `logError`, which `createApp`
  passes to a part of the server that needs it (`registerNumbersRoutes`).
