# Quantified self and group

Design, not built: for the owner to approve.

The owner asked, in November 2026, for Hearth to help each person see
their own numbers over time ("quantified self"), and help a group, such
as a family or a team, see the numbers its members choose to share
("quantified group"): sleep, steps, weight, workouts, mood, focus time,
study hours and spending. For data from watches and other devices, the
owner then asked for Apple Health alone for now: every other source is
under "Later". Nothing here is built. The questions in "The owner's
decisions" come first; each has the answer this design recommends, and
the rest of the document assumes those answers. "What the code gives
today" checks what the request took the code to give.

## What it is

Each person keeps their numbers in Metrics, a built-in app in their
personal space: they log a value in seconds and see it by day, week and
month. They may share chosen metrics with a group they are in, and the
group sees them on a page of Hearth's own. One loop, with sample people:
Lin in Shanghai, Sam in California, and their group "Family".

1. **Log.** Lin adds Metrics to her personal space and keeps Sleep,
   Steps, Weight and Mood. Its card on her dashboard shows today's four:
   she taps Sleep, types 6.5 and is done. Or she writes "slept six and a
   half hours" in her personal space's chat.
2. **See.** Metrics' page shows each metric by day, week and month,
   against its target, with her streak.
3. **Share.** From Metrics' page Lin shares Sleep and Steps with Family,
   from today. Sam sees each of her days on Family's page once it is
   over, in his own units. For Steps Lin also ticks "Show today as I log
   it", so Sam sees that she logged today: her today, in Shanghai.
4. **Together.** Sam starts a challenge, "8,000 steps a day, 1 to 7
   December". Lin takes part and ticks "Show me on the board".
5. **Take back.** Lin stops sharing Sleep. It is gone from Family's page
   at once: the page read it from her Metrics each time and kept no
   copy.
6. **From the phone** (phase 2). Lin's iPhone sends her steps, sleep and
   workouts whenever she uses it: an app on the phone, Health Auto
   Export, posts them to Hearth with a token of her own.

What a group sees is chosen per metric and per group: each day's value
once the day is over, and the target; today's value as it is logged,
"Logged today" and the streak only where the person ticks them. Never a
note, a time of day, another metric, or anything the person did not
share. No model sees shared numbers.

