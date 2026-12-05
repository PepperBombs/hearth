# @hearth/server

The Hearth server: a small [Hono](https://hono.dev) application on Node that
answers the JSON API under `/api` and serves the built web app for every other
path, with its data in one SQLite file. The rules it keeps are in
`docs/architecture.md`, the chat in `docs/chat.md`.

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
machine) in front of it. Before it listens it applies the migrations (see
"Database"). It stops cleanly on `SIGINT` and `SIGTERM`: it stops
listening, lets the open connections finish, and closes the database,
within 5 seconds whatever holds things up. On a server,
`deploy/hearth-deploy.sh` builds, tries and starts each release
(`docs/self-hosting.md`).

## Settings

Settings are environment variables. They may also be put in a JSON file named
by `HEARTH_CONFIG`, using the same names as keys; a variable set in the
environment wins over the file. An empty value counts as not set. If anything
is missing or wrong, the server prints what and exits before listening. A key
in the file that is not a setting is wrong too, but `HEARTH_APPS_DIR` and
`HEARTH_JOBS`, settings of earlier releases, are accepted and ignored.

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

A request with no valid identity gets `401` with the code `unauthenticated`,
and so does one, changing nothing, whose `X-Hearth-Logged-By` header
(`LOGGED_BY_HEADER` in `@hearth/shared`) names anyone but the user let in:
the web app sends it with each log a device kept and sends later, so that a
log waits on the device for its own person rather than be kept as whoever
signed in there since (`docs/architecture.md`, "Signing in, and what a
device keeps"). People are invited by adding their address to a group,
which writes both rows (`docs/architecture.md`, "Groups, people and
access"). A row in `space_invitations` alone lets nobody in.

A new user's language comes from the `Accept-Language` header (Chinese if it
ranks Chinese above English, otherwise English), their theme is `system`, and
their name is the part of the address before the `@`. Their units are US
(pounds and miles) if the language their browser prefers is `en-US`, else
metric; they have no time zone until the web app sets it from their browser,
and their days are UTC's until then; and no currency of their own, so their
totals of money are in yuan in Chinese and dollars in English until they
choose (`docs/quantified.md`, "Days, weeks and units"). They can change all
of it.

## API

The shapes are defined in `@hearth/shared`, which is the contract with the web
app.

| Route | Sign-in | Answer |
|---|---|---|
| `GET /api/health` | no | `{ ok: true, version }` |
| `GET /api/session` | yes | The user, with their `timeZone` (an IANA name, or `null` until set), `units` (`metric` or `us`), `jin`, `currency` (`USD`, `CNY` or `null`) and `leaderboardsHidden`; their spaces, each with their role, its members (ID, name and role, no email address), `assistant`, what an assistant may do there (`none`, `view` or `edit`), and for a group's owners how many invitations it has pending (`pendingInvitations`); `canCreateGroups` and `canInvitePeople`, from `groupRights` (`docs/architecture.md`); and the version. |
| `PATCH /api/me` | yes | Takes any of `name`, `locale`, `theme`, `timeZone`, `units`, `jin`, `currency` and `leaderboardsHidden`; answers with the updated user. A time zone is the name of one, kept as sent, and `400` unless the server's own `Intl` knows it; a zone or a currency is changed, never unset. `leaderboardsHidden: true` is "Hide me from every leaderboard": nobody else is given any place of the caller's, at once, and the places are kept until `false` shows them again. |
| `POST /api/spaces` | yes | Creates a group with the caller as its owner. Takes `{ name }`; answers `201` with the space as the session lists it. |
| `PATCH /api/spaces/:spaceId` | yes | Renames a group: `{ name? }`. Owners only. Answers `204`. |
| `POST /api/spaces/:spaceId/members` | yes | Adds someone by address: `{ email, role? }`. Answers `{ outcome: "added" }` for someone on the server, `{ outcome: "invited" }` for anyone else, if `groupRights` allows (else `403`). Owners only. `409` for someone already in the group or invited, `400` for an address Hearth does not accept. |
| `PATCH /api/spaces/:spaceId/members/:userId` | yes | A member's `role`. Owners only. Answers `204`. |
| `DELETE /api/spaces/:spaceId/members/:userId` | yes | Removes a member, whose conversations there and places on the group's leaderboard go too: an owner removing anyone, or anyone leaving. Takes an optional `{ confirm, deleteMyEntries }`: someone leaving with `deleteMyEntries` takes the entries they logged in the group's Wealth along (an owner removing someone cannot), and without it those stay, shown as a former member's; when the caller is the group's only member, leaving deletes the group with everything in it, and `confirm` must be its name (trimmed, case for case), else `409` `confirm_required`; a name sent while anyone else is in the group is `409` `conflict`, and nothing changes. Answers `204`. |
| `DELETE /api/spaces/:spaceId/invitations` | yes | Takes back an invitation: `{ email }`. Owners only. Answers `204`. |
| `GET /api/spaces/:spaceId/people` | yes | A group's people: everyone in it with their address, the invitations not taken up yet, and `metrics`, how many metrics the group holds (0 when none), which deleting the group deletes with their history. Owners only. |
| `GET /api/spaces/:spaceId/my-entries` | yes | `{ count }`: how many entries the caller logged in a group, which leaving with `deleteMyEntries` deletes. `409` for a personal space, `404` outside the space. |
| `PUT /api/spaces/:spaceId/assistant` | yes | What an assistant may do in the space: `{ level }`, `none` (off, where every space starts), `view` (read only) or `edit` (read and change). Owners only, a personal space's owner included: `404` outside the space, `403` for a member. Answers `204`. |
| `GET /api/me/model` | yes | The caller's own model: `{ protocol, baseUrl, model, hasKey }`, or `null`. The key never leaves the server. |
| `PUT /api/me/model` | yes | Saves the caller's model: `{ protocol, baseUrl, model, apiKey? }`; without `apiKey` the saved key is kept. Answers like the `GET`. |
| `DELETE /api/me/model` | yes | Forgets the caller's model and key. Answers `204`. |
| `GET /api/spaces/:spaceId/chats` | yes | `{ chats }`: the caller's own conversations with their model in the space, the one used last first, each `{ id, title, createdAt, updatedAt }`. Nobody else's, in a group too. |
| `GET /api/spaces/:spaceId/chats/:chatId` | yes | `{ chat, entries }`: one conversation of the caller's, whole, its entries in order (`ChatEntry` in `@hearth/shared`). `404` for anyone else's, or one of another space, as for one that is not there. |
| `DELETE /api/spaces/:spaceId/chats/:chatId` | yes | Deletes one conversation of the caller's. Answers `204`. |
| `POST /api/chat` | yes | `{ spaceId, chatId?, message }`: the caller's new message to their own model, in a conversation of theirs in the space, or in a new one without `chatId`. The server keeps the conversation and gives the model what was said before, today's date and time in the caller's own time zone, the space's metrics without any value, and the tools for numbers the space's level allows (`src/model/tools.ts`, `docs/chat.md`): `read_numbers` at `view`, and `log`, `change_entry` and `define_metric` too at `edit`. A tool acts as the caller, by the rules of the routes below; an entry it logs has the source `chat`. Where the space's owners have not switched the assistant on, the stream ends with the error `assistant_off`. Answered as a stream of server-sent events (`ChatEvent` in `@hearth/shared`), the first `{ type: "chat", chatId, title }` for a new conversation; what the model did with numbers is `{ type: "action", action, ... }` (`NUMBER_ACTIONS`), kept with the conversation as what it said is. Before it: `404` for a space or conversation that is not the caller's, `409` while that conversation is answering already, when it holds 500 entries, or, for a new one, when the caller has 500 conversations in the space. |
| `GET /api/spaces/:spaceId/metrics` | yes | `{ metrics }`: the space's metrics the caller sees (`SEEN`, `src/numbers/seen.ts`), archived ones too, in their order: each `{ id, kind, name, unit, daily, better, target, targetPer, color, model, position, archivedAt, createdAt, updatedAt, currency, account, seenBy, loggers, people }`. `404` outside the space. |
| `POST /api/spaces/:spaceId/metrics` | yes | A metric in the caller's own space, or an account, Spending or Income in a group's by its owners: `{ kind, name?, unit?, daily?, better?, target?, targetPer?, color?, model?, currency?, account?, seenBy?, loggers?, people? }`, where `unit` and `daily` are for `own` alone, which also needs a `name`; an account (`balance`) needs a `name` and its `currency`, and takes its `account` type (Spending and Income take neither: each entry keeps its own currency); in a group, who sees it (`members`, `owners` or `listed`), who logs it (`members` or `owners`) and the members named on it (`{ userId, mayLog }`, never an owner). Answers `201` with `{ id }`. A group keeps Wealth's kinds alone (`400` at `kind`); a member of a group gets `403`; `409` when the space holds 100 metrics. |
| `PATCH /api/spaces/:spaceId/metrics/:metricId` | yes | Any of `name` (null: the kind's, never for `own` or an account), `target` (null: none), `targetPer`, `better`, `color`, `model`, `position`, `archived`, and an account's `account` type and, in a group, `seenBy`, `loggers` and `people`; never its kind, currency or how its day adds up. Archiving a metric takes it off every leaderboard, and opening it again does not put it back. Answers with the metric. The caller in their own space, a group's owners in a group (`403` for a member). |
| `DELETE /api/spaces/:spaceId/metrics/:metricId` | yes | The metric with its whole history, and its places on leaderboards: `{ confirm }` is its name, trimmed and case for case, or its kind when it has no name of its own, else `409` `confirm_required`. Who may, as for a change. Answers `204`. |
| `POST /api/spaces/:spaceId/metrics/:metricId/entries` | yes | A value logged by hand: `{ key, day, at?, value, currency?, tag?, note? }`, where `currency` (`USD` or `CNY`) is for Spending and Income alone, the caller's own (`currencyOf`) when left out, and `tag` is a category (one of Money's keys, `SPENDING_CATEGORIES` and `INCOME_CATEGORIES` in `@hearth/shared`, or any text). Answers `201` with the entry; the same `key` again `200` with the entry kept, unchanged; a `key` someone else used `409`. `400` for a day more than one day after the writer's today in their zone, a value outside its kind's range (`KINDS` in `@hearth/shared`), and a `currency` for any other kind; `403` for a group's metric the caller sees but may not log. |
| `GET /api/spaces/:spaceId/metrics/:metricId/entries` | yes | `?from=&to=`, both optional days: `{ entries }`, at most 1000, the newest first, each `{ id, metricId, day, at, value, currency, tag, note, source, createdBy, createdAt, updatedAt }`. |
| `PATCH /api/spaces/:spaceId/entries/:entryId` | yes | Any of `day`, `at`, `value`, `tag` and `note` (null takes away the last three), checked as a new entry is; answers with the entry. Its writer, or an owner of a group; anyone else's entry is `404`. `DELETE` on the same address deletes it, answering `204`. |
| `GET /api/spaces/:spaceId/wealth` | yes | `?range=` (`3m`, `1y`, the default, or `all`): the accounts the caller sees with today's balances, assets, debts and net worth in each currency and ≈ in the caller's own at the space's rate, the line over `range`, the rate, for the space's owners what moving Money's data did (`notices`), and the `month` of the caller's today: each open Spending and Income they see with its total, its categories, and Spending's budgets and what was spent outside them, in each currency and summed (`src/wealth/month.ts`). A person in their own space, a group's owners and whoever sees one of its accounts, Spending or Income; `404` for anyone else. |
| `PUT /api/spaces/:spaceId/metrics/:metricId/budgets/:category` | yes | `{ amount, currency }`: the most to spend on a category of a Spending each month, whole cents or fen, in place of the budget it had. Whoever may change the metric (`403` for a group's member, `404` for one the caller does not see); `400` for a metric that is not Spending (at `kind`) or a category of no 1 to 40 characters (at `category`). `DELETE` on the same address takes it away. Both answer `204`. |
| `GET /api/spaces/:spaceId/balances` | yes | `?day=`: what each account the caller sees held at the end of that day, for "Update balances". |
| `POST /api/spaces/:spaceId/balances` | yes | "Update balances": `{ day, balances: [{ metricId, value, key }] }`, one entry per account, all or none; each account one the caller may log (`403`, `404` for one they do not see), the day at most one day after their today. `201`, or `200` when every key was kept already. |
| `PUT /api/spaces/:spaceId/rate` | yes | `{ cnyPerUsd }`: yuan to a dollar, 0.01 to 1000, or `null` for none. Owners only. Answers `204`. |
| `DELETE /api/spaces/:spaceId/wealth/notices` | yes | Closes what moving Money's data said, for every owner. Owners only. Answers `204`. |
| `GET /api/spaces/:spaceId/metrics/:metricId/days` | yes | `?from=&to=&by=` (`day`, the default, `week` or `month`): `{ by, from, to, periods, summary, streak }`, each period with a value `{ start, value, mean, days, met, daysMet }`, by `src/numbers/series.ts`; `summary`, the days read added up whole, `{ average, days, daysMet }` (a metric's "Average" and "On target"); `streak`, `{ per, current, best }`, counted over the metric's whole history up to the caller's today, whatever the days read, skipping the caller's rest days (`src/numbers/streaks.ts`). Weeks from Monday and months are read whole; at most 3,700 periods (`400` at `from`). |
| `GET /api/today` | yes | Today in one answer (`src/numbers/today.ts`), in the caller's own zone and their own space alone: `{ today, spaceId, tiles, notLogged, wealth, thisWeek }`. A tile for each open metric but Wealth's kinds, `{ metric, value, days, period, last, streak }`: today's value or `null`, the last seven days, the current period of its target, the value logged last and the streak; `notLogged`, the IDs of the tiles with nothing today; `wealth`, `{ accounts, rate, worth, line }`, their own net worth ≈ in their currency with its line over three months, as Wealth's page gives it; `thisWeek`, at most three lines, a tile's daily mean against last week's (`average`) and its days on a target per day (`onTarget`). |
| `GET /api/me/rest-days` | yes | `{ restDays }`: the caller's own runs of rest days, the latest first, each `{ id, from, to, metricId, reason }` and `createdAt`; `metricId` `null` for every metric, `reason` `ill`, `travel` or `null`. |
| `POST /api/me/rest-days` | yes | `{ from, to, metricId?, reason? }`: days the caller rests, both included, before or after today, kept in their own space, for one metric of it or every one. Answers `201` with the run. `400` at `to` for a last day before the first or more than 366 days; `404` for a metric that is not of their own space, a group's among them; `409` when they keep 50 runs already. |
| `DELETE /api/me/rest-days/:restDayId` | yes | Deletes one run of the caller's own. Answers `204`; `404` for anyone else's, as for one that is not there. |
| `GET /api/me/numbers.csv` | yes | "Download my numbers": every entry of the caller's own space as one CSV file, `hearth-numbers-<their today>.csv` (`src/numbers/your-data.ts`): UTF-8 with a byte order mark, lines ended `\r\n`, fields quoted as RFC 4180 says, and a `'` before a name, label, category or note that starts with `=`, `+`, `-` or `@` (or a tab or carriage return), so that no spreadsheet runs it as a formula; the columns of `NUMBERS_CSV_COLUMNS` in `@hearth/shared`, in English in every language; one line an entry, archived metrics' and Wealth's among them, the oldest day first, each value in its kind's stored unit and money in its currency's own (`12.50`, `USD`). Sent as it is read, chunked, a page of 1000 entries at a time when it is asked for, each page its own transaction; a page that cannot be read cuts the connection off, never ending the file as if whole. |
| `DELETE /api/me/numbers` | yes | "Delete all my numbers": `{ confirm: true }`, else `409` `confirm_required` at `confirm`, and nothing changes. In one transaction, every metric of the caller's own space, archived ones and Wealth's among them, with its entries, budgets, rest days and places on leaderboards; every run of their rest days; and Wealth's notices of Money's move there. Not what they logged in a group's Wealth, which stays with the group, nor the space's rate, GitHub Trending, their preferences or conversations. Then a checkpoint writes the overwritten pages (`secure_delete`) back into the database's file and empties its log; one that fails, or that another reader of the database keeps from finishing, is logged. Answers `204`. |
| `GET /api/me/leaderboards` | yes | `{ groups }`: the caller's own places on the leaderboards of their groups (`src/numbers/leaderboard.ts`), for the groups they put something on, the oldest group first: each `{ spaceId, name, places, heldBack }`, a place `{ kind, metricId, name, today, heldBack }` with the metric's own name (`null`: its kind's), "Count today as I log it" and the members who joined after it was last confirmed (`{ id, name }`), and the group's `heldBack` everyone held back from at least one. |
| `GET /api/spaces/:groupId/leaderboard` | yes | A group's leaderboard for one of its members: `?period=` `this_week` (the default), `last_week` or `this_month`, by the caller's own today, weeks from Monday (`400` at `period` for any other). `{ period, from, to, cards, places, heldBack, members }`: a card for each kind someone put on it that the caller sees, in the order of `LEADERBOARD_KINDS` (`@hearth/shared`), each line `{ userId, name, total, days, withToday, rank, shown }` with the total in the kind's stored unit, the highest first; the caller's own lines carry their `metricId`, and `shown` says who sees a line: `all`, `hidden` (the caller's own while they are hidden) or `yours` (their first open metric of a kind they did not put on, beside someone else's place, for them alone). A day counts once it is over for everyone on the card as the caller sees it, or, with a person's tick, their own days up to their today; a rank is among the lines everyone sees that counted something, ties sharing one. `places` and `heldBack` are the caller's own there, as above, and `members` the group's other members now, whom the dialog names. Never anyone else's metric, entry, day or source. `404` for a personal space, as for a group the caller is not in, the server's owner included. |
| `PUT /api/spaces/:groupId/leaderboard/:metricId` | yes | `{ today, members }`: puts an open metric of the caller's own space on the group's leaderboard, shown to the group's other members, whose IDs `members` names as the dialog showed them: `409` at `members` when they are not exactly those now, and nothing is shown. On a metric already there it changes "Count today as I log it" alone, whoever is named, and who sees the place stays. `404` for a metric that is not of the caller's own space; `400` at `kind` for a kind that goes on none, at `archived` for an archived metric; `409` at `kind` while another of the caller's metrics of that kind is on it. Answers `204`. |
| `DELETE /api/spaces/:groupId/leaderboard/:metricId` | yes | "Stop showing": takes the caller's place off. `404` when it is not on that leaderboard, anyone else's included. Answers `204`. |
| `POST /api/spaces/:groupId/leaderboard/confirm` | yes | "Show {names}": `{ members }`, the IDs of those named. Every place of the caller's there is shown to everyone now in the group. `409` at `members` when someone named is not one of the group's other members now, or someone held back is not named. Answers `204`, also when nobody was held back. |
| `GET /api/spaces/:spaceId/github` | yes | GitHub Trending in the caller's own space (`src/github`): `{ on, off, languages, range, hideDescriptions, lists, hidden, run }`, the lists of the last good run of every language and of each one followed, without what the caller hid, and where the runs stand (`running`, `done` of `total` searches, `startedAt`, `updatedAt` when the lists were last replaced whole, `failedAt` when the last run failed or was cut off, and `due`: a look should ask for a run). Every GitHub route is `404` for a group, as for a space the caller is not in. |
| `POST /api/spaces/:spaceId/github/run` | yes | A look asks for a run: `202` `{ started: true }` when none goes on and the last started an hour ago or more (or was cut off), else `200` `{ started: false }`; `{ now: true }` is Refresh now, `409` at `now` within 10 minutes of the last start or while one goes on. `409` at `on` while turned off. The run goes on after the answer, through the way out below. |
| `PUT /api/spaces/:spaceId/github` | yes | `{ on, languages }`: turns it on or off with the languages followed, Trending's ten keys, each once; turned off, its Hide list, languages and ranges are kept. Answers as the `GET`. |
| `PUT /api/spaces/:spaceId/github/hidden/:githubId` | yes | `{ fullName }`, an owner/name GitHub could have given: hides the repository from every list. `409` at `hidden` when the Hide list holds 1000, at `on` before it was first turned on. `DELETE` on the same address shows it again. Both answer `204`. |
| `PATCH /api/spaces/:spaceId/github/me` | yes | `{ range?, hideDescriptions? }`, the caller's own. `409` at `on` before it was first turned on. Answers `204`. |

A route about a group answers `404` to someone not in the space, `403` to a
plain member where it is for owners, and `409` for a personal space, which
nobody joins, leaves or renames; and `409` to a change that would leave a
group without an owner. A route of numbers answers `404` for a metric the
caller does not see whole, and for anyone else's entry, as for one that is
not there. Values travel in their kind's stored unit (minutes, kilograms,
kilometres, cents...), which the web app converts for the reader.

Every failure has the shape `{ error: { code, message, place? } }`. The
message is English text for logs and network traces; the web app chooses
what to show from the code and, where the refusal is about one property of
the request, its `place` (such as `day` or `value`). Unknown routes under `/api` answer `404` with `not_found`. An
unexpected failure answers `500` with `internal` and no detail; the detail goes
to the server's log. `forbidden` (403) is for a member who may not do this,
and `conflict` (409) for a request that cannot be carried out as things
stand.

## The way out to other hosts

`src/outbound.ts` is how the server reaches a host outside: GET requests to
`https://api.github.com` alone, with nothing of anyone's, paced and limited
as its header says. GitHub Trending's runs (`src/github/runs.ts`) are its
only use: started when someone looks, never on a schedule and never at
start-up.

With `HEARTH_FETCH_STANDINS` nothing leaves the server: the file it names
is a JSON list of answers, read again at every request, so that a test
changes them by writing the file (whole: rename a new file into place).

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

The tables: `users`, with each person's own `time_zone`, `units`, `jin`
and `currency` (migration 12) and `leaderboards_hidden` (migration 20); `spaces`, with `assistant`, what an assistant may do
there (`none`, `view` or `edit`); `space_members`, `invitations` and
`space_invitations` (`docs/architecture.md`, "Groups, people and access");
`user_models`, each person's own model with the key sealed, whose SQL is in
`src/model/settings.ts`; and `chats` and `chat_entries`, each person's
conversations with their model in a space, whose SQL is in
`src/model/chats.ts`; `metrics` and `entries` (migration 13), the numbers
of each person's own space and, of Wealth's kinds alone, a group's: one
entry per log, added up when read, with `metric_people`, `budgets` and
`moves` and a space's rate, `spaces.cny_per_usd` (migration 14), whose SQL
is in `src/numbers` alone (`docs/quantified.md`, "Data model");
`github_spaces`, `github_repos`, `github_hidden` and `github_prefs`
(migration 16), GitHub Trending in a person's own space, whose SQL is in
`src/github/store.ts` alone; `rest_days` (migration 19), the runs of
days a person's streaks skip, in their own space, whose SQL is in
`src/numbers/store.ts`; and `leaderboard_metrics` (migration 20), a
person's own metric on a group's leaderboard, read live and never copied,
whose SQL is in `src/numbers/leaderboard.ts` and, for who sees it,
`src/numbers/seen.ts`. What the deleted apps left was moved by
migrations 15 (Money's, into Wealth) and 17 (each personal space's GitHub
Trending), and migration 18 dropped the platform's last tables with a
group's GitHub Trending.

The database overwrites what is deleted (`secure_delete`, on before the
first migration). A start that has just applied migration 11 also writes
the file anew from what is live (`VACUUM`, before it listens), which needs
free disk of up to twice the database's size; any start that applied a
migration empties the log.

Rules the database keeps by itself:

- A space keeps at least one owner. Three triggers on `space_members` refuse
  a first member who is not an owner, and refuse to remove or demote the last
  owner. They fail with `SQLITE_CONSTRAINT_TRIGGER` (tested as SQL in
  `src/db/core-schema.test.ts`).
- GitHub Trending is in a person's own space alone: a trigger refuses a
  `github_spaces` row of a group, and another moving one to another space;
  its lists, Hide list and ranges go with it (tested as SQL in
  `src/db/numbers-schema.test.ts`).
- Rest days are in their person's own space alone: a trigger refuses a
  `rest_days` row of a group or of anyone else's space
  (`rest_days_personal`), and another moving one to another space or
  person (`rest_days_keep_space`); a run for one metric goes with it
  (tested as SQL in `src/db/numbers-schema.test.ts`).
- A place on a leaderboard (`leaderboard_metrics`) is an open metric of
  its person's own space, of a kind whose days add up, in a group they are
  in, one of each kind (`leaderboard_metrics_allowed`, and its keys); only
  its tick and when it was confirmed change
  (`leaderboard_metrics_keep_source`); archiving its metric takes it off
  (`leaderboard_metrics_off_when_archived`), and it goes with its metric,
  with its person's place in the group and with the group. Whoever joins a
  group joins after every place on its leaderboard was confirmed, by a
  millisecond where the clock says otherwise
  (`space_members_join_after_places`), so that nobody sees a place they
  were not shown (tested as SQL in `src/db/numbers-schema.test.ts`).
- No cascade from `spaces` reaches `metrics`, so a space that holds
  numbers is never deleted by accident: `deleteGroup` deletes a group's
  metrics first, and their entries go with them (`ON DELETE CASCADE`).
- A group keeps Wealth's kinds alone (`metrics_in_a_group`), a metric keeps
  its space, kind and way of adding up a day (`metrics_keep_kind`), an
  entry's day is a date that exists (`date(day) IS day`), and a source
  keeps one entry per key and metric (`entries_once`); tested as SQL in
  `src/db/numbers-schema.test.ts`.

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
