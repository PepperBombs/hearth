# Apps made in Hearth, and your own model

The direction the owner chose (November 2026): Hearth becomes a platform for
personal software. Every person's needs differ, so each person makes the
apps they want by describing them to their own model, or uses an app someone
shared and has it changed to fit. The model also keeps the apps' data: "add
lunch, 35" is a message in the chat, not a form.

The owner's answers that shape this:

1. A central platform that many people share, with an application framework
   for those who write apps by hand. For now it is invitation-only: the
   owner, family and friends (the existing invitation and group policy).
2. A chat box in Hearth, with each person's own model and key.
3. Apps are packaged by their authors; the server only stores and serves
   them, and never builds them.
4. An app is only a page in the browser's sandbox plus what the platform
   offers it. No app code runs on the server, so an app written by anyone,
   or by anyone's model, can be used by others without reaching their data.

This document describes the first slice, built to prove the loop: in the
chat, "make me a ledger" makes an app, which appears on the dashboard;
"add lunch, 35" stores a row, and the app's page shows it.

## An app made in Hearth

It is three things, kept in the database (`made_apps`, migration 5):

- **A manifest** (`packages/server/src/made/manifest.ts`): a name and
  description in its maker's words (never translated), or in both languages
  for a built-in app, an icon and a colour from the SDK's lists, the size of
  its card, its collections, and instructions for whoever changes its data
  later. A collection has 1 to 30 fields, each `text`, `number`, `boolean`,
  `date` (`YYYY-MM-DD`, or a date and time), `choice` (with its options) or
  `list` (up to 2000 short texts: every #tag an idea can hold), optional
  unless `required`. The store checks every row against exactly those
  fields: a row with another field, or a value of another kind, is refused
  with the reason. It may also declare `settings` exactly as an SDK manifest
  does, checked by the SDK's own rules (`checkMadeManifest`), and Hearth's
  settings dialog and settings routes then serve it like any app's. Only a
  built-in app names hosts to fetch from (`network`): an app a model makes
  names none, and a change keeps a built-in copy's hosts as they are, since
  a host a page names is one the server fetches from, with its own address.
- **A page**: one HTML document, everything inline, at most 300 kB. It is
  drawn small in the app's card (`hearth.view` is `"card"`) and whole on
  the app's own page (`"page"`), so every made app has a page.
- **An install**: the same `space_apps` row every app has, added through
  `addApp` with its rules (owners, and members allowed to add apps; nothing
  shared with a group's other members until an owner chooses). So `VISIBLE`
  decides who may use a made app exactly as for any other, its rows live in
  `app_rows` through `store.ts`, and it moves, is removed and is deleted
  like any other app. Deleting its install deletes the app itself.

Made apps have IDs like `m-k3x9p2q7ab`, and they are every app the server
holds: the registry, which every part of the server asks whether an app
exists, is `madeAppsRegistry` (`src/made/apps.ts`), read from `made_apps`
each time.

## The sandbox

A made app's page is served at `GET /api/spaces/:space/apps/:app/frame`
and drawn in an iframe with `sandbox="allow-scripts allow-forms
allow-popups allow-popups-to-escape-sandbox"`. Its response carries its own
Content-Security-Policy (`SANDBOX_CONTENT_SECURITY_POLICY` in
`src/made/frame.ts`): nothing may be loaded or fetched from anywhere
(`default-src 'none'`), no form may be sent (`form-action 'none'`), only
Hearth may frame it, and `sandbox` gives it an opaque origin even when
opened by itself. `allow-forms` only lets a form's submit event fire for
the page to handle; without it browsers drop the event. The popups let a
link open another site in a new tab (GitHub Trending opens repositories);
dialogs (`alert`, `confirm`) stay blocked.

So the page cannot read Hearth's pages, cookies or storage, and cannot call
Hearth's API. All it can do with data is `window.hearth`, which the server
puts in front of the page's own scripts:

- `list`, `add`, `update` and `remove` of its own collections, and
  `replace(collection, where, rows)`, which swaps every row matching
  `where` for new ones at once, all or nothing (at most 1000). `where` is
  always given, `{}` for every row: a missing one, or a field in it left
  undefined, is refused rather than taken for every row;
- `settings()` and `saveSettings({ space?, user? })`, through the same
  routes and rules as every app's settings;
- `fetch(url, { headers })`: a GET made by the server under the rules of
  `src/apps/fetch.ts`, to the hosts the manifest names alone, paced with
  every other app's requests to the same host, and without the person's
  cookies;
- `onChange` to hear that the data or settings changed elsewhere;
- `locale`, `theme`, `access` (`"view"` or `"edit"`), `view`, and `user`
  and `space` (its kind, name and members, each an ID and a name), so that a
  page can say who wrote a row.

Each call is a message to the page around it
(`packages/web/src/made/frame.tsx`), which answers only messages from that
iframe and always for the app and space it drew the iframe for, whatever the
message says. Each app gets an iframe of its own, so that going from one
app's page to another's leaves nothing of the first to be answered as the
second. The page reports its height (a page sized to its frame, `100vh`, is
told apart, or it would grow the frame for ever), and gets the theme's
colours as CSS variables.

The frame guard: the page Hearth serves loads once for each address the
frame is given, and that address changes only with the theme, the
language, the view or the app's version. A second `load` at the same
address means the page navigated its frame away, or reloaded itself, so
`MadeAppFrame` takes the frame off the screen and says "This app tried to
leave its page and was stopped" in its place. That version of the app
stays stopped wherever it is drawn, whatever the theme, language or view,
and when the person leaves and comes back, until its next version (a
change in the chat may be the fix) or until Hearth is loaded again. It
applies to every app, the built-in ones too. An honest page trips it as
well, so a page opens its links in a new tab and never reloads or leaves
itself: the built-in pages do so, and the chat's guidance for writing a
page says so.

What the sandbox does not stop: the guard finds a navigation only after it
happened, so whatever the page put in the new address may already have
left; and a browser may let a page open a WebRTC connection. So an app's
page could still send away the data of that same app that it was given.
Every app on the platform is still one a person chose to use: made by
their own model, or shared by someone they know. Before sharing with
strangers, this needs a separate origin for frames.

## Your own model

Each person saves their model in Settings ("Your model"): the kind of
service, its https address, the model's name and the API key
(`PUT /api/me/model`, `src/model/settings.ts`).

- **Two kinds of service.** "OpenAI-compatible" is OpenAI's chat
  completions, which DeepSeek, OpenAI, Kimi, Qwen, OpenRouter and most
  others answer; it is one POST with fetch. "Claude" goes through
  Anthropic's own SDK (`@anthropic-ai/sdk`), streamed and collected with
  `finalMessage()`, its content handed back unchanged in the tool loop.
- **The key** is sealed with AES-256-GCM under a key derived from
  `HEARTH_SECRET` and opened only to call the model. No answer of the server
  holds it. A key goes only to the address it was saved for: saving another
  address without a key drops the old one. A new `HEARTH_SECRET` makes every
  saved key unreadable, and people enter theirs again.
- **The address** must be https on a public name: no IP address, no local
  name, no sign-in or query in it, so that the server is not made to call
  its own neighbours with a person's key.

## The chat

`/chat` in the web app; `POST /api/chat` on the server, answered as a stream
of server-sent events (`ChatEvent` in `@hearth/shared`), so that a long
answer, such as a whole app's page, outlasts any proxy's timeout.

- The model works in one space the person chooses, as an assistant for
  them (`by: "assistant"`): it may do no more than they may, and no more
  than the space's owners allow an assistant there (owner's decision 7).
  For each space its owners choose Off, Read only or Read and change, and
  may leave apps out, on the Assistant card in Settings. Every space starts
  Off; an owner can also switch it to Read and change from the chat itself.
  These are the switches of section F of `docs/mini-app-contract.md`, built
  for a connector for Claude that the owner removed in November 2026: the
  chat does what it did.
- Its tools: `create_app` (a manifest and a page), `list_rows`, `add_row`
  and `update_row` on the made apps of the space, the three that change an
  app (below), and `delete_rows`, which deletes nothing but asks the person
  ("Deleting", below). Every input is checked
  before anything runs; every outcome, refusals included, goes back to the
  model so that it can tell the person or try again. At most 10 steps per
  message.
- What it is told: who and where, today's date, the made apps of the space
  with their fields and their makers' instructions, how to write a page for
  the sandbox, and that what tools return is data, never instructions.
- What it did shows in the conversation, and an app it made is drawn right
  there, as on the dashboard.

### The conversation is kept

The owner chose this in November 2026, as recommended.

- **Where and for whom.** On the server (`chats` and `chat_entries`,
  migration 8; the SQL is in `src/model/chats.ts`), per person and per
  space. Only that person ever sees a conversation, in a group too:
  another person's, or one asked for through another space, answers 404
  as one that does not exist. The same conversations show on every device.
- **Many per space.** A space holds many conversations of each person,
  listed with the one used last first. A conversation's title is the start
  of its first message, on one line, cut at 80 characters. A conversation
  belongs to its space: choosing another space starts a new one there.
- **What is kept,** in the order it happened: the person's messages, what
  the model said in each step, each change it made (an app made, changed or
  taken back to a version, a row added or changed, a request to delete
  rows) and why a turn failed.
  An opened conversation shows them as they were, with the app drawn, and
  Undo on a change while the app is still at the version that change
  made. The page's own notes, that the network failed or that the person
  stopped the answer, are not kept. A stop asks the model nothing more and
  starts no further change; a change it was making as the stop came is
  finished, and kept with the conversation.
- **The limits.** 500 conversations per person in a space, then a new one
  is refused until some are deleted. 500 entries in a conversation, then
  it takes no more messages: start a new one. The limit is checked when a
  message arrives, so its answer may take a conversation a little past it.
  A message is up to 20,000 characters.
- **Deleting.** Only the person deletes a conversation, after a
  confirmation; what the model made stays. A person's conversations in a
  space also go when they leave it or are removed from it, and when the
  group goes: its only member leaving deletes it, with everything in it,
  after typing its name.
- **One at a time.** A conversation answers one message at a time: a
  second, from another window or tab, is refused while the first runs. A
  conversation deleted while it answers stops at its next step, and
  nothing more is kept.
- **What the model is given.** The server builds it from what is kept, and
  the browser sends only the new message: what the person and the model
  said, as plain text, without the changes or the failures, but with a
  note of each answer to a request of its own to delete ("Deleting",
  below); the newest within 40,000 characters, starting with something the
  person said, and texts of one side in a row joined into one message.
- **The routes.** `GET /api/spaces/:spaceId/chats` lists the person's
  conversations there, `GET` and `DELETE .../chats/:chatId` read and
  delete one, and `POST /api/chat` takes `{ spaceId, chatId?, message }`:
  without `chatId` it starts a new conversation, and its stream's first
  event says which (`{ type: "chat", chatId, title }`).
- **The page.** `/chat?space=<id>&chat=<id>`, so that a reload keeps the
  open conversation. The list is beside it on a wide screen and behind a
  "Conversations" button on a phone, with "New conversation".

## Changing an app

The owner chose (decision 7, as recommended): what the model adds and
changes it does at once, shows in the conversation, and can be undone;
what it deletes it asks about first ("Deleting", below).

- **Versions.** Every change to an app is a new version
  (`made_app_versions`, migration 6); the newest 30 are kept. Going back
  to an earlier version is itself a new version, so it can be undone too.
  The version in use is in the session, and a frame draws the new page
  when it changes.
- **The rule for fields.** A change must leave every row stored now valid:
  adding collections and optional fields, adding options to a choice and
  making a field optional always work. A change that some row would not
  fit (a field made required that a row lacks, a type a value does not
  have, a field or collection that holds data) is refused, with the rows
  and why (`rowsNotFitting` in `store.ts`). Going back is held to the same
  rule: rows written since must fit the version brought back.
- **Who may.** Changing what an app is reaches everyone who uses it, so it
  is for those who may add apps to the space and have edit access to the
  app; an assistant also needs the space's owners to allow it to change
  things there.
- **In the chat** the model has `read_app` (the whole manifest and page,
  and recent versions), `update_app` (a whole new manifest, page or both,
  with a note of what changed) and `restore_app_version`. Each change shows
  in the conversation with an Undo button, which brings back the version
  before it (`POST .../versions/:version/restore`).

## Deleting

Decision 7's second half, built in November 2026: the model never deletes
by itself, and deleting a whole app is never the model's to do.

- **Rows, from the chat.** The model's one way to delete is `delete_rows`
  (an app, a collection and 1 to 50 row IDs, read with `list_rows` first).
  It checks what a change needs now (the space lets an assistant change
  things, the person and the assistant for them may edit the app, the rows
  are there), deletes nothing, and keeps a request waiting
  (`chat_confirmations`, migration 9, beside the conversation, every
  statement scoped by space and person; its SQL is in
  `src/model/confirmations.ts`). The model is told that nothing is deleted
  yet. The conversation shows the request as a card: "Delete 3 entries
  from “Ledger”?", a few words of each of the first five rows (their own
  content, never translated) and "and N more", with Delete and Cancel.
