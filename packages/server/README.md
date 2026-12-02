# @hearth/server

The Hearth server: a small [Hono](https://hono.dev) application on Node that
answers the JSON API under `/api` and serves the built web app for every other
path. It keeps its data in one SQLite file. Each person's own model works in
the chat as their assistant (`src/model`; `docs/chat.md`), as far as a
space's owners allow an assistant there (`src/assistant`). Groups can be
created, and people added to them or invited (see "Groups and members").

It holds no apps: the owner deleted them in December 2026
(`docs/quantified.md`), and migration 11 deleted their data, but for
Money's and GitHub Trending's, which it keeps until their own pages take
them over (see "Database").

## Run it in development

From the repository root:

```sh
HEARTH_AUTH=dev HEARTH_OWNER_EMAIL=you@example.com pnpm --filter @hearth/server dev
```

This starts the server on `http://127.0.0.1:4310` and restarts it when a file
changes. `HEARTH_AUTH=dev` switches sign-in off: every request is treated as
`HEARTH_DEV_USER` (by default the owner). The database is created at
`packages/server/data/hearth.db`, which Git ignores.

Because nobody is asked who they are, a server in this mode answers only
requests addressed to this machine itself: the `Host` header must name
`localhost`, `127.0.0.1` (any `127.x.x.x`) or `::1`. Everything else gets
`403`, pages included, and so does a request that carries a proxy's headers
(`X-Forwarded-For`, `Cf-Connecting-Ip` and the like). Open it as
`http://localhost:5173` or `http://127.0.0.1:4310`, not under another name.

The web app has its own dev server, which passes `/api` on to this one.
`pnpm dev` at the repository root starts both; give it the same two variables.

To see what a person who has not been invited sees, set `HEARTH_DEV_USER` to
another address, for example `HEARTH_DEV_USER=guest@example.com`.

## Run it for real

```sh
# At the repository root: shared, web and server.
pnpm build
HEARTH_CONFIG=/path/to/hearth.json pnpm start
```

`pnpm start` runs `node dist/main.js` in this package. The server listens on
`127.0.0.1` and expects Cloudflare Access (through a tunnel on the same
machine) in front of it. Before it listens it applies the migrations, and
after migration 11 writes the database file anew (see "Database"). It
stops cleanly on
`SIGINT` and `SIGTERM`: it stops listening, lets the open connections
finish, and closes the database, within 5 seconds whatever holds things up.

On a server, `deploy/hearth-deploy.sh` does this for each release: it builds
the framework, tries the result on a spare port against a copy of the
database and then switches systemd's service to it. The script that does
this is the one of the release's own framework commit: the copy installed
on the server hands each run over to it (`docs/self-hosting.md`, step 5).

## Settings

Settings are environment variables. They may also be put in a JSON file named
by `HEARTH_CONFIG`, using the same names as keys; a variable set in the
environment wins over the file. An empty value counts as not set. If anything
is missing or wrong, the server prints what and exits before listening.

A config file written for an earlier release may still hold
`HEARTH_APPS_DIR`, which named the folders of mini-apps a build took in, or
`HEARTH_JOBS`, which switched their jobs on or off. Both are accepted and
their values ignored: Hearth has no apps any more.

| Setting | Default | Meaning |
|---|---|---|
| `HEARTH_CONFIG` | none | Path of a JSON file of settings. Environment only. |
| `HOST` | `127.0.0.1` | Address to listen on. Leave it on loopback unless something on another machine must connect. An IPv6 address may be written with or without brackets (`::1` or `[::1]`). |
| `PORT` | `4310` | Port to listen on. |
| `HEARTH_DB` | `./data/hearth.db` | Path of the SQLite file. Its folder is created if needed. A folder or file created here is readable by the server's own account only. |
| `HEARTH_DATA_DIR` | none | Folder of the `hearth-data` checkout. Stored for a later step; not used yet. |
| `HEARTH_WEB_DIST` | `../web/dist`, from this package | Folder holding the built web app. |
| `HEARTH_AUTH` | `cloudflare-access` | How requests are identified: `cloudflare-access` or `dev`. |
| `HEARTH_CF_TEAM_DOMAIN` | none | Required for `cloudflare-access`. The Access team domain, for example `your-team.cloudflareaccess.com`. |
| `HEARTH_CF_AUDIENCE` | none | Required for `cloudflare-access`. The Application Audience (AUD) tag of the Access application. |
| `HEARTH_OWNER_EMAIL` | none | Required. The owner's email address. This person is let in without an invitation. |
| `HEARTH_DEV_USER` | the owner | The email address every request is treated as when `HEARTH_AUTH=dev`. |
| `HEARTH_GROUP_POLICY` | `owner` | Who may create groups and invite people who are not on the server yet: `owner`, the server's owner alone, or `everyone` on the server. Adding someone who is already on the server to a group is for that group's owners either way. |
| `HEARTH_VERSION` | `dev` | Shown as the running version; the deploy sets it to the short commit hash. |
| `HEARTH_SECRET` | none | The secret, of 32 characters or more, that seals each person's model key in the database (`src/model/settings.ts`, docs/chat.md). A new secret makes every saved key unreadable, and people enter theirs again. Without it a server that checks sign-ins keeps no key; a dev server makes one up that lasts until it stops. |
| `HEARTH_MODEL_STANDIN` | none | For tests: the address of a stand-in model, speaking the protocol each person chose, that answers every chat in place of their own (`src/model/chat.ts`). Only with `HEARTH_AUTH=dev`. |
| `HEARTH_FETCH_STANDINS` | none | For end-to-end tests: the path of a JSON file of stand-in answers for every request the server makes to another host, so that nothing reaches the network (see "The way out to other hosts"). The copies of the server that `pnpm e2e` starts are given one. Refused unless `HEARTH_AUTH=dev`; the server says at start-up that it is on. |

Relative paths are resolved against the working directory, except the default
for `HEARTH_WEB_DIST`. Started through pnpm (`pnpm start`, `pnpm --filter
@hearth/server dev`), the working directory is this package's folder, so the
default database is `packages/server/data/hearth.db`. On a server, give
`HEARTH_DB` an absolute path outside the checkout. `HEARTH_AUTH=dev` is refused unless `HOST` is a loopback
address (`127.0.0.1`, `::1` or `localhost`).

A config file looks like this:

```json
{
  "HEARTH_OWNER_EMAIL": "you@example.com",
  "HEARTH_CF_TEAM_DOMAIN": "your-team.cloudflareaccess.com",
  "HEARTH_CF_AUDIENCE": "0123456789abcdef",
  "HEARTH_DB": "/var/lib/hearth/hearth.db"
}
```

Keep it out of Git and readable only by the account that runs the server: it
may hold `HEARTH_SECRET`.

## Who gets in

The server has no login page. "Who is this request from?" is one function,
`Identify` in `src/auth/identify.ts`, with two implementations:

- `cloudflareAccess` verifies the JWT that Cloudflare Access adds to each
  request (the `Cf-Access-Jwt-Assertion` header, or else the `CF_Authorization`
  cookie) against the team's published keys, checks its issuer, audience and
  expiry, and takes the email address from it. Plain headers that merely state
  an email address are never read.
- `dev` answers with the configured address, unchecked.

An address has one spelling: it is trimmed, lower-cased, and accented letters
are put in composed form (NFC), so the same mailbox is the same person however
the identity provider writes it. An address with a character outside ASCII
that stands for an ASCII one, such as the Kelvin sign (which lower-cases to
"k") or a full-width letter, is not accepted at all: it would otherwise be
taken for someone else's address. `normaliseEmail` in `src/email.ts` is the
one place this is decided.

Then, for the verified address:

- A known user is let in.
- The owner is created on first sight, with a personal space.
- Someone with a row in the `invitations` table is created on first sight, with
  their own personal space, and the row is removed. In the same transaction
  they join every group that invited them (`space_invitations`), with the
  role each invitation names.
- Anyone else gets `403` with the code `not_a_member`.

A request with no valid identity gets `401` with the code `unauthenticated`.
People are invited by adding their address to a group (see "Groups and
members"), which writes both rows. A row in `space_invitations` alone lets
nobody in.

A new user's language comes from the `Accept-Language` header (Chinese if it
ranks Chinese above English, otherwise English), their theme is `system`, and
their name is the part of the address before the `@`. They can change all
three.

## API

The shapes are defined in `@hearth/shared`, which is the contract with the web
app.

| Route | Sign-in | Answer |
|---|---|---|
| `GET /api/health` | no | `{ ok: true, version }` |
| `GET /api/session` | yes | The user; their spaces, each with their role, its members (ID, name and role, no email address), `assistant`, what an assistant may do there (`none`, `view` or `edit`), and `held` where the space holds what the deleted apps left (`money` for anyone in it, `trending` in a personal space); `canCreateGroups` and `canInvitePeople`, from `groupRights` (see "Groups and members"); and the version. For one release it still sends `apps`, always `[]`, and each space's `canAddApps`, always `false`. |
| `PATCH /api/me` | yes | Takes any of `name`, `locale`, `theme`; answers with the updated user. |
| `POST /api/spaces` | yes | Creates a group with the caller as its owner. Takes `{ name }`; answers `201` with the space as the session lists it. |
| `PATCH /api/spaces/:spaceId` | yes | Renames a group: `{ name? }`. Owners only. Answers `204`. |
| `POST /api/spaces/:spaceId/members` | yes | Adds someone by address: `{ email, role? }`. Answers `{ outcome: "added" }` for someone on the server, `{ outcome: "invited" }` for anyone else. Owners only. A `canAddApps` sent by a page from before December 2026 is taken and ignored, for one release. |
| `PATCH /api/spaces/:spaceId/members/:userId` | yes | A member's `role`. Owners only. Answers `204`. `canAddApps` is taken and ignored, as above. |
| `DELETE /api/spaces/:spaceId/members/:userId` | yes | Removes a member: an owner removing anyone, or anyone leaving. Takes an optional `{ confirm }`: when the caller is the group's only member, leaving deletes the group, and `confirm` must be its name (trimmed), else `409` `confirm_required`. Answers `204`. |
| `DELETE /api/spaces/:spaceId/invitations` | yes | Takes back an invitation: `{ email }`. Owners only. Answers `204`. |
| `GET /api/spaces/:spaceId/people` | yes | A group's people: everyone in it with their address, the invitations not taken up yet, and `held`, how many of Money's rows the group holds (0 when none), which deleting the group deletes. Owners only: `403` for a member, `404` for anyone else, `409` for a personal space. |
| `PUT /api/spaces/:spaceId/assistant` | yes | What an assistant may do in the space: `{ level }`, `none` (off, where every space starts), `view` (read only) or `edit` (read and change). Owners only, a personal space's owner included: `404` outside the space, `403` for a member. Answers `204`. |
| `GET /api/me/model` | yes | The caller's own model: `{ protocol, baseUrl, model, hasKey }`, or `null`. The key never leaves the server. |
| `PUT /api/me/model` | yes | Saves the caller's model: `{ protocol, baseUrl, model, apiKey? }`; without `apiKey` the saved key is kept. Answers like the `GET`. |
| `DELETE /api/me/model` | yes | Forgets the caller's model and key. Answers `204`. |
| `GET /api/spaces/:spaceId/chats` | yes | `{ chats }`: the caller's own conversations with their model in the space, the one used last first, each `{ id, title, createdAt, updatedAt }`. Nobody else's, in a group too. |
| `GET /api/spaces/:spaceId/chats/:chatId` | yes | `{ chat, entries }`: one conversation of the caller's, whole, its entries in order (`ChatEntry` in `@hearth/shared`). `404` for anyone else's, or one of another space, as for one that is not there. |
| `DELETE /api/spaces/:spaceId/chats/:chatId` | yes | Deletes one conversation of the caller's. Answers `204`. |
| `POST /api/chat` | yes | `{ spaceId, chatId?, message }`: the caller's new message to their own model, in a conversation of theirs in the space, or in a new one without `chatId`. The server keeps the conversation and gives the model what was said before, with no tools (`docs/chat.md`); where the space's owners have not switched the assistant on, the stream ends with the error `assistant_off`. Answered as a stream of server-sent events (`ChatEvent` in `@hearth/shared`), the first `{ type: "chat", chatId, title }` for a new conversation. Before it: `404` for a space or conversation that is not the caller's, `409` while that conversation is answering already, when it holds 500 entries, or, for a new one, when the caller has 500 conversations in the space. |

Every failure has the shape `{ error: { code, message } }`. The message is
English text for logs and network traces; the web app chooses what to show
from the code. Unknown routes under `/api` answer `404` with `not_found`. An
unexpected failure answers `500` with `internal` and no detail; the detail goes
to the server's log. `forbidden` (403) is for a member who may not do this,
and `conflict` (409) for a request that cannot be carried out as things
stand.

## The way out to other hosts

`src/outbound.ts` is how the server reaches a host outside: one per
process, made when it starts, and used by nothing until GitHub Trending's
searches come back (`docs/quantified.md`, step 8). Every request meets the
same rules, then waits for its host's turn, then goes out through one
transport:

- GET only, to `https` on the default port, without a user name or
  password, to `api.github.com`, Hearth's one host. Anything else is
  refused before it is sent.
- It sends `User-Agent: Hearth`. Nothing of anyone's goes out: no cookie,
  no sign-in, and no cookie is kept.
- Redirects are followed up to 3 times while they stay on https and the
  same host; any other is refused.
- An answer must be whole within 20 seconds, its body included, and its
  body may hold 2 MiB, counted after decompression; past that the
  download stops.
- Requests to one host start at least 6.5 seconds apart across the whole
  server, the next request of a redirect too: at most 10 a minute,
  GitHub's limit for searches without a token.
- The answer comes whole: its address, status, headers (without
  `set-cookie`) and text. A status that is not 2xx is an answer. When there
  is none, the request fails with a `FetchError` whose code says why:
  `refused`, `timeout`, `too_large`, `network` or `stopped`.

On a server the transport is Node's own `fetch`, which follows no redirect
itself. With `HEARTH_FETCH_STANDINS` nothing leaves the server: the file
it names is a JSON list of answers, read again at every request, so that a
test changes them by writing the file (whole: rename a new file into
place).

```json
[
  { "url": "https://api.github.com/search/repositories", "query": { "q": "language:rust" },
    "status": 403, "body": { "message": "API rate limit exceeded" } },
  { "url": "https://api.github.com/search/repositories", "body": { "items": [] } },
  { "url": "https://api.github.com/rate_limit", "error": "network" }
]
```

The first entry whose `url` is the request's address without its query,
and each of whose `query` texts is part of that parameter of the request,
answers with its `status` (200 when left out), `headers` and `body` (sent
as is when it is text, as JSON otherwise), or fails at once with its
`error`, `network` or `timeout`. A request no entry answers fails as
`network`, and so does every request while the file is missing or is not
such a list, with a message that says which. Stand-ins answer at once and
are not paced; the rules still come first, so a stand-in opens no other
host.

**Outgoing connections.** The server reaches out to two kinds of host
today: Cloudflare Access, for the keys that sign its identity header
(`https://<team domain>/cdn-cgi/access/certs`), and each person's own
model, at the address they saved, when they use the chat; with
`HEARTH_MODEL_STANDIN` the second goes to a stand-in. `api.github.com`
joins them with GitHub Trending's page, answered from a file with
`HEARTH_FETCH_STANDINS`. `docs/self-hosting.md` lists the connections of a
whole server, the deploy's included.

## Groups and members

The code is in `src/groups`.

**Who may create a group, and who may invite** someone who is not on the
server yet, is `groupRights` in `src/groups/policy.ts`: the server's owner
alone, unless `HEARTH_GROUP_POLICY=everyone` opens both to everyone on the
server. The session says what it answers, and the routes ask it again. A
refusal is `403`.

**Managing a group** (`src/groups/members.ts`) is for its owners, and a
group may have several. Any owner may rename it, add people, change their
role, remove them (other owners too) and take invitations back. Anyone may
leave. Each check and its change are one immediate transaction.

- `404` for someone who is not in the space, `403` for a plain member,
  `409` for a personal space, which nobody joins, leaves or renames.
- Adding an address: someone on the server becomes a member at once;
  anyone else is invited (a row in `invitations` and one in
  `space_invitations`), if `groupRights` allows, and joins when they first
  arrive. `409` for someone already in the group or already invited, `400`
  for an address Hearth does not accept. Addresses go through
  `normaliseEmail`.
- A group keeps at least one owner: the database refuses to remove or
  demote the last one, and that is answered with `409`.
- Its only member may leave, which deletes the group for good
  (`deleteGroup`): what it holds of Money's and GitHub Trending's (see
  "Database"), everyone's conversations there, and its pending invitations
  (an address whose last invitation that was is no longer let onto the
  server).
  The request must carry `{ confirm }`, the group's name, trimmed and case
  for case; without it, or with another text, `409` `confirm_required`, and
  nothing changes. `400` for a body that is not that shape. Someone leaving
  who sends a name while anyone else is in the group (someone joined since
  they were told leaving deletes it) gets `409` `conflict`, and nothing
  changes: a deletion they confirmed never becomes a plain leave.
- The session tells a group's owners how many invitations it has pending
  (`pendingInvitations`); members and personal spaces get none.
- Removing someone deletes their conversations there (the database
  cascades).
- Taking back an address's last invitation to a group also takes back its
  invitation to the server.

**A group's people** (`GET /api/spaces/:spaceId/people`, `listPeople`)
are for its owners: everyone with their address, the invitations, and
`held`, how many of Money's rows the group holds, which the dialog that
deletes the group names. The session tells everyone in a space that it
holds what the deleted apps left (`held`, see "API"), since a member cannot
read this route.

## Web app files

Every `GET` outside `/api` is answered from `HEARTH_WEB_DIST`:

- A file under `/assets/` (where Vite puts files with a content hash in their
  name) may be kept by browsers for a year. If it does not exist the answer is
  `404`.
- Pictures and fonts elsewhere are kept for an hour.
- Everything else (`index.html`, `sw.js`, the web manifest, any script or
  style sheet without a hash) is sent with `Cache-Control: no-cache`, so the
  browser asks every time and usually gets a short `304`.
- Any other path gets `index.html`, so client-side routes survive a reload.
- Hidden files, and anything outside the folder, are never served.

If the folder or its `index.html` is missing, `/` and every other page answer
`503` with a short text saying so, in both languages; the API keeps working.
The folder is looked at on each request, so building the web app later needs
no restart. Files are not compressed here; Cloudflare
does that.

## Protections

- Every response carries a Content-Security-Policy that allows scripts, fonts,
  images and connections from the server itself only, forbids inline scripts
  and forbids framing, together with `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`. Inline styles
  are allowed, because interface libraries set them at run time. If a
  Cloudflare feature injects scripts into pages (Rocket Loader, email address
  obfuscation, Web Analytics), this policy blocks them: switch those off for
  the site.
- A request under `/api` that is not a `GET` or `HEAD` is refused with `403`
  if its `Origin` header names a different host from its `Host` header. The
  proxy in front must therefore pass the original `Host` on, as a Cloudflare
  tunnel does by default. With `HEARTH_AUTH=dev`, origins on the same machine
  at another port are also accepted, so the web dev server works however it
  proxies.
- With `HEARTH_AUTH=dev`, every request must be addressed to a loopback name
  and must not have passed through a proxy; see "Run it in development".
  Listening on loopback alone would not stop a web page that points its own
  host name at `127.0.0.1` (DNS rebinding), nor a tunnel on the same machine.
- Answers under `/api` are sent with `Cache-Control: no-store`.
- Request bodies over 64 KB are refused.

## Database

SQLite through `better-sqlite3`, in WAL mode with foreign keys on. The schema
is a list of numbered migrations in `src/db/migrations.ts`; the ones that have
run are recorded in the `migrations` table and the rest are applied at
start-up, each in its own transaction. Add a new migration with the next
number; never change one that has shipped. The server refuses to start on a
database that a newer build has migrated.

Tables so far, from migration 1: `users`, `spaces`, `space_members`,
`invitations`. Migration 2 added the tables of the mini-app contract, of
which `space_invitations` stays; migration 4 added `spaces.assistant`
(`none`, `view` or `edit`; every space starts at `none`), which only the
level's route writes; migration 5 `user_models` (each person's own model,
the key sealed); migration 8 `chats` and `chat_entries`: each person's
conversations with their model in a space, theirs alone, which go when
they leave it. The tables of apps that migrations 2 to 10 added went with
the apps in migration 11 (`apps-deleted`), in one transaction: every app's
data and installs but Money's and GitHub Trending's, the made apps and
their versions, the app center's listings, the jobs, each person's
switches and pins, the chat's requests to delete rows and its entries
about apps, and the right to add apps (`can_add_apps`). Money's and GitHub
Trending's installs are listed in `held_apps`, and their rows, settings,
exceptions and installs stay untouched in `app_rows`, `app_settings`,
`app_access` and `space_apps` until migrations 15 and 17 move them to
Hearth's own tables and 18 drops these five (`docs/quantified.md`, "Held
until moved"). Until then only `src/db/migrations.ts` and
`src/groups/members.ts` name them, which `src/db/held-boundary.test.ts`
checks in the source.