It is built from what is there: the built-in apps
(`packages/server/catalog`), the store, `VISIBLE`, the sandbox's bridge,
the chat's tools, the app page's top bar where "Publish…" is, and the
app center's patterns for what crosses spaces (a key to `space_members`
so that leaving takes things back, one SQL fragment that says who sees,
and a test that reads the source). It adds two columns to `users`, four
tables, two reads to the store for every app (and a third for Hearth's
own code: a shared metric's days) and one built-in app; one page, a
dashboard card, three dialogs and a card in Settings of Hearth's own;
one chat tool; and, in phase 2, one route that a phone reaches without
signing in.

## The owner's decisions it needs

Each question has the recommended answer first.

1. **The names.** Recommended: "Metrics" / "指标" for the app, and "a
   metric" / "一项指标" for one thing tracked; "log" / "记录" for writing
   a value; "share" / "共享" for showing a metric to a group;
   "challenge" / "挑战"; "the board" / "排行榜". The alternative is
   "Numbers" / "数据", plainer in English, vaguer in Chinese.
2. **Where the numbers live.** Recommended: in Metrics, a built-in app
   like Money, in each person's personal space and nowhere else: its
   rows in `app_rows` through the store, its page in the sandbox, added
   from the Apps page, logged in the chat with the tools it has today.
   Hearth's own code reads and writes those rows through `store.ts` for
   what no page may do: the group's page, the chat's summaries and, in
   phase 2, the phone. The alternative is tables and pages of Hearth's
   own, not an app: plainer SQL and no 300 kB page, but a second place
   for data, no card on the dashboard, nothing the chat can change to
   fit, and logging in the chat would need tools of its own.
3. **Changing Metrics in the chat.** Recommended: allowed, as for every
   built-in app, but a change must keep the collections and fields that
   Hearth's own code reads (`metricsShape`), as a change must keep
   `network` today. A changed copy no longer updates with Hearth, and
   its page is then the person's model's code (see "Privacy and
   safety"). The alternative is to lock it, which keeps the page
   Hearth's and goes against the point of the platform.
4. **One row per log.** Recommended: each metric is a row of `metrics`,
   and each value logged a row of `entries` (the metric, the day, the
   time, the value, a note, where it came from). For most metrics, and
   for all Apple Health sends, that is one row per metric per day. The
   two shapes the request offered lose (see "The Metrics app"): a field
   per metric makes every new metric a change to the shared manifest
   and stops at 30; and both one row per day and one row per metric per
   day keep no single log, so two logs written at once make two rows for
   the day (both found none) or lose one (both added to the value they
   read), an average needs a count kept beside it, and one log cannot be
   corrected or taken back alone.
5. **Reading years of numbers.** Recommended: two reads added to the
   store, for every app and the chat: a range on one field ("days from 1
   to 30 November"), and day totals (for each metric and day: how many
   rows, their sum, least, most and the last), worked out by SQL when
   asked; nothing stored besides the rows. A person logs some 6,000 rows
   a year, so one read of at most 5000 does not reach a year. The
   alternatives: totals kept on every write (a second copy, which the
   page, the chat and the phone would each have to keep right), or the
   stopgap of a `month` field read with `where` a month at a time (which
   itself needs `where` passed through the bridge: no page's read takes
   it today).
6. **Days and time zones.** Recommended: a day is the writer's own local
   date, kept with the row as text ("2026-11-30") beside the time with
   its offset. Each person's time zone is kept on the server
   (`users.time_zone`), set from their browser, so that the chat's
   "today", the group's "Logged today" and the phone's values are each
   person's own. In a group each member's day is their own. A week
   starts on Monday for everyone. The alternatives: days in UTC, wrong
   for everyone far from it (7 a.m. in Shanghai is still the day before
   in UTC); or the zone sent with each chat message alone, which leaves
   the group and the phone without one.
7. **The day a night's sleep belongs to.** Recommended: the day it ends,
   the morning one wakes: "slept 6.5 hours" said at breakfast is
   today's, and Health Auto Export appears to file a night the same way
   (inferred from an example in its documentation; to be checked
   against a real export). The alternative is the day it starts, which
   matches "Sunday night" but makes every morning's log need
   "yesterday".
8. **Units.** Recommended: one unit is stored for each kind of quantity
   (kilograms, kilometres, minutes, kilocalories, counts), and each
   person sees and types numbers in their own choice, metric or US
   (pounds and miles), a preference of Hearth's beside language and
   theme. A metric of the person's own has a unit that is only a label
   ("pages", "cups"), never converted. The alternatives: a setting of
   Metrics alone (Hearth's group page and the chat would have to read
   another app's settings), or values stored as typed with their unit
   (a week's total would add pounds to kilograms).
9. **Numbers in a group.** Recommended: (b) of the request. Logging
   stays personal, and a person shares chosen metrics of their own
   Metrics with a group; Hearth's own code reads them live and draws
   them on Hearth's own page. Metrics is not offered in a group space
   and cannot be moved into one, since (a), members logging into one
   app there, keeps today's rules: every member with view reads every
   row, anyone with edit changes any row, rows stay after their writer
   leaves, every member's model may read everyone's numbers, and the
   app's page, which any member allowed to change the app can have
   rewritten, is handed everyone's numbers. The app center's snapshots
   do not fit: a copy of numbers is stale the next day, and would have
   to be found and deleted when sharing stops; a live grant is taken
   back by deleting one row.
10. **What a share shows, and taking it back.** Recommended: nothing is
    shared by default; a share is one metric with one group, ticked by
    the person; it shows each day's value once that day is over, and
    the target, from the day it starts ("From today", first) or all of
    it ("Everything so far"), and never a note, a time, a source or
    another metric. Today's value as it is logged (which also puts the
    person in "Logged today") and the streak show only where the person
    ticks them for that share, both off at first, since each shows a
    habit as it happens; anyone can still count a streak from the days
    they see, and the dialog says so. Stopping, removing Metrics,
    deleting the metric, leaving the group or being removed from it
    takes it back at once, since nothing was copied; what people saw
    cannot be unseen, and the dialog says so. Group totals count only
    what members chose to show that group, and are never called
    anonymous: in a group of two a total shows the other's number. The
    alternatives: all history by default; sharing every metric at once;
    or today and the streak with every share, which is simpler but
    makes "who logged today" a consequence of sharing rather than a
    choice of its own.
11. **Challenges and the board.** Recommended: any member of a group may
    start a challenge: a kind of metric that adds up (steps, workouts,
    focus...), dates, and a goal, either a daily target for each person
    or a total for the group (a shared goal). Taking part is each
    person's own act and shows that metric's day values for those dates
    to the group, today's as it is logged, which the dialog says; the
    board ranks only those who also tick "Show me on the board"; a total
    counts only those who take part. The alternatives: rank everyone who
    takes part (no second consent), or no board at all.
12. **The model and health numbers.** Recommended: Metrics starts left
    out for the assistant, whatever the space's level, and starts so
    again when it is brought back; the person includes it with the
    switch that is already on the Assistant card, and their personal
    space's level there (Read only to ask, Read and change to log) still
    applies. Then logging and questions in the chat work as for any app,
    and what the model reads goes to the person's model provider, shown
    in the conversation as it reads. Until then the chat is told only
    that Metrics is there and left out, so that it says so rather than
    make a second app. Shared numbers never reach any model. The
    alternatives: included like every other app (today's rule: easier,
    but a year of health numbers may leave for a provider without a
    thought), or a new "log only" level (writing without reading: a
    fourth level for every app's switch).
13. **Apple Health: how numbers arrive.** Recommended: from the phone,
    since Apple offers no cloud or web API. An app on the iPhone, Health
    Auto Export, posts each day's totals, workouts and moods to one
    Hearth route with the person's own token, whenever the phone is
    unlocked, and past days on request. Each person needs its Premium,
    $24.99 once or $6.99 a year in the US, ¥168 once or ¥48 a year in
    China, bought in their own store country. A Shortcut that posts the
    same JSON is the free fallback, documented, not built. The Health
    app's export file (years at once, up to gigabytes) is a step of its
    own after that, if the family wants it. Nothing on the server runs on
    a schedule. The alternative order, the export file first, is free
    for everyone but needs a resumable upload and a streaming parser,
    and gives no daily updates.
14. **Getting past Cloudflare Access.** Recommended: a second Access
    application for the one path `/api/ingest/*`, with a Service Auth
    policy and one service token for the family's phones, which the
    owner puts in Hearth's config file and Hearth puts in each person's
    setup; Hearth also checks that application's signed token. Each
    request must also carry the person's own Hearth token. The
    alternative is a Bypass policy for that path: simpler, but
    Cloudflare then neither checks nor logs those requests, and its
    documentation advises against Bypass for a service.
15. **The phone's token.** Recommended: one per person, made on an
    "Apple Health" card in Settings, shown once and kept only as a hash.
    It writes that person's Apple Health values, of the kinds they
    chose, into their own Metrics, and reads nothing, so a leaked one
    can at worst write false Apple Health days for that one person until
    it is ended. "New token", "Disconnect" and removing Metrics end it
    at once. The alternative, sealing it like the model key, is for
    secrets Hearth must send on, which a token Hearth only checks is not.
16. **Numbers that other apps declare.** Recommended: later, not in this
    build. An app's manifest may then name a collection, its date
    field, its number field, an optional key field and how a day adds
    up; Hearth's own code reads those days for whoever may view the app,
    shows them on Hearth's own pages, and shares them only by the
    person's grant; no app's page reads another app's numbers. Money's
    net worth does not fit as it is, since its page works it out from
    balances, entries and a rate: Money would first keep a daily row of
    it, written by its page. The alternatives: let Metrics' page read
    other apps' numbers (a page would receive another app's data, which
    no page does today), or copy numbers from app to app.
17. **The order of building.** Recommended: a person's own numbers first
    (days and units, the store's two reads, Metrics, the chat), then
    sharing and Family's page, then challenges, then Apple Health; each
    step one pull request. The alternative, Apple Health first, still
    needs Metrics and the store's reads before it.

## The seven questions, answered

1. **Quantified self without outside data.** Metrics, a built-in app in
   each personal space (decision 2), one row per log (decision 4),
   logged from its dashboard card in a tap or two, on its page, or in
   the chat. Its page draws days, weeks, months and streaks from the
   store's two new reads; years need them, since one read gives 5000
   rows and a person logs some 6,000 a year (decision 5). See "The
   Metrics app".
2. **Days and units.** Each person's own local day, kept with the row,
   and their time zone kept on the server; sleep on the day it ends; one
   stored unit per quantity, shown in each person's own units
   (decisions 6 to 8). See "Days, weeks and units".
3. **Quantified group.** Personal logging and sharing per metric and
   per group, read live by Hearth's own code; not Metrics in a group
   space, and not snapshots (decision 9). "Logged today" and streaks
   only for what a sharer ticks (decision 10); shared goals and
   challenges, and a board each person opts in to (decision 11). See
   "Sharing with a group".
4. **Privacy.** Nothing shared by default; consent per metric and per
   group, today and streaks ticked apart, taken back at once; no figure
   called anonymous; shared numbers drawn by Hearth, never handed to an
   app's page; Metrics left out for the model until the person includes
   it; a leaked phone token writes, never reads; one's numbers deletable
   by the entry, the metric or the whole app (decisions 10, 12 and 15).
   See "Privacy and safety".
5. **Outside data.** Apple Health alone, from the phone, to one route
   with a per-person token and a Cloudflare Access exemption for that
   path; writes keyed by source, metric and day, safe to repeat; the
   phone stood in for by a plain request in tests (decisions 13 to 15).
   The request's "which two first" becomes: Health Auto Export's posts
   first, the Health app's export file second. See "Outside data (phase
   2): Apple Health", and "Later" for every other source, each with a
   dated line.
6. **Insights in the chat.** A read-only tool that gives the person's
   metrics by day, week or month, with targets and streaks, and a
   weekly summary when the person asks. See "Chat tools".
7. **Data Hearth already has.** Later, as a declaration in a manifest
   that Hearth's own code reads, never another app's page (decision
   16).

## What the code gives today

The request listed six things it took the code to give. Each is checked
here against `main` and marked **Right**, **Partly** or **Wrong**: four
are right, two partly, none wrong.

1. **Logging in the chat already works ("add lunch, 35"), so a sleep or a
   weight can be logged the same way** (the request's point, its sample
   numbers left out). **Partly.** The way works; the day it writes is
   often wrong, and a few things around it are missing.
   - The model writes rows with `add_row` on any made app of the chat's
     space, as the person's assistant (`model/chat.ts`). The row's
     `createdBy` is the person, and nothing on the row says the model
     wrote it; the conversation keeps only that a row was added to that
     app (`row_added`), not which.
   - The space must let the assistant read and change. Every space
     starts Off, a personal space too, and the chat is refused while it
     is.
   - The model is told the date in UTC alone ("Today is" comes from
     `toISOString()`), with no time and no zone. "Slept 6.5 hours" said
     at 7 a.m. in Shanghai is dated the day before; a log after 4 p.m.
     in a Californian winter is dated the day after.
   - The chat reaches only its own space: a chat in Family cannot log
     into Metrics in Lin's personal space.
   - Nothing stops a double: the same message twice gives two rows, and
     no chat tool replaces rows by their fields (a page's `replace` does,
     through the store's `removeWhere` and `insert`).
   - The model sees no settings, so it cannot know a person's units.
   - The chat needs the person's own model and key, and `HEARTH_SECRET`
     on a real server.
2. **"Rows are JSON in `app_rows`. `where` matches equal values only,
   one list returns at most 5000 rows, and a collection has at most 30
   fields."** **Right,** and narrower still.
   - Rows are JSON documents in `app_rows`, checked against the
     collection's fields when written and when read; every statement
     names the space and the app, and those about one collection name it
     too (`SCOPE` in `apps/store.ts`). No field of the JSON has an index.
   - `where` matches equal values in the store, but no read that a page
     or the chat makes takes it: a page's `list` takes `orderBy`,
     `desc` and `limit` alone, and so does the chat's `list_rows`.
     `where` reaches the store only through a page's `replace`.
   - One read gives 5000 rows at most; a page gets 200 when it names no
     limit, and the chat 100, or 500 at most, cut at 40,000 characters.
     There is no offset, cursor or range: only the first or the last
     5000 rows of one order can be read, and those in between cannot be
     read at all. That is why Money keeps at most 5000 entries.
   - A collection has 1 to 30 fields, and an app 1 to 10 collections. A
     `date` field takes "2026-11-30" or a date and time, with or without
     an offset, and its month and day are not checked. An optional field
     cannot be cleared once it is set.
3. **"A page is one inline HTML file of at most 300 kB that loads
   nothing, so charts are drawn by hand, as in Money."** **Right:**
   300,000 bytes of UTF-8, under a Content-Security-Policy that lets it
   load and connect to nothing (`made/frame.ts`). Nothing forbids a
   small chart library written into the page, but the chat reads and
   replaces a page whole (`read_app`, `update_app`), so every byte makes
   every change in the chat dearer; the UI kit has no chart, and a page
   could not use it anyway (it gets the theme's colours alone). Money
   draws its history as SVG by hand, from all its rows at each read.
4. **"In a group app, anyone with edit access can change or delete any
   row, and a member's rows stay with the group after they leave."**
   **Right.** The store's `update` and `remove` compare no `created_by`;
   view reads every row of a collection; an owner can delete an app's
   data or move the app, every member's rows with it. Leaving takes a
   person's exceptions, switches, pins, own settings, conversations and
   listings, and leaves their rows, whose `createdBy` is then no longer
   among `hearth.space.members`, so a page cannot name who wrote them.
   Also: a member's model with view reads every member's rows.
5. **"An app reads only its own rows: not Money's, and not another
   space's."** **Partly.** Right for a page: the page around the frame
   answers it for its own app and space alone, whatever it asks. Not
   for the chat: its model reaches every app of the chat's space that
   the assistant may use, so in a personal space it reads Money and
   Metrics together. It never reaches another space.
6. **"`hearth.fetch` is GET only and sends no authorization header, and
   only built-in apps may name hosts. Nothing runs on a schedule, no
   device can push data in, and Cloudflare Access is in front of every
   request."** **Right,** with details.
   - GET only, over https, to the hosts the manifest names, requests to
     one host 6.5 seconds apart across the server. No cookie and no
     `Authorization` are sent, but `x-` headers pass: a key could ride
     in one, but it would have to sit in the page or in a setting, where
     the page reads it, and for a setting of the space everyone who may
     view the app. A sealed token has no way out.
   - Only an app made from a built-in app names hosts, and a change
     keeps them as they are; publishing refuses them.
   - Nothing runs on a schedule: there is no scheduler, and `app_jobs`
     is only ever deleted from.
   - No device can push in: every `/api` route but `GET /api/health`
     needs a token from Cloudflare Access that carries an email
     (`requireMember`, `auth/cloudflare-access.ts`); Access service
     tokens carry none and are refused; a body is 64 KiB at most.
   - Access is in front by the deployment (`docs/self-hosting.md`,
     section 6), and the server checks its token again on every `/api`
     route but `/api/health`; the static web app is served without a
     check. A path that Access let through without a sign-in would
     reach `requireMember` and get 401, unless its route checked
     something of its own.

## Concepts

- **Metrics** (`catalog/metrics`). A built-in app, in personal spaces
  only, that keeps a person's metrics and their logs, and draws them.
- **A metric.** One thing a person tracks, a row of `metrics`: a key
  that never changes ("sleep"), a kind, a name, how a day adds up, a
  target and which way is better. Deleting it with its history leaves a
  stub, so that its key is never used again.
- **A kind.** What a metric measures, from a list Hearth names in both
  languages, or "My own" / "自定义". A kind fixes the quantity, so the
  stored unit, how a day adds up and which way is better at first:

  | Kind | 中文 | Stored as | A day | Better |
  |---|---|---|---|---|
  | Sleep | 睡眠 | minutes | sum | higher |
  | Steps | 步数 | a count | sum | higher |
  | Weight | 体重 | kilograms | last | neither |
  | Workout | 运动 | minutes | sum | higher |
  | Mood | 心情 | 1 to 5 | average | higher |
  | Focus | 专注 | minutes | sum | higher |
  | Study | 学习 | minutes | sum | higher |
  | Active energy | 活动能量 | kilocalories | sum | higher |
  | Exercise | 锻炼 | minutes | sum | higher |
  | Distance | 距离 | kilometres | sum | higher |
  | Resting heart rate | 静息心率 | beats a minute | average | lower |
  | Heart rate variability | 心率变异性 | milliseconds | average | higher |
  | Mindful minutes | 正念 | minutes | sum | higher |
  | My own | 自定义 | as typed, with a label | chosen | chosen |

- **An entry** (a log). One value written for a metric, a row of
  `entries`: on a day, at a time, by hand (on the page or in the chat)
  or from Apple Health.
- **A day.** The writer's own local date, as text. A night's sleep
  belongs to the day it ends.
- **A day's value.** A metric's entries of one day, added up its way:
  their sum (steps), their average (mood), or the last (weight). On a
  day with a value from Apple Health, only Apple Health's count;
  otherwise, those logged by hand. So connecting the phone to a metric
  logged by hand before keeps the old days and never adds the two.
- **A target** and **which way is better**: higher, lower or neither. A
  day meets the target when its value is at least the target (higher)
  or at most it (lower).
- **A streak.** Days in a row that meet the target or, for a metric with
  none, that have a value. Today does not break it until it ends.
- **A share** (`metric_shares`). One metric of a person's, shown to one
  group they are in, from a day on or all of it: each day once it is
  over, and, where the person ticks them, today as they log it and their
  streak. It is read live: nothing is copied.
- **Family's page.** Hearth's own page of a group's shared numbers, at
  `/groups/:spaceId/metrics`: who shares what, who logged today (of
  those who show it), the challenges.
- **A challenge** (`metric_challenges`). A kind, dates and a goal in a
  group. **Taking part** (`metric_challenge_members`) names the metric
  of one's own that counts. **The board** ranks only those who asked to
  be on it.
- **The phone's token** (`ingest_tokens`, phase 2). What lets one
  person's phone write their Apple Health values into their own Metrics.

## Days, weeks and units

- **A day is the writer's own.** Metrics' page writes the date of the
  browser's own clock (`day`), as Money does, and the time with its
  offset (`at`, "2026-11-30T07:05:00+08:00"). Nothing works out a day
  from `createdAt`, which is the server's time in UTC.
- **The server learns each person's zone.** `users.time_zone`, an IANA
  name ("Asia/Shanghai"), set by the web app whenever it differs from
  the browser's (`Intl.DateTimeFormat().resolvedOptions().timeZone`), so
  that it follows a person who travels. The server takes only a name its
  own `Intl` knows; until it knows one, a person's day is UTC's. No one
  else is shown it, though Family's page shows a sharer's own date where
  it differs from the viewer's, which says roughly where they are: the
  share dialog says so.
- **What uses it.** The chat's "today" and the time it is told; when a
  sharer's day is over, so that the group sees it; the group's "Logged
  today" and each person's days in a challenge; and, in phase 2, the day
  of an Apple Health mood, whose time comes in UTC.
- **In a group each day is its own person's.** When Lin's Monday begins
  in Shanghai, Sam's Sunday in California has 16 hours to go. Family's
  page shows each member's own today, and names it when it differs from
  the viewer's ("Sam · Sun 29 Nov"). A challenge from 1 to 7 December
  is Lin's 1 to 7 December, and Sam's.
- **Sleep belongs to the day it ends** (decision 7). Metrics' form for
  sleep says "Last night" / "昨晚", and its instructions tell the model
  the same.
- **Weeks start on Monday,** and months on the 1st, by each person's own
  days.
- **Stored units.** A kind's quantity is stored in one unit (the table
  in "Concepts"): kilograms, kilometres, minutes, kilocalories, a count,
  1 to 5 for mood. A metric of the person's own stores what was typed,
  with a label for a unit that nothing converts.
- **Each person's units.** `users.units`, `metric` or `us` (pounds and
  miles; everything else is the same), on the Appearance card in
  Settings beside theme and language. Someone new gets it from their
  browser's language, as they get their language ("en-US" gives US units);
  everyone already on the server starts with metric. A page reads it as
  `hearth.units`; Metrics converts what is typed and what is shown;
  Family's page shows everyone's numbers in the viewer's units; the chat
  is told the person's units. A pound is 0.45359237 kg and a mile
  1.609344 km, exactly.

## The Metrics app

`packages/server/catalog/metrics`: `manifest.json`, with every text in
both languages, and `page.html`, written by hand and checked at start-up
like the other built-in apps.

**Its rows.**

| Collection | Field | Type | Holds |
|---|---|---|---|
| `metrics` | `key` | text, required | A short name that never changes: `sleep`, `steps`, `reading`. |
| | `kind` | choice, required | One of the kinds above, or `own`. |
| | `name` | text | The person's words; left out for a known kind, which the page names in the reader's language. |
| | `unit` | text | A label, for a metric of the person's own. |
| | `daily` | choice, required | How a day adds up: `sum`, `average` or `last`. |
| | `target` | number | In the stored unit. |
| | `better` | choice | `higher`, `lower` or `neither`. |
| | `order` | number | Its place on the card. |
| | `archived` | boolean | No longer logged; its history stays. |
| | `deleted` | boolean | Deleted with its history: the row is a stub that keeps the key taken. |
| `entries` | `metric` | text, required | The metric's key. |
| | `day` | date, required | The writer's local date; for sleep, the day it ends. |
| | `at` | date | When, with its offset. |
| | `value` | number, required | In the stored unit. |
| | `note` | text | The person's words. |
| | `source` | choice | `apple_health`; left out for a value logged by hand. |
| | `sourceId` | text | Apple Health's own ID of a workout or a mood, so that it is written once. |

Keys rather than row IDs, unlike Money's accounts, so that the model and
the phone write "sleep" without reading the definitions first, and a
share names a metric that survives a change of its name. The store
checks each row alone and cannot keep a key unique: the page and the
model's instructions keep one definition per key, and where two rows
share one, Hearth's own code reads the older. An optional field cannot
be cleared once set, so taking a target away replaces the definition's
row, which keys make harmless.

**Deleting a metric.** "Delete with its history" / "连同历史删除" on the
"Metrics" tab, after the page asks in its own words (dialogs are
blocked in the sandbox), deletes every entry of the metric at once
(`replace(entries, { metric: key }, [])`) and replaces its definition
with a stub that holds only its key, kind, how a day adds up and
`deleted`. The stub keeps the key taken: a new metric of that kind
gets `sleep-2`, so nothing shared under the old key can come back with
a new one. Hearth's own code treats a share of a deleted metric, or of
a key with no definition at all, as stopped (see "Sharing with a
group").

**Why one row per log** (decision 4), against the limits above:

- **Metrics are the person's, so they are rows.** One manifest serves a
  space; a field per metric would make each new metric a change to it:
  edit and the right to add apps, a new version, no more updates from
  Hearth, and a field that holds data can never go.
- **30 fields per collection** would cap a person at 29 metrics; Apple
  Health alone sends a dozen kinds.
- **Two logs at once.** With one row a day, or one row per metric a day,
  a log from the card and one from the chat at the same moment either
  both find no row for the day and insert two (the store cannot keep a
  day unique), or both add to the value they read and one addition is
  lost (`update` replaces the fields it is given; it adds nothing). With
  one row per log each is its own insert.
- **How a day adds up.** An average needs every log of the day, or a
  count kept beside a sum, and correcting one log needs that log; a
  single daily row has already added them together.
- **The cost is rows.** A person who logs eight metrics daily by hand
  and lets Apple Health send nine kinds writes about 6,200 rows a year
  (17 × 365), a month about 520: past 5000 within ten months. Hence the
  store's two reads.

**What the store gives it** (decision 5), and every other app and the
chat alike: two reads in `store.ts`, each inside the access check, as
every read is.

- `list(collection, { where, range: { field, from, to }, orderBy, desc,
  limit })`: `where` as the store has it, equal values, now passed
  through the bridge and the route; and a range on one field of type
  date, number or text, `from` included and `to` not. Ranges are the
  pages: a page that needs more rows than one read gives asks for a
  shorter range, so no cursor is needed.
- `days(collection, { day, value, key, split, time, where, from, to })`:
  for each value of `key` (and of `split`) and each day, how many rows,
  their sum, least and most, and the value of the last, by the instant
  of `time` (by `createdAt` without one). The day is the first ten
  characters of the `day` field, the date as written. At most 5000
  groups: a year of 13 metrics fits one read. Metrics groups by
  `metric` and `source`, which is what the source rule needs, so a day
  with values from both sources is two groups: a page asks for as many
  metrics, or as long a range, as fits.
- Nothing is stored besides the rows. A total kept on every write would
  have to be kept right by every page, by the chat and by the phone,
  and a change to a metric's rule would have to rewrite it.
- The stopgap: equal-value `where` can already page by a `month` field
  written on each entry, a month a read; but even that needs `where`
  passed through the bridge, which is the first half of the range.

The same two reads lift Money's limit of 5000 entries, if Money reads
its entries a year at a time; that is Money's own later change.

**Logging in seconds.** The card shows today's metrics as tiles: the
name, today's value against the target, and the streak. A tap on a
metric of one's own counted by ones (cups, pages) adds one. A tap on
any other tile opens a small form in the card, with the last day's
value already in it, buttons for usual changes ("+15 min", "−0.1"),
"Yesterday" / "昨天" for a day missed, and "Log" / "记录". Mood is five
buttons. The aim, checked at phone width: a log in two taps and a
number. Pinning Metrics puts its card first on the dashboard.

**The page.** Four tabs:

- "Today" / "今天": the tiles, larger, and today's entries, each with
  Change and Delete.
- "Trends" / "趋势": each metric by day for 30 days, by week for 26
  weeks, by month for 2 years and more, with its target, average, best
  streak and current streak. A week's value is the total and the daily
  average for a metric that adds up, and the average of its days for the
  others.
- "Log" / "记录": every entry, newest first, a month at a time.
- "Metrics" / "指标": add, change, order, archive, and delete with its
  history; the known kinds offered first. Its foot says where the
  numbers are kept: "Kept on
  this Hearth server. Whoever runs it can read its database." /
  "保存在这台 Hearth 服务器上，运行它的人能读到它的数据库。"

A value from Apple Health is marked so; changing it lasts until the
phone sends that day again.

**How it reads.** The definitions whole (at most 100). Entries by ranges
of `day`, a month at a time for "Log". Trends from day totals
(`hearth.days`) of the metrics on screen, a year a read while they fit
5000 groups (13 metrics, or 6 with values from both sources every day;
the person above, with 17, needs two reads a year); the page turns days
into weeks and months. Every 15 seconds while it is visible, and on
`onChange`, it reads again only today's range and what is on screen,
not every row.

**Its instructions for the model** (the manifest's, at most 2000
characters): use keys, never names; a day is the person's local date,
which the system prompt gives; sleep is the day it ends; values go in
the stored unit, converted from the person's units; read today's entries
of a metric before adding one, to avoid a double; never change a key,
nor an entry from Apple Health; never delete a definition (deleting a
metric is the person's, on the "Metrics" tab); describe numbers, never
diagnose.

**Only in personal spaces.** `POST /api/spaces/:spaceId/catalog/metrics`
answers 409 for a group, the Add dialog does not offer it there, and
`moveApp` refuses to move it into a group (409). The registry says so
(`RegisteredApp.personalOnly`), so `installs.ts` reads no `made_apps`
column. A list in `src/made/catalog.ts` names the built-in apps that are
personal only, and those that start left out for the assistant
(decision 12): Metrics is both. So its install is written with
`space_apps.assistant` at 0 when it is added, and `addApp` keeps it at 0
when it is brought back, where today it includes every app again.

**Its shape is kept** (decision 3). `metricsShape(manifest)`, in
`src/metrics/shape.ts`, says whether a manifest still has the
collections and fields above with their types; more is fine. A change in
the chat, or a version brought back, that would break it is refused with
what to keep, as a change of `network` is. Hearth's own code finds a
person's Metrics as the app of their personal space made from the
template `metrics`, not removed, whose shape holds, and treats any other
as no Metrics.

**Spending stays in Money.** Metrics has no quantity of money: Money
keeps spending, in two currencies. Its numbers could join Family's page
and the chat's summaries later, by decision 16.

**Its size.** Money's page is 97 kB; Metrics' should be of that order,
well under 300 kB, since the chat reads and replaces it whole.

## Sharing with a group

**Why not Metrics in a group space.** Option (a) of the request,
members logging into one app in the group, works with today's rules, and
those rules are the problem for numbers like these:

- every member with view reads every row, so there is no consent per
  metric;
- anyone with edit changes or deletes anyone's row;
- a member's rows stay after they leave;
- every member's model with view reads everyone's rows;
- the app's page is handed everyone's numbers, and any member who may
  change the app (edit, and the right to add apps) can have that page
  rewritten in the chat to send them away (see "Privacy and safety").

Rows that only their writer may change, and rows that leave with their
writer, would fix two of these, and are worth having for other group
apps (see "Later"). They give no consent per metric, and keep no one's
numbers out of an app's page.

**So (b): personal first, then shared.** A person logs in their own
Metrics and shares chosen metrics with a group. A share is a grant: one
row naming the group, the person, their Metrics app, the metric's key,
the first day shown and the two ticks below. Family's page reads that
metric's day values from the person's Metrics each time it is drawn.
Nothing is copied: stopping deletes the grant, and the numbers are gone
from the group's page at once.

**Not a snapshot.** The app center copies a snapshot because code must
be exactly what its publisher checked, and must not change under the
people using it. Numbers are the reverse: they change every day, and a
person who stops sharing expects them gone. A snapshot would have to be
rewritten on every log, and found and deleted on every stop. What the
center's design does give is used here:

- the grant's key to `space_members`, so that leaving the group or
  being removed takes back every share there, with no code;
- one SQL fragment, `SHARED`, that says who sees a share, beside the
  center's `LISTED`, while `VISIBLE` alone still says who may use an
  app;
- every statement about shares in one file, each naming a space (the
  group's, or the sharer's own for what removing Metrics stops), and a
  test that reads that file.

**What the group sees** of a shared metric: its name (the sharer's
words, never translated, or the kind's name in the viewer's language),
its kind and unit, its target and which way is better, and each day's
value from the first day shown, once that day is over in the sharer's
own zone. Two ticks of each share, both off at first, show more, and
each is a habit seen as it happens, so each is its own consent:

- "Show today as I log it" / "实时显示我今天的数值": today's value as it
  is logged, and a place in "Logged today";
- "Show my streak" / "显示我的连续天数": the current streak, drawn.

Hearth draws a streak only where it is ticked, though anyone can count
one from the days they see, and the dialog says so, as it says that the
dates are the sharer's own, which tell roughly where in the world they
are. Never an entry: no note, time, source or ID, and no metric that is
not shared. A deleted metric, or a key with no definition, shows
nothing: its grant counts as stopped, and Hearth's code deletes it, with
the challenge parts that name it, the next time it reads that person's
shares.

**Who sees it.** The members of that group, now or later (someone who
joins later sees what is shared, from its first day), and no one else:
not another group the person is in, and not the server's owner unless
they are in that group. An owner of the group sees no more of it than a
member, and cannot change or stop anyone's share but by removing them.

**Family's page** (`/groups/:spaceId/metrics`), Hearth's own React,
drawn with the UI kit and a small SVG chart of its own, never in an
app's frame:

- "Logged today" / "今天已记录": each member with at least one share
  that shows today, ticked when one of those has a value on their own
  today. Anyone else is not listed, rather than shown as missing.
- Each sharing member's metrics: the last 30 days and the target, in
  the viewer's units, with today and the streak where they show them; a
  metric opens to its weeks and months.
- The challenges.
- Read only: nothing on it changes anyone's numbers.
- Read fresh: it reads afresh when it opens and every 15 seconds while
  it is visible, and keeps nothing once it is left (`gcTime: 0`), as the
  group's dashboard card does; every `/api` answer is `no-store`. So a
  share that stops leaves a screen already open at its next read.

**Challenges and shared goals.** Any member may start one: a title in
their words, a kind that adds up (sleep, steps, workout, focus, study,
active energy, exercise, distance, mindful minutes), a first and last
day, and a goal of one of two types:

- **each** / "每人": a daily target for everyone taking part; progress
  is the days each met.
- **together** / "一起": a total for the group, the shared goal;
  progress is the sum of everyone's day values over those days.

Taking part is each person's own act: they choose which metric of
theirs, of that kind, counts, and its day values for those dates are
then shown to the group, whether or not they share it otherwise, today's
as it is logged, since a challenge is followed as it goes; the "Take
part" dialog says so. The board ranks only those who also tick "Show me
on the board" / "在排行榜上显示我", off at first. Hearth's board decides
who is ranked, not who is seen: anyone can compare the numbers they see,
and the dialog says so. Stopping taking part, or leaving the group,
takes a person's numbers out of the challenge at once, totals included.
A challenge stays on the page after its last day until its starter or
an owner of the group deletes it.

**No anonymous figures.** Every number on Family's page is a member's,
by name, or a total of what members chose to show there. In a group of
two a total gives away the other's number, and it is shown only to
people who could see each part already. Hearth never works out a figure
from numbers that were not shared (a "family average sleep" across
everyone's Metrics), and never calls a figure anonymous.

**What the model sees of it.** Nothing: no chat tool reads shares,
challenges or Family's page, in any space.

## Data model

Four migrations, one for each build step that needs one: 11, 12, 13 and
14. No shipped migration changes (the head of `src/db/migrations.ts`:
"Never edit or reorder one that has shipped"). Each new table is
`STRICT`, as every table is. The deploy's trial start runs each on a
copy of the real database first; none runs anything at start-up.

```sql
-- Migration 11: each person's time zone and units (docs/quantified.md).
-- An IANA name such as 'Asia/Shanghai', set from their browser; NULL until it first is.
ALTER TABLE users ADD COLUMN time_zone TEXT
  CHECK (time_zone IS NULL OR length(time_zone) BETWEEN 1 AND 64);
-- How numbers are shown to them. What is stored is always metric.
ALTER TABLE users ADD COLUMN units TEXT NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'us'));
```

```sql
-- Migration 12: one metric a person shares with a group, read live from their own Metrics
-- (docs/quantified.md). It goes when they stop sharing it, when they leave the group or are
-- removed from it, with the group, when their Metrics is removed (removeApp), when it is
-- deleted for good (the key to space_apps), and once the metric is deleted.
CREATE TABLE metric_shares (
  space_id        TEXT NOT NULL,     -- the group it is shared with
  created_by      TEXT NOT NULL,     -- who shares it
  source_space_id TEXT NOT NULL,     -- their personal space
  source_app_id   TEXT NOT NULL,     -- their Metrics app there
  metric          TEXT NOT NULL CHECK (length(metric) BETWEEN 1 AND 40),   -- the metric's key
  since           TEXT CHECK (since IS NULL OR length(since) = 10),        -- first day shown; NULL: all
  -- Each its own consent, off at first: today's value as it is logged (and "Logged today"),
  -- and the current streak. Without them the group sees each day once it is over.
  today           INTEGER NOT NULL DEFAULT 0 CHECK (today IN (0, 1)),
  streak          INTEGER NOT NULL DEFAULT 0 CHECK (streak IN (0, 1)),
  created_at      TEXT NOT NULL,
  PRIMARY KEY (space_id, created_by, metric),
  FOREIGN KEY (space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
  -- The sharer is in the space their Metrics is in: their own.
  FOREIGN KEY (source_space_id, created_by) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (source_space_id, source_app_id) REFERENCES space_apps (space_id, app_id)
    ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE INDEX metric_shares_of_app ON metric_shares (source_space_id, source_app_id);
```

```sql
-- Migration 13: challenges in a group, and who takes part (docs/quantified.md).
CREATE TABLE metric_challenges (
  id         TEXT PRIMARY KEY,                    -- 'c-' and 10 of [a-z0-9]
  space_id   TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,  -- the group
  created_by TEXT NOT NULL REFERENCES users (id), -- who started it; it stays if they leave
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),    -- their words
  kind       TEXT NOT NULL,                       -- a kind that adds up: 'steps', 'workout', ...
  goal_type  TEXT NOT NULL CHECK (goal_type IN ('each', 'together')),
  goal       REAL NOT NULL CHECK (goal > 0),      -- in the kind's stored unit
  starts_on  TEXT NOT NULL,                       -- each participant's own local days
  ends_on    TEXT NOT NULL CHECK (ends_on >= starts_on),
  created_at TEXT NOT NULL,
  UNIQUE (id, space_id)
) STRICT;

CREATE INDEX metric_challenges_of_group ON metric_challenges (space_id, ends_on);

-- Someone taking part, with the metric of theirs that counts. It goes when they stop, when
-- they leave the group or are removed, with the challenge, and with their Metrics.
CREATE TABLE metric_challenge_members (
  challenge_id    TEXT NOT NULL,
  space_id        TEXT NOT NULL,                  -- the challenge's group
  user_id         TEXT NOT NULL,                  -- who takes part: they made this row
  source_space_id TEXT NOT NULL,
  source_app_id   TEXT NOT NULL,
  metric          TEXT NOT NULL CHECK (length(metric) BETWEEN 1 AND 40),
  on_board        INTEGER NOT NULL DEFAULT 0 CHECK (on_board IN (0, 1)),
  joined_at       TEXT NOT NULL,
  PRIMARY KEY (challenge_id, user_id),
  FOREIGN KEY (challenge_id, space_id) REFERENCES metric_challenges (id, space_id) ON DELETE CASCADE,
  FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (source_space_id, user_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (source_space_id, source_app_id) REFERENCES space_apps (space_id, app_id)
    ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;
```

```sql
-- Migration 14: a person's token for their phone (docs/quantified.md, "Outside data").
-- Hearth made it and showed it once: their personal space's ID, a dot and a random secret.
-- It keeps only the secret's SHA-256, and finds the row by the space the token names. It
-- lets one source write that person's own values into their own Metrics, and nothing
-- else. It goes with them, on "New token" or "Disconnect", and when their Metrics is
-- removed or deleted for good (removeApp, deleteAppData).
CREATE TABLE ingest_tokens (
  space_id     TEXT NOT NULL,                     -- their personal space, named by the token
  user_id      TEXT NOT NULL,                     -- whose it is, who made it
  source       TEXT NOT NULL CHECK (source IN ('apple_health')),
  token_hash   TEXT NOT NULL CHECK (length(token_hash) = 64),   -- hex SHA-256 of the secret
  kinds        TEXT NOT NULL CHECK (json_valid(kinds)),   -- the kinds they keep, a JSON list
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  last_result  TEXT CHECK (last_result IS NULL OR json_valid(last_result)),  -- counts, never values
  PRIMARY KEY (space_id, user_id, source),
  FOREIGN KEY (space_id, user_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE
) STRICT;
```

- **Every row names a space and the person who made it,** as the rules
  want: a share and taking part name the group and the person; a token
  the personal space and the person. Migration 11's two columns are a
  person's own preferences on `users`, beside `locale` and `theme`, not
  data of a space.
- **Two spaces on purpose.** A share and taking part name the group and
  the sharer's personal space. Their app columns are `source_space_id`
  and `source_app_id`, as `published_apps`' are, so the schema test that
  wants a key to `space_apps` on `(space_id, app_id)`
  (`db/apps-schema.test.ts`) does not count them, and neither does the
  one for tables `moveApp` must clear. They have their own key to
  `space_apps`, so deleting Metrics for good takes its shares and its
  part in challenges with it; removing it is done in code, below.
- **Leaving a group.** The keys to `space_members` take a person's
  shares and their part in challenges when they leave or are removed,
  and deleting the group takes the rest (`spaces` cascades to
  `space_members` and to `metric_challenges`). No code in
  `groups/members.ts` changes, but its test does: the group-delete test
  checks that every table with a `space_id` holds a row of the group, so
  its `fill` must add one to each of the four new tables.
- **Removing Metrics** (`removeApp` in `src/apps/installs.ts`) stops its
  shares and its part in challenges in the same transaction, through a
  function of `src/metrics/shared.ts`, as moving or deleting an app
  expires the chat's requests through `expireRequestsFor` today.
  Bringing it back shares nothing until the person shares again. In
  phase 2, removing it, or deleting it for good (`deleteAppData`, whose
  cascade already takes the shares), also ends the phone's token,
  through a function of `src/ingest/tokens.ts`; bringing it back
  connects nothing until the person connects again.
- **Deleting a metric** happens in the person's own rows, on Metrics'
  page (see "The Metrics app"), so no table of Hearth's hears of it
  then. A grant or a challenge part whose metric is deleted, or has no
  definition, counts as stopped wherever Hearth reads it, and
  `src/metrics/shared.ts` deletes it the next time it reads that
  person's shares, in the same transaction.
- **Where the SQL lives.**
  - About `metric_shares`, `metric_challenges` and
    `metric_challenge_members`: `src/metrics/shared.ts` alone, every
    statement naming a space: the group's (`space_id`), or, for what
    removing their Metrics stops, the sharer's personal space
    (`source_space_id`). Who sees them is one fragment there, `SHARED`:
    the grants of a group, for someone who is a member of it. `SHARED`
    says who sees a share, never who may use an app: nobody reaches
    Metrics through it, and `VISIBLE` stays the one answer to that, since
    a share is read only while `resolveInstall` still gives its sharer
    their Metrics, checked in the same transaction.
  - About `ingest_tokens`: `src/ingest/tokens.ts` alone, every statement
    naming the personal space, the token's lookup included (see "The
    route" under "Outside data").
  - About `app_rows`: `store.ts` alone, as now. The two new reads are
    there, and so is `sharedDays`, which reads the day totals of one
    metric in the sharer's Metrics, called only with a grant that
    `SHARED` found, and the sharer's access that `resolveInstall` gave, in
    the same transaction.
  - A test reads the source for each of the three.
- **No history of zones.** A day is written with its row, so a new zone
  changes no stored day.

## Routes

The types and schemas go in `packages/shared` first.

| Route | Who | Does |
|---|---|---|
| `PATCH /api/me` | anyone | Also takes `timeZone`, an IANA name this server knows, and `units`, `metric` or `us`. Both are in the session's user. |
| `GET /api/spaces/:spaceId/apps/:appId/rows/:collection` | view | Also takes `where` (JSON of equal values) and a range (`range`, `from`, `to`). |
| `GET /api/spaces/:spaceId/apps/:appId/days/:collection` | view | Day totals: `day`, `value`, `key`, `split`, `time`, `where`, `from`, `to`. Returns `{ days: [{ key, split, day, count, sum, min, max, last }] }`, at most 5000. |
| `GET /api/spaces/:spaceId/apps/:appId/shares` | the person, of their own Metrics | Their groups and what each is shown: `{ groups: [{ id, name, metrics: [{ key, since, today, streak }] }] }`. |
| `PUT /api/spaces/:spaceId/apps/:appId/shares/:groupId` | the same, a member of that group | Body `{ metrics: [{ key, from: "today" \| "all", today?, streak? }] }`, `today` and `streak` false when left out: what that group is shown from now on; `[]` for nothing. |
| `GET /api/spaces/:groupId/metrics` | a member of the group | Query `days`, 1 to 366, 30 by default. The members who share there, each with their own `today`, and their shared metrics with each day's value up to the day before it (the day rule and the source rule), worked out by `src/metrics/series.ts`, in stored units; today's value and whether it is logged only from a share with `today`, the current streak only from one with `streak`; the challenges. |
| `POST /api/spaces/:groupId/challenges` | a member | Body `{ title, kind, goalType, goal, startsOn, endsOn }`. Returns `{ id }`. |
| `PUT /api/spaces/:groupId/challenges/:id/me` | a member | Body `{ metric, onBoard }`: takes part, or changes which metric counts and the board. |
| `DELETE /api/spaces/:groupId/challenges/:id/me` | who takes part | Stops taking part. |
| `DELETE /api/spaces/:groupId/challenges/:id` | its starter, or an owner of the group | Deletes it. |
| `GET /api/me/apple-health` | anyone | Whether connected, the kinds kept, when the last request came and what it did. |
| `POST /api/me/apple-health` | anyone with Metrics | Body `{ kinds }`. Makes the token, a new one replacing the old, and returns it once with the address and headers to send. |
| `PATCH /api/me/apple-health` | anyone connected | Body `{ kinds }`. |
| `DELETE /api/me/apple-health` | anyone | Disconnects: the token ends at once; the values stay in Metrics. |
| `POST /api/ingest/apple-health` | a phone with a person's token | Health Auto Export's JSON, version 2. Returns `{ kept, skipped }`. No person signs in: see "Outside data (phase 2)". |

- A group the person is not in, a challenge of another group, a Metrics
  that is not theirs or an app that is no Metrics: 404 on every route,
  as for one that does not exist.
- A plain member deleting someone else's challenge: 403.
- A metric key the person's Metrics lacks, a kind that does not add up
  for a challenge, dates out of order or more than 366 days apart, a
  zone the server does not know: 400. A `where` or range on a field the
  collection lacks: 400 too, not the 500 a page's `replace` gives today
  (`docs/notes/server.md`).
- An eleventh challenge not yet ended in a group, or connecting the
  phone without Metrics: 409.
- Refusals are codes with a place, which the dialogs word in both
  languages, as the center's are: a `Refusal`'s message is English
  (`src/http/errors.ts`).
- Of the new routes, the phone's alone answers 401, 413 and 429 of its
  own, and it answers them with `apiError`, as `requireMember` and the
  body limit answer theirs: a `Refusal` carries 400, 403, 404 or 409
  only. 429 needs a code of its own in `API_ERROR_CODES`
  (`@hearth/shared`).
- `GET /api/spaces/:groupId/metrics` gives stored units only; the web
  app converts them for the viewer.

## Pages

- **Metrics' card and page,** in the sandbox, as "The Metrics app" says.
- **The top bar of Metrics' page,** Hearth's own, beside the settings
  button, as "Publish…" is:
  - "Share…" / "共享…", for a person in at least one group;
  - "Ask the chat" / "问问助手", which opens `/chat?space=…&app=…&ask=week`
    and puts "How was my week in Metrics?" / "我这一周的指标怎么样？" in
    the box, in the reader's language, as the app center's link puts
    "Change “Name”: ". Nothing is sent: the person sends it.
- **The share dialog.** For each group the person is in, their metrics,
  none ticked; "From today" / "从今天起" (first) or "Everything so far" /
  "至今全部"; under each ticked metric, "Show today as I log it" /
  "实时显示我今天的数值" and "Show my streak" / "显示我的连续天数", both
  off; exactly what that group will see and what it never will: each
  day once it is over, by the person's own dates, which tell roughly
  where they are; that everyone in the group, now or later, sees it;
  that anyone can count a streak from the days they see; that stopping,
  removing Metrics, deleting the metric or leaving the group takes it
  back at once, and that what people saw cannot be unseen; then Save.
  It lists what is shared now, each with "Stop sharing" / "停止共享".
- **Family's page,** `/groups/:spaceId/metrics`, a new route in
  `AppRoutes` (`packages/web/src/app.tsx`), as "Sharing with a group"
  says, at phone width first. "Start a challenge" / "发起挑战" opens a
  dialog for its title, kind, days and goal; "Take part" / "参加" one
  that asks which of the person's metrics counts, says that the group
  sees its days for those dates, today's as it is logged, and offers
  "Show me on the board", off.
- **Ways in.** A card on the dashboard for each group where something is
  shared or a challenge is on ("Family · Metrics" / "Family · 指标",
  the group's name being its own), showing no more than Family's page,
  drawn by the shell around Hearth's own content, not an app; the
  group's card in Settings,
  "Metrics shared here" / "在这里共享的指标"; the quick switcher; and the
  share dialog's "See Family's page". No fifth tab: the phone's tab bar
  stays Home, Apps, Search, Me.
- **Settings.** The Appearance card ("外观"), where theme and language
  are, gains "Units" / "单位": "Metric (kg, km)" /
  "公制（千克、千米）" and "US (lb, mi)" / "英美制（磅、英里）", and shows
  the time zone: "Asia/Shanghai, from this device" /
  "Asia/Shanghai，来自这台设备". The Assistant card
  is unchanged and lists Metrics as left out. Phase 2 adds the "Apple
  Health" / "Apple 健康" card.
- **Every string** goes in `en.ts` and `zh.ts`; what people typed (a
  metric's name, a challenge's title, a note) is never translated.

## Chat tools

- **`list_rows`** gains `where` (equal values) and `range` (`{ field,
  from, to }`), so that the model reads today's entries before logging,
  or one month of them, rather than the oldest rows.
- **`read_metrics`** (new, read only): `{ metrics?, from, to, by }`,
  with `by` one of "day", "week" and "month", and `metrics` the keys
  asked about (all when left out). For each metric: its name, kind,
  stored unit, how a day adds up, target and which way is better; for
  each period its value (the total and the daily average for a metric
  that adds up, the average for the others), the days with a value and
  the days that met the target; and the current and best streak. It is
  worked out by
  Hearth's own code (`src/metrics/series.ts`), the same that gives
  Family's page its day values and streaks, from day totals; at most 400
  periods a call. It needs
  the assistant's view of Metrics, through `resolveInstall` with
  `by: "assistant"`, as every tool does. With the personal space at Read
  only and Metrics included, the chat answers questions and changes
  nothing.
- **What the model read shows.** Each `read_metrics` call is kept in the
  conversation as an action (a new entry of `CHAT_ACTIONS` in
  `@hearth/shared`), "Read Sleep and Steps, 1 to 30 November" /
  "读取了睡眠和步数（11月1日至30日）", so that the person sees what left
  for their model's provider, as they see what it changed.
- **The system prompt** says "Today is Monday 30 November 2026, and it is
  07:05 for Lin (Asia/Shanghai)", and the person's units; and, when the
  space holds Metrics left out for the assistant, one line, "Metrics is
  here and left out for you: the person includes it on the Assistant
  card in Settings". No other app left out is named: today the model
  learns nothing of those, and an app's name can itself be private.
- **A weekly summary** is asked for, never sent: "How was my week?". The
  model reads this week and the last with `read_metrics` and writes a
  few lines. Nothing runs on a schedule, and nothing is kept but the
  conversation.
- **Where.** Metrics is in the personal space, and the chat works in one
  space, so logging and questions happen in the personal space's chat.
  A chat in Family cannot reach it (see "Later").
- **No tool shares, takes part, starts a challenge, or reads shared
  numbers.** Sharing is a person's act, as publishing is.
- **The stand-in model** (`e2e/model-stand-in.ts`) learns two requests:
  "slept " and a number logs sleep (`list_rows`, then `add_row`), and
  "How was my week" calls `read_metrics`.

## Outside data (phase 2): Apple Health

Apple Health alone, as the owner asked. Everything below was checked on
2026-11-30, against the pages named.

**What Apple offers.**

- HealthKit keeps its data on the device, which encrypts it while
  locked; iPhone, Apple Watch, visionOS and iPadOS 17 or later have a
  store ([protecting user
  privacy](https://developer.apple.com/documentation/healthkit/protecting-user-privacy),
  [about
  HealthKit](https://developer.apple.com/documentation/healthkit/about-the-healthkit-framework)).
  Health data in iCloud is end-to-end encrypted ([platform
  security](https://support.apple.com/guide/security/protecting-access-to-users-health-data-sec88be9900f/web)).
  HealthKit's updates up to June 2026 add on-device APIs only
  ([updates](https://developer.apple.com/documentation/updates/healthkit)).
  So there is no cloud or web API; no Apple page says so in those words.
- A locked phone cannot read Health data: access ends 10 minutes after
  it locks, and an app is told the store is inaccessible
  ([`errorDatabaseInaccessible`](https://developer.apple.com/documentation/healthkit/hkerror/code/errordatabaseinaccessible)).
  Every automatic sender is bound by this.
- Data leaves the phone through an app the person lets read it, or the
  Health app's "Export All Health Data"
  ([iPhone guide](https://support.apple.com/guide/iphone/share-your-health-data-iph5ede58c3d/ios)).
- Apple's rules for health data (App Review Guidelines 5.1.2 and 5.1.3,
  [updated 16 October 2026](https://developer.apple.com/app-store/review/guidelines/))
  bind the app on the phone that reads it, not Hearth. They would bind
  Hearth only if it shipped an iOS app of its own, which then could not
  keep health data in iCloud.
- The Health app counts steps and the like once, by a priority of
  sources ([Apple support](https://support.apple.com/en-us/108779));
  raw samples from an iPhone and a Watch overlap, and adding them all
  counts twice.

**The sender: Health Auto Export** ("Health Auto Export - JSON+CSV", by
HealthyApps; its [help
center](https://help.healthyapps.dev/en/health-auto-export/automations/rest-api)
and the App Store).

- Version 10.0.7 of 28 November 2026, iOS 17 or later, in the US and the
  Chinese App Store, its interface in Chinese too; its privacy label is
  "Data Not Collected", and its privacy policy (8 February 2026) says
  data goes straight from the phone to the address chosen, except for
  its email automation.
- A REST automation posts to any address the phone reaches, with
  headers of the person's choosing, `Authorization` among them; one
  data type per automation (daily metrics, workouts, State of Mind and
  others); JSON, export version 2.
- "Summarize Data" by day sends one value per metric and day. The
  default date range sends yesterday and today so far, each time, so
  today comes again and again with larger numbers: the route must
  replace, never add.
- "Manual Upload" sends past days, between two dates, through the same
  automation, in batches; so a year of history needs no export file.
- A deep link (`com.HealthExport://automation?…`) creates an automation
  with the address, headers and format filled in, switched off until
  the person switches it on; header values may hold no comma.
- Automations run only while the phone is unlocked (Apple's rule
  above), with Background App Refresh on and Low Power Mode off.
- Price: the REST automation needs Premium, $24.99 once or $6.99 a year
  in the US, ¥168 once or ¥48 a year in China; Basic ($2.99, ¥22) has no
  automations. Purchases can be shared by Family Sharing, but only
  within one store country, by an older Apple guide, so a US account
  and a Chinese one each buy it.
- Its terms forbid copying its content: Hearth's tests use payloads
  written by hand, in its shape, with sample numbers.

Its pages: [pricing](https://help.healthyapps.dev/en/health-auto-export/purchases/pricing),
[automations](https://help.healthyapps.dev/en/health-auto-export/automations),
[deep links](https://help.healthyapps.dev/en/health-auto-export/automations/deep-link),
[export format](https://help.healthyapps.dev/en/health-auto-export/export-format),
[privacy policy](https://www.healthyapps.dev/health-auto-export/privacy-policy/)
and the [Chinese App Store](https://apps.apple.com/cn/app/health-auto-export-json-csv/id1115567069).

**The route.** `POST /api/ingest/apple-health`, Hearth's own code in
`packages/server/src/ingest`.

- `Authorization: Bearer <token>`. The token is the person's personal
  space ID, a dot and a secret of 32 random bytes in base64url (no
  comma, which a deep link's header may not hold, and nothing anyone
  could guess): before it reads the body, Hearth reads that space's
  Apple Health row (by `space_id` and `source`: at most one, since a
  personal space has one person) and compares the secret's SHA-256 with
  `token_hash` in constant time, so even this lookup names a space, as
  every query must. The space ID is no secret and says nothing of
  anyone. A missing, unknown or ended token is 401, all alike.
- A JSON body of at most 1 MiB (the 64 KiB `bodyLimit` that `app.ts`
  puts on `/api/*` skips this one path) and at most 5000 values. At most
  60 requests a minute per token, then 429.
- It finds the person's Metrics; with none, 409, noted in the last
  result. It writes through the store as the person, inside
  `resolveInstall`'s check, in one transaction: a request is kept whole
  or not at all.
- It returns `{ kept, skipped }`, counts only. The same counts and the
  time go to `last_result`. A payload or a token is never logged.

**What is kept.** Only the kinds the person switched on; anything else
is skipped and counted, never stored or logged: heart rate readings,
blood pressure, cycle tracking, medicines, symptoms, ECGs. Of a workout,
only its name, its start and its length: never its route, place or
heart rate. Better still, nothing else leaves the phone: the setup asks
people to choose, in each automation, only the kinds they keep.

| Sent by Health Auto Export | Kept as | Stored in | Written once per |
|---|---|---|---|
| `step_count` | Steps | a count | day |
| `active_energy` | Active energy | kilocalories, kJ converted | day |
| `apple_exercise_time` (1) | Exercise | minutes | day |
| `walking_running_distance` | Distance | kilometres, miles converted | day |
| `weight_body_mass` (1) | Weight | kilograms, pounds converted | day |
| `resting_heart_rate` (1) | Resting heart rate | beats a minute | day |
| `heart_rate_variability` (1) | Heart rate variability | milliseconds | day |
| `mindful_minutes` (1) | Mindful minutes | minutes | day |
| `sleep_analysis`, its `totalSleep` | Sleep | minutes, from hours | day: the night's |
| a workout | Workout, its name as the note | minutes, from seconds | workout, by its `id` |
| a State of Mind of kind `daily_mood` (iOS 18 or later) | Mood | 1 to 5: 3 + 2 × valence | mood, by its `id` |

(1) Not listed in Health Auto Export's documentation: the name follows
its rule (the display name in snake case). Each is checked against a
real export before that kind is kept.

**Days, units and repeats.**

- A daily value's day is the date of its time stamp, which carries the
  phone's own offset ("2026-11-29 00:00:00 +0800" is 29 November). A
  workout's day is the date of its start. A mood's time comes in UTC, so
  its day is worked out in the person's zone (`users.time_zone`).
- Each value names its unit; Hearth converts it to the stored unit, and
  skips one it does not know. The setup asks people to leave "Localize
  Units" off.
- Safe to repeat: a daily value replaces the rows where `{ metric, day,
  source: "apple_health" }`; a workout or a mood those where `{ source,
  sourceId }`. The same request twice leaves the same rows; a later
  "today" replaces the earlier.
- Plausible values only (steps up to 200,000 a day, weight from 2 to 400
  kg, sleep up to 24 hours); others are skipped as bad.
- A kind's metric is the person's metric of that kind (never a deleted
  one), or a new one (key `steps`, or `steps-2` when the key is taken,
  by a stub too). On a day Apple Health sent, its value alone counts
  (see "A day's value").
- Whether Health Auto Export's daily sums count an iPhone and a Watch
  once, as the Health app does, is not confirmed: the guide says to
  choose preferred sources in each automation and to check one day
  against the Health app.

**Getting past Cloudflare Access.**

- Today one Access application covers the hostname, with an Allow policy
  for the family's addresses (`docs/self-hosting.md`, section 6). An app
  on a phone cannot sign in through Access's login page.
- A second self-hosted Access application for
  `hearth.example.com/api/ingest/*` takes that path over: the more
  specific path wins, and nothing is inherited ([application
  paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)).
  Everything else stays behind the first.
- **Service Auth** (decision 14): a policy that lets in a service token,
  which the phone sends as `CF-Access-Client-Id` and
  `CF-Access-Client-Secret`, two headers Health Auto Export and
  Shortcuts can both send. Cloudflare turns everything else away before
  the tunnel, and logs it. Hearth gets a signed token for that
  application, with its own audience, the client ID as `common_name` and
  no email ([service
  tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/),
  [application
  token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)),
  which it checks when `HEARTH_INGEST_CF_AUDIENCE` is set, and whose
  `common_name` must be `HEARTH_INGEST_CF_CLIENT_ID`. Cloudflare's
  single-header mode would take the `Authorization` header Hearth's own
  token needs, so the two headers stay. A service token made through the
  API lasts a year unless told otherwise, and refreshing it keeps its ID
  and secret; Hearth cannot see when it runs out, so the card's "Last
  received" / "上次收到" is how a stopped phone shows.
- **Bypass,** the alternative: no check and no log on Cloudflare's side,
  and Hearth's token the only lock. Cloudflare's guidance is not to use
  Bypass for a service that stays ([Access
  policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)).
- On Hearth's side, either way: the route does not use `requireMember`,
  reads no cookie and no person's Access token, and checks its own.
  Every other route keeps `requireMember`, so a request that slips into
  the path reaches nothing else. `sameOrigin` lets through a request
  with neither `Origin` nor `Sec-Fetch-Site`, as a phone app's is.
- The config file (`/etc/hearth/hearth.env`) gains
  `HEARTH_INGEST_CF_AUDIENCE`, `HEARTH_INGEST_CF_CLIENT_ID` and
  `HEARTH_INGEST_CF_CLIENT_SECRET`, all unset with Bypass. Hearth gives
  the last two only to a person setting up their phone; the service
  token opens the path and nothing else, and the person's own token
  says whose values they are.
- Cloudflare takes a body of up to 100 MB on its Free and Pro plans, and
  answers 524 after about two minutes without an answer (120 or 125
  seconds: its pages differ; [connection
  limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/));
  Hearth answers a request of at most 1 MiB in well under that.
- If the tunnel's "Protect with Access" is on (Hearth's guide does not
  turn it on), it refuses Bypass traffic, and Service Auth needs the
  ingest application's audience added there.

**Setting up a phone.**

1. On the iPhone, in Hearth (on the home screen or in Safari), Settings,
   "Apple Health" / "Apple 健康": the kinds to keep, each a switch, then
   "Connect" / "连接". If Metrics is not in the personal space, the card
   says so and adds it first.
2. Hearth shows once "Set up daily values" / "设置每日数据", "Set up
   workouts" / "设置体能训练" and "Set up moods" / "设置心情" (iOS 18 or
   later), each a link into Health Auto Export that
   fills in an automation: the address, the headers (`Authorization`
   with the token, and the two Access headers when used), JSON, version
   2, summarised by day, the default range. It arrives switched off;
   the person chooses in it only the kinds they keep (the card lists
   them), checks it and switches it on.
3. The same values, to type in by hand, and how to send past days:
   "Manual Upload" with a start and an end, a month at a time.
4. From then on the card says when the last request came and what it
   kept and skipped, in words, with "New token" / "换新令牌" and
   "Disconnect" / "断开".

The links hold the token: Hearth shows them once, on the person's own
device, never puts them in an address it loads, and never logs them. A
lost token is replaced, not shown again.

**Without Health Auto Export.**

- **A Shortcut,** the free fallback, documented and not built:
  "Find Health Samples" grouped by day, then "Get Contents of URL" with
  a JSON body in Health Auto Export's shape and the same headers, so
  that Hearth keeps one parser ([find
  actions](https://support.apple.com/guide/shortcuts/intro-to-find-and-filter-actions-apd3c845e881/ios),
  [requests](https://support.apple.com/guide/shortcuts/request-your-first-api-apd58d46713f/ios)).
  A "Time of Day" automation can run without asking, but still cannot
  read Health data on a locked phone, so it works only if the phone was
  in use. The owner builds it once and shares it as an iCloud link, with
  an import question for the token; Hearth cannot make a signed
  shortcut. It is slow to set up and breaks easily.
- **The Health app's export file,** the step after (decision 13): an
  `export.zip` holding `export.xml` with every sample of every source,
  workout routes and more. Apple publishes no schema, and the format has
  changed without notice (iOS 16.0 wrote XML that would not parse, mended
  in 16.1, by [Apple's
  forum](https://developer.apple.com/forums/thread/714063)). A [2020
  analysis](https://www.r-bloggers.com/2020/02/apple-health-export-part-i/)
  found every time stamp written with the phone's offset at export time,
  so samples recorded while travelling can land on the wrong day. Files
  run from tens of megabytes zipped to several gigabytes unzipped. So it
  needs an upload in resumable parts under Cloudflare's 100 MB, a zip
  reader and an XML parser that read as a stream (Node has zlib, but
  neither of those, so a dependency or one written by hand), one source
  per kind chosen by priority, and unknown elements skipped. Health Auto
  Export's "Manual Upload" covers past years for those who have it.

**Where the code runs, and no scheduler.**

- All of it is Hearth's own server code, `packages/server/src/ingest`,
  reviewed and deployed with Hearth. No app's code runs on the server,
  and no page sees a token.
- Nothing runs on a schedule: the phone sends. Values arrive when the
  person uses their phone, and the card says when they last did.
- Later sources that Hearth must ask itself (Garmin, Withings, Oura, the
  Google Health API) would each be a module of
  `packages/server/src/connect`: tokens sealed as the model key is
  (AES-256-GCM, under a key from `HEARTH_SECRET` with an info of their
  own, "hearth connections v1"), OAuth's exchanges made by the server
  itself (`hearth.fetch`, which serves pages, stays GET only), a sync
  when the person opens Metrics or Family's page, a scheduler only if
  that proves too slow, and a stand-in transport in tests, as
  `fetch.ts`'s tests have.
- Android members get nothing in phase 2: they log by hand or in the
  chat.

**Could not be confirmed** (2026-11-30):

- Health Auto Export's names for weight, exercise, resting heart rate,
  heart rate variability and mindful minutes (marked (1) above);
- that a summarised night is filed under the day it ends (an example
  shows it; no sentence says so);
- whether its daily sums count an iPhone and a Watch once;
- whether it tries again after an error, and whether "Since Last Sync"
  moves on after a failed run (the default range does not depend on
  either);
- which zone it groups days in while the phone travels;
- whether the export file's time stamps still carry the export's offset
  on iOS 27;
- that Family Sharing of the purchase needs one store country (an older
  Apple guide);
- whether a service token can be made never to expire;
- whether a zone's Bot Fight Mode challenges the phone's posts;
- whether a Shortcut's "Group by Day" applies the Health app's priority
  of sources.

## Privacy and safety

- **Nothing is shared by default.** Metrics lives in the personal
  space, which only its person reaches (`VISIBLE`). A share is one
  metric, one group, ticked by the person.
- **What leaves, exactly.** Each day's value once the day is over, and
  the target; today's value, a place in "Logged today" and the streak
  only for a share that ticks them, since each shows a habit as it
  happens; never an entry: a test writes notes with a marker into Lin's
  entries and looks for the marker, and for times and IDs, in every
  answer Sam gets. The days are the sharer's own, which tell roughly
  where they live, and everyone in the group, now or later, sees them;
  the dialog says both. Taking part in a challenge shows that metric's
  days for its dates, today's included, and its dialog says so.
- **Taking back is at once,** since nothing was copied: stopping,
  removing Metrics, deleting it or the metric, leaving the group, being
  removed, the group deleted. The numbers are gone from every answer of
  the server at once, and from a screen already open at its next read,
  within 15 seconds: every `/api` answer is `no-store`, Family's page
  and the group's card keep nothing once left, and no table, model or
  conversation ever held a copy. What people saw cannot be unseen, and
  the dialog says so.
- **No anonymous figures.** A total is of what members chose to show,
  to people who see each part; in a group of two it gives away the
  other's number, and Hearth never calls it anonymous.
- **No app's page is handed anyone else's numbers.** Family's page is
  Hearth's own React, never a frame. Metrics is personal only.
- **What a page can still send away.** `docs/platform.md` ("The
  sandbox") says a page could send away the data of its own app that it
  was given: by navigating (the frame guard stops it, after the address
  has gone) or by WebRTC (not stopped). A new tab is a third way, which
  the guard does not see: the sandbox lets popups out
  (`allow-popups-to-escape-sandbox` in `made/frame.ts`), so a tap on the
  page can open an address that carries numbers. For Metrics that means
  all of the person's own health numbers, years of them, but never
  anyone else's. While Metrics is as Hearth ships it, its page is
  Hearth's, reviewed with each release and brought up to date with it.
  Once changed in the chat, it is the person's model's code, written
  perhaps under the sway of text the model read; that is why Hearth's
  code keeps only the shape, why no one else's numbers ever reach it,
  and why a person who wants Hearth's page leaves Metrics unchanged. A
  published copy of a changed Metrics carries code, never numbers: it
  is an ordinary made app, which Hearth's code does not take for
  Metrics (it comes from no template), so it shares nothing, and its
  page is its publisher's code, as for every copy (`docs/center.md`).
- **The model.** Metrics is left out until the person includes it
  (decision 12). What the model reads leaves for its provider, and the
  conversation shows what it read; what the person types in the chat
  goes there in any case. No tool reads shared numbers. Metrics'
  instructions tell the model to describe numbers and never diagnose.
- **The server's owner.** Whoever runs the server holds the database
  file and its backups, and can read everything in them, health numbers
  included: rows are not encrypted at rest; only model keys are sealed.
  Metrics says so on its "Metrics" tab. In Hearth itself the server's
  owner sees no one's personal space and no group they are not in.
  Deleted numbers stay in backups until those are replaced
  (`docs/self-hosting.md`, "Backups", has not yet settled how replicas
  are encrypted). Every request, the phone's included, also passes
  through Cloudflare, which ends TLS at its edge, as for everything
  Hearth serves.
- **The phone's token** writes and never reads; it is kept as a hash,
  shown once, good for one person's own Metrics and the kinds they
  chose, never logged, and ended at once by "New token", "Disconnect"
  or removing Metrics. The setup links hold it, and the Access service
  secret when used: shown once, to their person, on their device.
- **If a token leaks,** whoever holds it can, until it is ended, write
  and overwrite that one person's Apple Health values of the kinds they
  chose, for any day, at most 60 requests a minute of at most 1 MiB
  each. It reads nothing (the answer is two counts), changes no value
  logged by hand (though on a day it writes, its value is the one that
  counts) and reaches no other person, app or group; but a group the
  metric is shared with sees the false days. Replaying a request writes
  the same rows again, nothing more. The card's "Last received" shows a
  request the person did not make, "New token" ends it at once, and the
  "Log" tab marks every value from Apple Health, to correct or delete.
  The family's Access service token alone opens the path to no one's
  Metrics.
- **Deleting one's numbers.** An entry on "Today" or "Log"; a metric
  with its whole history on the "Metrics" tab, which also stops its
  shares and its part in challenges and keeps its key from coming back;
  all of Metrics with "Delete permanently" on the Apps page (the person
  owns their personal space), which deletes every row and setting, the
  shares and challenge parts and, in phase 2, the phone's token. The
  conversations with the model stay, and may repeat numbers: the person
  deletes those in the chat. Out of Hearth's reach: what people saw,
  what the person's model provider was sent, the server's backups until
  they are replaced, and what Health Auto Export keeps on the phone.
- **Other providers' terms,** some of which bar showing data to anyone
  but its owner, or reportedly giving it to an AI model, are part of why
  each waits for a decision of its own (see "Later").
- **Health is not medicine.** Hearth shows numbers; it diagnoses
  nothing.

## Limits

- 100 metrics per person; a key and a name of at most 40 characters.
- One read: 5000 rows, or 5000 day groups.
- Family's page: 30 days by default, 366 at most in one read.
- 10 challenges not yet ended per group, each at most 366 days, with a
  title of at most 80 characters.
- `read_metrics`: 400 periods a call, within the chat's 40,000
  characters.
- The phone: 1 MiB and 5000 values per request, 60 requests a minute per
  token, one token per person.

## Tests

- **`packages/server/src/apps/store.test.ts`.** The range (on a date, a
  number and a text; `from` in, `to` out; a row without the field, or
  with a value of another kind, left out), `where` with a range, day
  totals (count, sum, least, most, the last by the instant of `time`,
  ties by `createdAt` and then by insertion, `split`), at most 5000
  groups, a field of the wrong type refused, and the scope: no other
  app's or space's rows ever counted.
- **`src/made/made.test.ts`.** The rows route with `where` and a range,
  and the days route, for view and edit; 400 for a field the collection
  lacks; 404 for an app the person cannot see.
- **`src/metrics/metrics.test.ts`.** Metrics refused in a group (the
  catalog route and `moveApp`, 409); left out for the assistant when
  added and when brought back; a change, or a version brought back, that
  breaks `metricsShape` refused, and one that keeps it allowed; an
  untouched copy brought up to date by Hearth; a copy of a published
  Metrics not taken for Metrics.
- **`src/metrics/series.test.ts`.** The day rule (sum, average, last),
  the source rule, weeks from Monday and months, targets met, current
  and best streaks, a today not yet logged that breaks nothing.
- **`src/metrics/shared.test.ts`.**
  - Who sees: a member of the group sees, one who joins later too; a
    member of another group, someone in no group, and the server's
    owner outside the group get 404; a sharer whose Metrics
    `resolveInstall` no longer gives them shows nothing.
  - What is seen: only the keys shared, only from `since`; no note,
    time, source or entry ID in any answer, found by a marker; without
    `today`, no value of the sharer's today and no place in "Logged
    today", and without `streak`, no streak, in any answer.
  - Taking back: stopping, removing Metrics, deleting it for good,
    deleting the metric (a stub, and a definition deleted outright),
    leaving the group, being removed, the group deleted; each leaves
    nothing to see, at once, and bringing Metrics back, or a new metric
    of the same kind, shares nothing.
  - Days and zones: Lin in Asia/Shanghai and Sam in America/Los_Angeles,
    "Logged today" at an hour when their dates differ.
  - Stored units in every answer.
  - Challenges: start, take part, stop; the board lists only those on
    it; a total counts only those taking part; a group of two; an
    eleventh challenge refused.
  - A test that reads `src/metrics/shared.ts`: every statement names a
    space (a group's `space_id`, or the sharer's `source_space_id`), and
    no other file names the three tables.
- **`src/db/metrics-schema.test.ts`.** Migrations 11 to 14, each on a
  database the one before made, with rows in it.
- **Tests that list the schema change with it.** `db/database.test.ts`
  names every table; the group-delete test's `fill`
  (`groups/routes.test.ts`) adds a row to each new table with a
  `space_id`; and the tests of earlier migrations still stop at theirs.
- **`src/model/chat.test.ts`.** "Today" and the time in the person's
  zone (23:30 UTC is the next day in Asia/Shanghai; 05:00 UTC is the day
  before in America/Los_Angeles); the person's units in the prompt;
  Metrics named as left out until included, and no other app left out
  named; `read_metrics` (by day,
  week and month, at most 400 periods, refused without view, kept as an
  action); `list_rows` with `where` and a range.
- **`src/ingest/apple-health.test.ts`** (phase 2), with payloads written
  by hand in Health Auto Export's shape, sample numbers, no network.
  The phone is a plain request in the test.
  - No token, a wrong one, an ended one, and a right secret under another
    space's ID: 401, before the body is read.
  - No Metrics: 409. Too large: 413. Too many: 429.
  - The same payload twice: the same rows. "Today" again with more
    steps: replaced. A value logged by hand on that day: untouched.
  - Removing Metrics, or deleting it for good, ends the token: 401
    after.
  - Pounds, miles and kilojoules converted; a day from the time stamp's
    own offset; a night under the day it ends; a mood's day in the
    person's zone; a workout and a mood written once by their IDs.
  - Kinds not kept and names not known: skipped and counted, never
    stored. Values out of range: skipped. A workout's route and heart
    rate: never stored.
  - Cookies and a person's Access token ignored; the ingest audience and
    client ID checked when set, against a signing key of the test's own,
    as `auth/cloudflare-access.test.ts` does; nothing of a payload in the
    log.
  - A test that reads `src/ingest/tokens.ts`: every statement names its
    space, and no other file names `ingest_tokens`.
- **Web unit tests.** The share dialog (nothing ticked at first, "From
  today" first, "Show today as I log it" and "Show my streak" off, what
  is and is not shown), Family's page (only those who show today listed
  under "Logged today", each member's own today, the viewer's units, a
  stopped share gone at the next read), the Appearance
  card's units, the Apple Health card (the token shown once, the links
  built with their headers). A missing string is a type error.
- **`e2e/metrics-page.spec.ts`,** against the stand-in of
  `e2e/fixtures.ts`: the share dialog, Family's page and stopping, on a
  phone and a computer, in both languages.
- **`e2e/metrics.spec.ts`,** on the real server, with the stand-in model,
  at phone width and in both languages. Lin adds Metrics, logs sleep on
  its card, includes Metrics on the Assistant card (it starts left out,
  and her personal space lets the assistant read and change) and logs
  sleep in the chat, and shares Steps with a group of the test's own,
  with "Show today as I log it". The owner, switched to US units for the
  test and back after it, sees it on the group's page and sees that Lin
  logged today; starts a challenge; Lin takes part on the board.
  Lin stops sharing, and it is gone; Lin leaves the group, and her part
  in the challenge goes. In phase 2 the test, standing in for Lin's
  phone, posts a sample payload with her token and finds it on Metrics'
  page; posting it again changes nothing. No test reaches Apple,
  Health Auto Export, Cloudflare or a real model.

## Build steps

Each step is one pull request, with `pnpm check` green.

1. **Days and units.** Migration 11 and its test; `timeZone` and `units`
   in the contract and the session; `PATCH /api/me` takes both; the web
   app sends the browser's zone when it differs; the Appearance card's
   units and zone; `hearth.units` for pages, with `units` in the frame's
   address so that a change draws the page again; the chat's "Today is"
   with the weekday, the time and the zone, and the person's units.
   Done when `chat.test.ts` shows today in Asia/Shanghai and
   America/Los_Angeles at hours their dates differ, and a person can
   choose US units in both languages.
2. **Ranged reads and day totals, for every app.** `range` and `days` in
   `store.ts`; `where` and a range through the rows route, the bridge
   (`made/frame.ts`, `web/src/made/frame.tsx` and `api.ts` beside it)
   and `list_rows`; `GET .../days/:collection` and `hearth.days`; 400
   for a field the collection lacks; both reads in the chat's guidance
   for pages and in `docs/platform.md`'s list of `window.hearth`. Done
   when the store's, the routes' and the bridge's tests pass and the
   built-in apps are unchanged.
3. **Metrics: logging.** `catalog/metrics`, its manifest with its
   instructions, and a page with the card's tiles and quick log and the
   "Today", "Log" and "Metrics" tabs, deleting a metric with its history
   (the stub), in both languages; personal only (the list in
   `catalog.ts`, `RegisteredApp.personalOnly`, the catalog route,
   `moveApp`, the Add and Move dialogs); left out for the assistant when
   added and when brought back; `metricsShape` and the refusal of a
   change that breaks it; the chat told that Metrics is there and left
   out.
   Done when `metrics.test.ts` passes and a person adds Metrics to their
   personal space, defines metrics and logs one in two taps and a number
   at phone width, in both languages (`e2e/real-server.spec.ts`).
4. **Metrics: trends.** The "Trends" tab: days, weeks and months,
   targets, averages and streaks, read by ranges and day totals, with
   the day rule and the source rule. Done when a year of sample entries,
   written by the test through the API, is drawn with the right weekly
   and monthly values and streaks, at phone width, in both languages.
5. **Insights in the chat.** `src/metrics/series.ts` and its test;
   `read_metrics`, kept as an action; Metrics' lines for questions and
   summaries; "Ask the chat" and the `ask` link. Done when
   `series.test.ts` and `chat.test.ts` pass and the stand-in model
   answers "How was my week?" with `read_metrics` end to end.
6. **Sharing: the contract and the table.** The types; migration 12 and
   its test; `src/metrics/shared.ts` (the grants and `SHARED`) and the
   test that reads its source; `sharedDays` in `store.ts`; `fill` and
   `database.test.ts`. Done when the migration, scope and group-delete
   tests pass; nothing else calls the table yet.
7. **Sharing: the routes.** `GET` and `PUT .../shares` with the two
   ticks, `GET /api/spaces/:groupId/metrics` with each day once it is
   over and today and the streak only where ticked, stopping shares when
   Metrics is removed or a metric deleted; the tests of who sees, what
   is seen, taking back, days and zones, and units. Done when
   `shared.test.ts` passes.
8. **Sharing: the pages.** "Share…" and its dialog with the two ticks;
   Family's page, read fresh; the dashboard's card for a group; the
   group card's line in Settings; the
   switcher and its end-to-end test, which lists its items exactly; the
   strings; the stand-in of `e2e/fixtures.ts`. Done when a person can
   share, see and stop on a phone and a computer, in both languages
   (`e2e/metrics-page.spec.ts`).
9. **Challenges and the board.** Migration 13 and its test; the two
   tables in `fill` and `database.test.ts`; the routes; removing Metrics
   taking its part in challenges too; the section of Family's page,
   "Start a challenge" and "Take part"; their tests. Done when a group of
   two can run a challenge with one person on the board, in both
   languages.
10. **End to end and docs.** `e2e/metrics.spec.ts`; a section "Metrics"
    in `docs/platform.md`; one line each in `docs/notes/platform.md`,
    `docs/notes/server.md`, `docs/notes/web.md` and
    `docs/notes/progress.md`; AGENTS.md's "Where it stands". Done when
    the end-to-end test passes in CI.
11. **Apple Health: the route.** Migration 14 and its test; the table in
    `fill` and `database.test.ts`; `src/ingest/` (the route outside
    `requireMember`, its 1 MiB limit, which `app.ts`'s body limit lets
    through, and its pace, the token's space and hash, the Access
    audience when set, the reading of daily values, workouts and moods,
    the kinds and units, the writes through the store in one
    transaction, the last result); the token ended when Metrics is
    removed or deleted for good (`removeApp`, `deleteAppData`); the
    three settings in `config.ts`; `apple-health.test.ts`; a section of
    `docs/self-hosting.md` on the second Access application. Done when
    the route's tests pass, with tokens made through
    `src/ingest/tokens.ts`: the routes that make them come in step 12.
12. **Apple Health: the card.** `GET`, `POST`, `PATCH` and
    `DELETE /api/me/apple-health`; the card, with the kinds, the token
    shown once, the three links into Health Auto Export and the values
    to type in by hand, past days, the last result in words, "New token"
    and "Disconnect"; its strings; a guide to Health Auto Export's
    settings and to the Shortcut; Apple Health in `docs/platform.md`'s
    "Metrics" and a line in the notes. Done when a person connects a
    phone in both languages, and the end-to-end test makes Lin's token on
    the card, posts a sample payload with it as her phone would, finds
    the values on Metrics' page, and posts it again to no change.

After that, as its own step if the family wants it: the Health app's
export file, as "Without Health Auto Export" describes.

## Later

In order of value, each its own decision:

1. Offline logging and a home-screen shortcut: the service worker never
   handles `/api` today, so a log needs the network. A queue kept in the
   browser and sent when the network is back, and a "Log" shortcut in
   the web app's manifest.
2. Rows that only their writer may change, and rows that leave with
   their writer, as choices of a collection in any app's manifest: the
   useful half of option (a), for other group apps.
3. Numbers that other apps declare (decision 16), with Money's daily row.
4. Logging into one's own Metrics from a group's chat: the model in one
   space writing to another, which needs a rule of its own.
5. A choice per metric of what the model may read.
6. A model that may read shared numbers, with each sharer's consent.
7. Reminders ("log your weight"): they need notifications and a
   schedule, neither of which Hearth has.
8. A week that starts on Sunday, as a person's choice.
9. Deleting at once everything one source sent between two dates, for a
   person whose phone token leaked.
10. Other sources, below.

**Other sources,** for the owner to choose from later. Each line was
checked on 2026-11-30; marked "not confirmed" where sources disagreed or
only a third party said it.

| Source | Status | Hearth would need | Fit |
|---|---|---|---|
| ActivityWatch (not a watch: it measures time at a computer, for focus time) | Open source (MPL-2.0); a local API on the computer, port 5600, no sign-in by default; a query gives one day's active time. | A small script on a person's computer posting each day's minutes, with their own token for this source, to a route beside Apple Health's (`/api/ingest/activitywatch`, behind the same Access application), since its JSON is its own; two computers keep their minutes apart by a `sourceId` each; `activitywatch` added to `entries.source` and to the CHECK of `ingest_tokens`, which SQLite changes only in a new migration that rebuilds the table. | The first candidate: no terms, the same path and token rules. |
| Garmin Connect Personal API | Exists as named: the "Personal API" of the Garmin Connect Developer Program, with a page and a FAQ of its own, since 21 October 2026, after the program took no new applicants from the spring. A key each person makes on Garmin Connect Web, expiring after 30, 90 or 180 days or a year, traded for a 24-hour token; one's own activity and health data only, "not intended for commercial applications serving multiple end users". Pull only, by a third party (not confirmed by Garmin); rate limits not confirmed. | Each person's key sealed; a sync when Metrics opens; a warning before the key runs out. | Good for one's own numbers; its terms to read before showing them to a group. |
| Withings | Public API, OAuth 2; notifications to an address that answers HEAD and POST within 2 seconds; 10 users per app at first. Accounts made from 12 or 13 October 2026 need Withings+ for any outside sync, Apple Health included. | One app the owner registers; each person's OAuth; sealed tokens; a sync when Metrics opens. | Later; Withings+ costs. |
| Oura | API v2, OAuth 2 only (personal tokens ended in December 2025); 10 users per app before Oura's approval; a membership for Gen3 and Ring 4. Its 2026 agreement reportedly bars giving the data to AI models (not confirmed: a third party says so). | One app the owner registers; each person's OAuth; sealed tokens. | Would clash with the chat's insights if confirmed. |
| Google Health API (replaced the Fitbit Web API) | Announced 24 March 2026; the Fitbit Web API switched off on 2 November 2026 by Google's page (older pages gave other dates; not confirmed that it happened); most scopes restricted, with verification and a yearly security assessment for a public app. | The owner's own Google Cloud project; each person's OAuth; sealed tokens. | Heavy for a family server. |
| Android Health Connect | On the phone only, no server API; Google Fit's APIs end at the close of 2026. | An Android app posting to the ingest route; third-party ones exist, their formats not confirmed. | Android members get nothing until then. |
| Strava | A developer's subscription needed since June 2026; data may be shown only to its own athlete; AI training barred, and a person's own model at question time unclear. | — | Not planned: no showing to a group. |
| Open Wearables | Self-hosted, MIT, before 1.0 with breaking changes; one API over many providers; Apple Health through its phone SDKs or XML uploads. | Running beside Hearth, and one connector to it; every provider's app and terms still apply. | Only if three or more cloud providers are wanted: it saves code, not terms. |

iPhone users already reach much of this through Apple Health, since
those apps write into it: Oura most kinds but heart rate variability (its
own lists differ); Garmin, which kinds not confirmed; Withings only with
Withings+ for new accounts.

Sources: ActivityWatch's [REST
API](https://docs.activitywatch.net/en/latest/api/rest.html); Garmin's
[Personal
API](https://developer.garmin.com/gc-developer-program/personal/personal-api),
its [FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/),
[DC
Rainmaker](https://www.dcrainmaker.com/2026/10/garmin-connect-api-revamps-connect-developer.html)
and [the5krunner](https://the5krunner.com/2026/10/22/garmin-personal-api/);
Withings' [API
plans](https://developer.withings.com/developer-guide/v3/withings-solutions/withings-api-plans/),
[notifications](https://developer.withings.com/developer-guide/v3/data-api/keep-user-data-up-to-date)
and
[MacRumors](https://macrumors.com/2026/10/15/withings-plus-apple-health-syncing);
Oura's [API docs](https://cloud.ouraring.com/v2/docs), [API
agreement](https://cloud.ouraring.com/legal/api-agreement) and
[Terra](https://tryterra.co/blog/oura-api-ai-apps-access-permissions-commercial-restrictions);
Google's [Health API](https://developers.google.com/health/about),
[migration](https://developers.google.com/health/migration) and [data
policy](https://developers.google.com/health/policies/health-api-developer-user-data-policy);
Android's [Health Connect
guide](https://developer.android.com/health-and-fitness/health-connect/comparison-guide)
and [Fit's
end](https://developer.android.com/health-and-fitness/guides/health-connect/migrate/fit-apis-end-of-service);
Strava's [API agreement](https://www.strava.com/api-agreement) and
[changelog](https://developers.strava.com/docs/changelog/); Open
Wearables' [releases](https://github.com/the-momentum/open-wearables/releases)
and [FAQ](https://openwearables.io/faq).