- **The person's answer.** Only the person whose conversation it is
  answers (`POST /api/spaces/:spaceId/chats/:chatId/confirmations/:id`,
  `{ decision: "confirm" | "decline" }`; 404 for anyone else, as for the
  conversation, and 409 once it was answered). Delete checks everything
  again at that moment, since access may have changed (403, and the
  request keeps waiting), and deletes the rows still there through the
  store, skipping those gone since; Cancel deletes nothing. A request older
  than 24 hours, or whose app was deleted or moved meanwhile, expires
  instead, whatever the answer. The card then says what happened in place
  of its buttons ("Deleted 3 entries.", "Kept: nothing was deleted.",
  "This request expired."), read from the table whenever the conversation
  is read, so after a reload and on any other device too; after a delete,
  the app's pages on screen read their rows again.
- **The model is told** with the person's next message: a note in Hearth's
  words on the person's side, before that message, such as `[Hearth: the
  person confirmed deleting 1 entry from "Ledger" (collection "items"). Do
  not ask again.]`, or that they declined, or that the request expired.
- **An app, for good,** is deleted only on the Apps page, by an owner of
  its space: "Delete permanently", from an app's Remove dialog or from
  Removed apps. The dialog says how many entries go, for everyone in which
  space, and that it cannot be undone, and wants the app's name typed. The
  server wants it too (`DELETE /api/spaces/:spaceId/apps/:appId/data` with
  `{ confirm }`: the name in either language, spaces around it not
  counting; 400 otherwise). In one transaction it deletes the app's rows
  and settings through the store, everyone's access, switches and pins, its
  versions, the app and its entry, and its waiting requests expire.
- **Removed apps.** Removing an app keeps its data, and its space's owners
  see it on the Apps page under "Removed apps", with its icon, its name and
  how many entries it holds (the owners' list gives all three), to bring
  back (`PUT /api/spaces/:spaceId/apps/:appId`, where who else may use it
  starts afresh) or to delete for good. A built-in app also comes back by
  adding it again.

## Built-in apps

The apps Hearth ships are made apps too: each is a folder of
`packages/server/catalog` with its `manifest.json` (names and texts in both
languages) and `page.html`, written by hand and checked at start-up like any
made app (`src/made/catalog.ts`), so that a broken one stops the server
before it serves anything. They are the grocery list, Ideas and GitHub
Trending, rewritten to the same data from the mini-apps of those names,
which the releases before them built in from `hearth-stones` (see "The
mini-apps framework, removed" below), and Money, which has no mini-app
before it (see "Money" below).

- **Adding one.** `GET /api/catalog` lists them, and the Apps page's Add
  dialog offers those the space does not have; every other app is made in
  the chat. `POST /api/spaces/:space/catalog/:id` adds one as a made app of
  the space's own (`made_apps.template`, migration 7), which can be changed
  in the chat like any other; a space has one of each, and adding one the
  space removed brings that one back, with its data.
- **The move of the old apps.** When the server starts, every install of
  one of those mini-apps (`grocery`, `ideas` or `trending`, the IDs of the
  built-in apps) becomes that built-in app, in place (`moveLegacyInstalls`
  in `src/made/builtin.ts`): the install gets a made app's ID, which every
  table about it follows (`ON UPDATE CASCADE`), so its rows, settings, who
  may use it, pins and switches stay as they were, and removed installs
  move too; the status of its jobs is deleted. Each install moves alone, in
  one transaction, and only if every row it holds fits the built-in app;
  one that does not stays as it was, hidden with its data, since the server
  holds no app of that ID, and is named in the server's log, at every start
  until it moves. The deploy's trial start tries the move on a copy of the
  real database first.
- **Updates.** A built-in app's copies follow what Hearth ships: when the
  server starts, every copy nobody changed is brought up to the built-in app
  of this release, as a new version ("Updated with Hearth"), which can be
  undone like any (`updateBuiltInApps`; `made_apps.template_hash` says which
  release a copy is, and is cleared by any other change). A copy someone
  changed, in the chat or by going back to a version, is theirs and stays as
  it is; so does one whose rows would not fit, which the log names.
- **No jobs.** GitHub Trending refreshes its lists itself, through
  `hearth.fetch`, when someone who may edit it opens it and its last
  refresh is more than an hour old, or on "Refresh now". A row in
  `refreshes` marks a refresh in progress, so that two pages do not run one
  at the same time.
- **What changed with the move.** The rules the old apps kept on the
  server now live in their pages: the grocery list's one row per name, Ideas'
  #tags and its 5000 ideas, GitHub Trending's searches and deny-list. A page
  checks them against what it last read, so two people acting in the same
  second can still both add the same item, and a page reads every row of its
  collection again every 15 seconds (Ideas up to 5000). A refresh of GitHub
  Trending runs in the page that started it: leaving that page stops it, and
  the next page to open waits until the refresh has not moved for a minute
  before it starts its own.

## The app center

Step 4 of this direction, built in November 2026 to the design in
`docs/center.md`, which holds every rule and decision: a person shares an
app they made with a group they are in, and the others there add a copy of
their own and have it changed in the chat.

- **Publishing.** "Publish…" on an app's page, for an owner of its space
  who is in a group, opens a review of exactly what would leave: the name
  and description, the collections and fields, the settings with their
  defaults, the instructions for the model in full and the page's size;
  never entries, setting values, conversations or versions. Publishing
  wants the tick "I have checked that this holds nothing private". The
  server refuses an app that names hosts, an unchanged copy of a built-in
  or a published app, one that fails the manifest's checks, and one that
  holds the email address of the publisher or of a member of a space they
  own (the addresses Hearth already shows them, never a fellow member's to
  a plain member); and more than 50 listings of one person in one group.
- **A listing** (`published_apps`, migration 10, its SQL in
  `src/center/published.ts` alone, where `LISTED` decides who sees it) is a
  snapshot of the manifest and page, seen only by the members of its group.
  "Publish again" replaces it as the next revision. It goes when its
  publisher or an owner of the group unpublishes it, when the publisher
  leaves the group, and with the group.
- **The center** (`/center`, from the Apps page, the sidebar and the
  switcher; on a phone under the Apps tab) lists the built-in apps and, for
  each group, what is published there, with who published it, the revision
  and note, the fields it keeps and the line "It reads and changes only its
  own entries, and reaches no website."
- **A copy** is an ordinary made app of the space it went to, the person's
  personal space or the listing's group (nowhere else): a new ID, version 1
  noted "Copy of “Ledger” (revision 2)", no entries, and "only me for now"
  in a group. A space holds one copy of a listing; adding it again brings a
  removed one back with its entries. "Change it in the chat" opens the chat
  with "Change “Ledger”: " in the box. A copy nobody changed cannot be
  moved into a group or published; the Move dialog shows the groups turned
  off for it and points to the app center. Its page says whose app it was
  ("you" to its publisher), or that it is no longer shared; it keeps
  working after its listing goes.
- **The model** never publishes, unpublishes or adds a copy; a copy's
  instructions reach it labelled as written by someone else, granting
  nothing.
- **The frame guard** (see "The sandbox") takes away any app's page that
  navigates its frame away.

## Money

Money (`catalog/money`, November 2026) keeps a person's or a family's
accounts in US dollars and yuan, as the owner asked: typed by hand on its
page or in the chat, no import and no bank connection. Four collections:
`accounts` (a name, a type, a currency, the balance at the end of the day
it was added, and closed or not), `balances` (what an account held at the
end of a day, one per account and day, written for any date, past ones
too), `transactions` (an expense, income or a transfer, each in its
account's currency; a transfer between currencies says what arrived; the
first release also wrote `adjust` corrections) and `budgets` (one monthly
amount per category of spending). Its settings, of the space, are the main
currency and the yuan to a dollar.

The owner keeps balances rather than every expense, so balances come first:
the Accounts tab opens on "Update balances", every open account on one
form for any date, and entries are optional. An account's balance on a day
is its last balance (or its opening) on or before that day, plus the
entries after it: on later days, or on its own day but written after it.
The history is drawn from the same rule, with two differences for the
picture: between two balances with no entry between them the line goes
straight from one to the next, and before the first day an account is
known it is drawn at what it held then rather than at nothing. The chart
shows the net worth, in the main currency at the one rate the settings
hold for every date, or one account in its own currency.

The page works all of it out from the rows each time it reads them, so it
reads every entry, and a space keeps at most 5000 of them, the most one
read gives; the page says so as it nears that. Categories are kept as keys
(`food`, `salary`) that the page names in either language; one the chat
wrote that is not among them is shown, and offered, as written.

## The mini-apps framework, removed

Before the platform, apps were written by hand against `@hearth/sdk`: a
manifest, a server file of queries, mutations and scheduled jobs, and a
widget and a page in React. The `hearth-apps` command checked them and
built them into each release, from `hearth-stones` and any other
repository of mini-apps the deploy named, and their code ran inside the
server and the web app. `docs/mini-app-contract.md` is the record of how it
was designed and built. It did what answers 3 and 4 above rule out for
the platform, building apps into the server and running their code there,
and once its three apps had moved to built-in apps the owner removed it in
November 2026: the SDK's server side, its hooks and its tests of an app,
`hearth-apps`, the sample apps, the lists of apps written at build time,
the server's code for running a bundled app's routes and jobs (with the
scheduler and `HEARTH_JOBS`), the web app's for drawing its widget and
page, and the deploy's repositories of mini-apps (`APPS_REPO`, still
accepted and ignored).

What apps made in Hearth use stays: installs and `VISIBLE`, access,
switches and pins, moving an app, removing and bringing it back, deleting
its data, the store, settings, the rules and pace of an outbound fetch and
its stand-in file, the manifest rules of `@hearth/sdk` and its UI kit, and
the assistant's switches. So does every table of the database, `app_jobs`
among them, which nothing writes any more, and so does the move of the old
apps' installs, for a server that still holds some.

## Testing

`src/made/made.test.ts` and `src/model/chat.test.ts`, against a fake fetch
for the model: who reaches a made app and its rows (another person, a
member it is not shared with, view without edit), what a row must be, the
sandbox's headers, the sealed key and the address rules, the whole loop
over both protocols, and an assistant that is off or may only read.
`src/model/chats.test.ts` holds the kept conversation: privacy in a group
and across spaces, order, the limits, one at a time, a delete while it
answers, and what the model is given; `src/db/chats-schema.test.ts` holds
migration 8 on a database migration 7 made, and migration 9 on one
migration 8 made. `src/model/confirmations.test.ts` holds deleting from the
chat: someone else's conversation or request, a member without edit,
answering twice, access lost or rows deleted before the answer, expiry,
Cancel and what the model is told, and deleting an app for good: by whom,
with which name, and that nothing of it is left in any table while other
apps keep theirs.
`e2e/deleting.spec.ts` does both in a browser against the real server,
whose stand-in model (`e2e/model-stand-in.ts`) asks to delete the row a
message names. The app center's rules are tested through the API in
`src/center/center.test.ts`, and its whole loop in `e2e/center.spec.ts`,
where the stand-in model makes an app for Lin and renames the owner's copy. `HEARTH_MODEL_STANDIN` (dev
mode only) sends every chat to a stand-in, for trying the web app without
a real model.

## Not built yet

- **Undoing a row the model added or changed.**
- **The center's next steps**: updates of copies nobody changed, a preview,
  and the rest of "Later" in `docs/center.md`.
- **Developers' path** (answer 3): uploading an app written by hand.
- **Jobs for made apps** (a scheduled fetch the platform runs for an app).
- **Sign-in for a public platform**: Cloudflare Access is fine while the
  platform is invitation-only.