The routes for groups write `spaces`, `space_members`, `invitations` and
`space_invitations`, and deleting a group deletes its held rows, settings
and installs before its space. SQL for `user_models` is in
`src/model/settings.ts`, and for `chats` and `chat_entries` in
`src/model/chats.ts`.

The database overwrites what is deleted (`secure_delete`, on before the
first migration). When a start has just applied migration 11, the server
also writes the file anew from what is live (`VACUUM`, before it listens)
and empties its log, so that nothing of the deleted apps' data stays in
the file; that needs free disk of up to twice the database's size. Any
start that applied a migration empties the log.

Rules the database keeps by itself:

- A space keeps at least one owner. Three triggers on `space_members` refuse
  a first member who is not an owner, and refuse to remove or demote the last
  owner. They fail with `SQLITE_CONSTRAINT_TRIGGER` (tested as SQL in
  `src/db/core-schema.test.ts`).
- `app_rows` and `app_settings` refer to `space_apps` with `ON DELETE
  RESTRICT`: a group's held rows and settings are deleted first, on
  purpose, then its `space_apps` rows (`deleteGroup`, tried with held rows
  in `src/groups/routes.test.ts`).

Back the database up with SQLite's own backup command, not by copying the
file while the server runs.

The file holds everyone's data. When the server creates it, the file is
readable and writable by the server's account only (mode 600), in a folder
only that account can enter (700) if the server created the folder too.
SQLite gives the `-wal` and `-shm` files beside it the same permissions. A
file or folder that already exists is left as it is.

## Commands

```sh
pnpm --filter @hearth/server dev        # run from source, restarting on change
pnpm --filter @hearth/server typecheck
pnpm --filter @hearth/server test
pnpm --filter @hearth/server build      # writes dist/main.js
pnpm --filter @hearth/server start      # runs dist/main.js
```

The tests need no network and no settings: they use in-memory databases,
temporary folders, and a key pair generated on the spot for the Cloudflare
Access verifier.
