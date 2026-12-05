# Notes: the web app

The React app in `packages/web`: the session, Today, Trends and a metric's page, dialogs, the UI kit it is drawn with, the two languages. The chat is in `docs/notes/chat.md`.

- Every interface string goes in both `packages/web/src/i18n/en.ts` and
  `zh.ts`; a missing key is a type error. Every Chinese string must hold
  Chinese text (an i18n test), so what is punctuation alone stays in code
  (the " + " between two currencies, the "≈ " before a converted sum; "{spent}
  of {limit}" is "已花 {spent}，预算 {limit}", not Money's "{spent} / {limit}"):
  `joinNames` (`packages/web/src/i18n/index.ts`) joins names that are the
  same in both languages, such as host names, with ", " or "、"; a label
  drawn apart from its text, such as the queue banner's bold "Waiting to
  send", is followed by `labelSeparator(locale)` (": " or "："), never by a
  space in the JSX, which ran the two together in both languages. Words in
  [brackets] name a page and are drawn as a link to it by `LinkedText`
  (`packages/web/src/components/linked-text.tsx`), wherever they fall in
  each language; an i18n test checks that both languages mark the same
  link. A string with brackets must be drawn with `LinkedText`.
- The server's Content-Security-Policy
  (`packages/server/src/http/security.ts`) allows no outside host and no
  inline script: scripts, fonts, images and requests come from the server
  itself (images also as `data:` and `blob:`). Inline styles are allowed.
- Today is `/` (`src/numbers/today.tsx`, step 10, in place of the stub):
  one answer, `GET /api/today` (`useTodayNumbers`), keyed by the person's
  today in their own zone (`useToday(timeZoneOf(user))`), so it is read
  again when their day changes, whatever the device's zone, and nothing of
  the day before is drawn meanwhile (no placeholder: its values are not the
  new day's, and its +1 would log on the day it was read for). Its tiles,
  "Not logged yet" then "Logged today", open the sheet from a button over
  the whole tile, under the tile's own controls (+1, Undo, the arrow to
  its page), which lie above it with `pointer-events`; a tile that moves
  between the two sections is drawn anew, so the page gives the focus back
  to its button (`refocus`), once, as soon as it draws the last Today read
  (a query's answer can be drawn after a mutation's own callbacks) and
  only where the focus was lost, so that a later read takes it from no
  one. "Start
  tracking" stays for the rest of a
  visit once a kind was picked from it. Then Wealth's card
  (`wealth/card.tsx`, "Net worth", from the answer's `wealth`), "This
  week" (`today-text.ts` words it and the tiles) and, in the person's own
  space alone, GitHub Trending's card (`github/card.tsx`), shown whether on
  or not, since it is the way to `/github` until the new shell lists it
  (step 15). The sidebar's "Dashboard" and the tab bar's "Home" name it
  until then.
- Trends is `trends.tsx` (`/trends`), a metric's page `metric-page.tsx`
  (`/trends/:spaceId/:metricId`, `paths.ts`), with `entry-dialog.tsx`
  (Change) and `metric-form.tsx` (Add a metric, a metric's settings); rest
  days are `rest-days.tsx` and "Your data" `your-data.tsx`, cards on Me.
  Their requests are `api.ts` and `queries.ts`: everything of a space's
  numbers is under `numbersKey`, and a change settles through
  `useNumbersChange` or `useMetricChange`, which read it all again, Today
  included. Spending and Income have no line: a month at a time by
  category (`GET .../wealth?month=`), as Wealth reads them; accounts stay
  on Wealth.
- GitHub Trending is `src/github/` (`/github`, the person's own): `page.tsx`
  (the lists by range and language, Hide and "Hid …. Undo" where the
  repository stood, "Hidden (n)", the banner, Refresh now, the settings,
  and before it is on the languages to choose and Turn on), `card.tsx`,
  `format.ts` (times and counts on the reader's clock, read every 15
  seconds) and `queries.ts`. A look, the page or the card, asks the server
  for a run when what it read says one is due (`useRunWhenDue`), once each
  time that becomes so: what is read again after asking says the same until
  something changed, so a refusal does not ask again and again. GitHub
  Trending is read again every 5 seconds while a run goes on, every minute
  otherwise. A range picked is shown until the person's
  own moves on from what it was then (saved, or changed elsewhere): a
  mutation's own `onSuccess` runs before the query read again after it is
  drawn, so clearing it there showed the old range for a moment. Language
  names are the same in both languages and stay in code
  (`github/languages.ts`).
- Wealth is `src/wealth/` (`/wealth`, the person's own, and
  `/wealth/:spaceId`, a group's): `page.tsx`, `update-balances.tsx`,
  `account-dialog.tsx`, `card.tsx`, and from step 7 `month.tsx` (the
  month's Spending and Income, budgets and entries), `budget-dialog.tsx`,
  `flow-dialog.tsx` (a group's owners add Spending or Income; anyone who
  may change one renames, closes or deletes it; a closed one is out of the
  month and listed under "Closed", from `GET .../metrics`, to be opened
  again) and `audience.tsx` (who sees and logs a group's money, shared
  with accounts); `money.ts` writes
  and reads amounts in cents as Money did (`formatMoney` gives "CN¥" for
  yuan in English, as `Intl` writes it), `rules.ts` holds the server's
  rules of who may change and log a metric, for the page alone, and the
  names of Money's categories (`category.*`) and of the kinds (`kind.*`).
  The switch at its top lists a group its person owns, or one with an
  account, Spending or Income they see (`GET .../metrics`,
  `useWealthGroups`).
- The sheet a number is logged on is `src/numbers/sheet.tsx`, opened by a
  tap through `openSheet`, which draws its dialog with `flushSync` and
  focuses and selects the `[data-sheet-focus]` in it inside the tap's own
  handler: iOS raises its keypad from nowhere else. A sheet's own focus
  effect runs there too, since a render in `flushSync` flushes its effects
  as it commits, so no test tells the two apart; `openSheet` focuses it
  itself so as not to rest on that. A test of it taps outside `act()`,
  which would run everything first, and reads `document.activeElement` as
  `click()` returns (`sheet.test.tsx`): a focus given later fails it. Its
  money form (`MoneySheet`, step 7) is opened by "Log spending" and "Log
  income" on Wealth's page, in the person's own currency at the category
  they chose last this month (that of the entry they logged last, whatever
  its day). In the person's own space the first log defines Spending or
  Income (`POST .../metrics`, which needs the network, then the entry; a
  retry reuses the metric it defined, or the one the page has loaded
  since, should the answer to defining it be lost). Every other kind's (`NumberSheet`, step 9; its
  dialog's name is `numberSheetLabel`, "Log Sleep") holds the last value
  it opened with in the person's units (`units.ts`), selected, and logs
  that exact value when it is left as it is, so 70 kg shown as 154.3 lb
  stays 70, though the page read a newer one meanwhile; "Same as
  yesterday (7 h)" logs yesterday's value for today where one entry may
  hold it, "Yesterday" ("The night before last" for sleep) moves the day
  and gives the field the focus back, which the day's line describes, and
  a mood is five faces, the last one focused. The field is marked invalid
  for what was typed alone, not for a connection that dropped. `toStored`
  rounds to a millionth as a decimal (`toFixed`): multiplying by a million
  to round changed values of one's own past nine billion. A log goes
  through the device's queue with `useLog` (`log.ts`, step 11), which
  reads the space's numbers and Wealth again, kept or refused. Each
  log's key is made once per what it says, so a log sent again after a
  dropped connection is the same entry; the money
  form stays drawn when the page loads the metric its first log defined,
  since drawing it afresh would make a new key. The money dialog's name is
  the button's ("Log spending"), its heading the metric's. The forms are
  `noValidate`: a date past `max` would otherwise stop the submit with the
  browser's own words, not the page's. "Update balances" sends only the
  boxes changed from the day's balance, each with a key made once per
  account, day and value, through the queue too.
- A chart is drawn to the standard in `numbers/chart.tsx`: an SVG with
  `role="img"` named by a title and described by a sentence, and a table of
  every value, inside `<details>`, or for screen readers alone on a card or
  a tile (`compact`). That table sits inside an `sr-only` box, never is
  one: a table is as wide as its cells whatever its own width, and reached
  past a phone's edge. The charts are `line-chart.tsx` (Wealth's net worth;
  a metric's line over its target's band), `bar-chart.tsx`,
  `year-dots.tsx` and `sparkline.tsx`; `describe.ts` writes their titles,
  sentences and table words, `units.ts` their values, and `days.ts` puts
  each point at its own day. A line of weeks or months ends at the last
  one's first day, where its point is and which its label names
  (`metric-page.tsx`, `SpanChart`). They paint with tokens alone (a metric's
  colour, `fill-accent-soft` for a band, `stroke-fg-3` for a target's
  line), and `tests/contrast.test.ts` holds each mark at 3:1 in both
  themes; a year of dots tells a missed day by its shape, a ring, not by
  colour alone. A chart with no values has no table, not even for screen
  readers on a card or a tile: its sentence ("No values yet.") describes
  the image, and on a chart that is not compact stands where its table
  would open.
- The kit's `Chip` is 36px tall on phones, for a row of choices (GitHub
  Trending's languages). One whose tap does something at once is `tall`
  (`chipClass(className, { tall: true })`): at least the 44px every button is
  there, growing with its words where they wrap, as the number sheet's
  "Same as yesterday" and day chips are, and Today's kinds to start with,
  and the chat's examples.
- A link that stands by itself, not in a sentence, is a touch target as a
  button is: `inline-flex min-h-7 items-center max-md:min-h-11`, as "Back
  to Trends" and the Assistant card's metric names are (otherwise 20px of
  text, too small and too close for a finger).
  `e2e/assistant-card.spec.ts` measures each at 44px on a phone, with a
  60-character name wrapping inside its own link (`min-w-0
  wrap-anywhere`).
- Every change to a group loads the session and the group's people again
  whatever the server answered (`useGroupChange`, `groups/queries.ts`): a
  refusal usually means the page was out of date. That reload can take a
  dialog away before its mutation settles, and TanStack Query then skips
  the callbacks given to that one `mutate` call. A dialog whose open state
  is kept by something the reload leaves on the page must not count on
  them to close it: close it with `mutateAsync(...).then(...)`, and clear
  that state while rendering once the page no longer shows what the dialog
  is about, as `People` does; otherwise it opens by itself when that comes
  back.
- A group's people (`GET /api/spaces/:spaceId/people`, `usePeople`) are
  read only while the person owns the group: a member never asks, and an
  owner who steps down stops showing what was read before.
- The router draws a navigation at once, not in a React transition (`ROUTER_OPTIONS` in `src/lib/router.ts`, `useTransitions: false`): in a transition the page that was left keeps its handlers until the new one is drawn, and a message sent right after New conversation went into the conversation open before. Every test's `MemoryRouter` spreads `ROUTER_OPTIONS` too. A test of what happens between two inputs dispatches them itself, outside `act()` (which draws everything first), with only microtasks in between, as `chat.test.tsx` does. Something written into state in the person's language must wait for `usePreferences().adopted`: until `SessionGate` takes the session's choices, in an effect just after the first draw, the page is in what this browser remembered or prefers. Do not wait for `locale` to equal the session's: after a failed save the two stay apart.
- A status line (`role="status"`) is emptied when the change it will answer starts, as a form's submit does: a tap on +1, Undo, Delete or Remove, or opening a dialog whose outcome it says. A live region speaks only when its words change, so without that a second "Deleted." or "Added 1 to …" in a row is not heard.
- A card with more than one action says what came of each under its own button, in a status line of that part ("Your data": a failed download beside the download, the deletion's outcome under "Delete all my numbers"), never in one line at the card's foot, where it reads as the last part's. A button whose words change while it is pending ("Delete all my numbers", then "Deleting…") holds both in one grid cell, the one not said `invisible` and `aria-hidden`, so that it keeps its width and Cancel beside it does not move under the finger; a test then reads its words by accessible name (`toHaveAccessibleName`), since its text holds both.
- Rest days name the metric of a run kept for one once the metrics are read; until then, or when they cannot be, the run says nothing of what it is for, never "Every metric".
- The kit's `Dialog` closes itself when it is taken off the page while open (a parent that draws it only while some state is set), so the browser gives focus back to what had it. When that control goes too, as a deleted conversation's delete button does, move focus to something that stays, in an effect once it is gone (`chat.tsx`, `refocus`).
- When the person is a group's only member, Leave in `groups/groups.tsx` (`DeleteGroupForm`) deletes the group: it lists what goes (its metrics with their history, when the people route's `metrics` counts any; the person's conversations; `pendingInvitations` from the session) and enables its red button only once the name typed, trimmed and case for case, matches and `metrics` is known. Leaving a group others are in asks `GET .../my-entries` once the dialog opens, and offers the tick that sends `deleteMyEntries` (off at first) only when the person logged something in its Wealth. It reloads the session alone (`useGroupChange(null, …)`), since the group's people now answer 404, and the Groups card says the group was deleted and takes the focus. The session is not loaded again on focus, so the dialog can open in the wrong form: the server refuses (409 `conflict` for a name sent by someone not alone, `confirm_required` for a plain leave by someone alone), the session reloads, and `LeaveGroup` changes form in place, dropping the old refusal in a layout effect (`leave.reset()`, which also detaches a request still settling) and saying what changed (`groups.notAlone`, `groups.nowAlone`). Never call `onDeleted` on anything but a 204 to a request with the name.
- The kit's `Button` has a `danger` variant (red, for what cannot be undone: leaving a group that goes with it); `packages/web/tests/contrast.test.ts` holds its colours in light and dark.
- A new required field in the session must also go into the sessions written
  by hand in `e2e/fixtures.ts`, `packages/web/src/session/api.test.ts`,
  the tests of Today, Trends, a metric's page, rest days, the sheet, the
  queue, "Your data", Wealth and its month, GitHub Trending, Settings, the
  sidebar, the time zone's check, groups, the chat, the assistant card,
  the device's copy, starting offline, signing out and deleted numbers, and
  `packages/web/src/components/switcher/quick-switcher.test.tsx`: 23 files
  of the web app's when step 14 added `leaderboardsHidden`, each named by
  `pnpm --filter @hearth/web typecheck`, and `e2e/fixtures.ts` by
  `tsc -p e2e/tsconfig.json`. The copy of the session a device keeps
  (`session/device-store.ts`) is read back as it was kept, unchecked: one
  kept before a release that added a field has none until the session is
  next read, so read a new field as absent or false there. Their
  `timeZone` is UTC, the zone every test's device is in: Playwright's
  `timezoneId` (`playwright.config.ts`), and `TZ`, which
  `src/test-setup.ts` sets for the unit tests and puts back after each, so
  that no test is asked about its device's zone. A test of a device
  elsewhere sets `TZ` itself (Node follows it at once) or `timezoneId`.
- Each person's days follow their own zone, saved on the server
  (`docs/quantified.md`, "Days, weeks and units"). `TimeZoneCheck` in the
  shell sends the browser's while they have none, once a visit, and asks
  on a device in another zone, once for that pair: "Keep" is remembered on
  the device, for that person (`session/kept-zones.ts`,
  `hearth.keptZones`). Zones are compared with `sameZone`
  (`lib/zone.ts`), since a browser may write one zone under another name
  (Chromium says "America/Buenos_Aires" for
  "America/Argentina/Buenos_Aires"). A page works out the person's today
  with `useToday(timeZoneOf(user))` (`lib/use-today.ts`), a date such as
  "2026-12-03" that changes at their midnight, never the device's; a date
  is written from it with `timeZone: "UTC"`, as `formatToday` does.
- Preferences that live on the server alone (zone, units, jin, currency)
  are saved with `useSaveMe` (`session/save-me.ts`), which puts the change
  in the session and reads it anew; the theme and language keep their own
  path in `PreferencesProvider`, since the browser keeps them too.
- What a device keeps (step 11) is `session/device.tsx`: one `Device` a page, made by `App` (a test passes its own, `new Device(memoryStore(), send)`), with the queue (`numbers/queue.ts`) and the copy a start offline draws from, in IndexedDB (`session/device-store.ts`: the database `hearth`, its stores `waiting` and `kept`), or in memory where there is none, as in jsdom. A harness that draws the shell, or a page that logs, needs a `DeviceContext`.
- A value or balances logged go through `useLog` (`numbers/log.ts`), never `postEntry` or `postBalances` themselves (but for a new account's first balance, which `wealth/account-dialog.tsx` sends right after defining the account: that needs the network, as defining any metric does): the queue keeps the log first, sends it only under its person's answered session (`show(userId, live)`), and the mutation answers how it ended (`kept`, `refused`, `waiting` or `signIn`) within `ANSWER_WAIT_MS`. Only an error in Hearth's own shape (`fromHearth`) is a refusal; anything else is no answer, and the log waits. `flush()` resolves after a run that started after the call, so a test may `await queue.flush()`. The queue passes `postEntry` and `postBalances` the person who logged (`loggedBy`, sent as `LOGGED_BY_HEADER`), which the server answers 401 under anyone else's sign-in; nothing else passes it. A page drops from its queue an entry the device held and holds no more (sent or forgotten in another tab), and keeps one the device never held.
- `SessionGate` starts from the device's copy when `/api/session` gets no answer, or none within `COPY_WAIT_MS`, and stays on it (`useSessionKept()`) until the server answers, asking again every `RECHECK_MS`, on `online` and when shown; nothing else is asked meanwhile (Today's query is not `enabled`). A query that must fail at once offline sets `networkMode: "always"`, which TanStack Query otherwise pauses; and it cancels a running fetch on a refetch only once the query has data, so a first request a network dropped is given up with `cancelQueries` before `refetchQueries`.
- Every request sends `X-Requested-With: XMLHttpRequest` (`session/api.ts`), so an ended sign-in answers 401, and `onAnswer` hears every status: the shell's `QueueBanner` says "Sign in again" with a link that loads the page anew, which Access answers with its sign-in. "Sign out" is `session/sign-out.ts`, which forgets the person on the device (waiting entries, copy, `forgetKept`, its `KEPT_KEYS`, session storage, caches, the worker) for `FORGET_WAIT_MS` at most, then leaves with `leaveFor` (`lib/reload.ts`, which tests mock): a new key the browser keeps for Hearth goes in `KEPT_KEYS`. Whether to ask first is `waitingToSend`, which reads the device again, since another tab may have kept entries the page has not seen.
- Once "Delete all my numbers" is done, `forgetDeletedNumbers` (`session/numbers-deleted.ts`) has the device forget the person's logs for their own space (`Queue.forgetSpace`: in its store and on the page, waiting or turned down, the one being sent given up by moving `turn`, so that its answer is not taken) and the metrics of their Today, and resets every query of their own space's numbers and Wealth and of their rest days; Hearth's other pages for that person in the browser do the same on the `BroadcastChannel` `NUMBERS_DELETED_CHANNEL`, and a page knows its own message by the ID it sent. A file the server sends is read whole through `request` (so a 401 is heard) and handed to the browser by `lib/save-file.ts`, which tests mock; jsdom saves nothing, so `e2e/your-data.spec.ts` reads the saved file.
- "Sign out" on Settings is a button, never a link to `/cdn-cgi/access/logout`, which opened in a new tab ends the session with nothing forgotten. The not-member screen's stays a link: whoever it shows was never let in (Hearth never removes a user), so the copy and the queue on the device are someone else's, which a sign-out leaves. `signOut` tells Hearth's other pages in the browser on the `BroadcastChannel` `SIGN_OUT_CHANNEL`, and `followSignOuts` (in `DeviceProvider`) takes a page whose queue shows that person out too, without telling again; a page hears its own message, which `device.isLeaving()` turns away. Once `forget` began, a device keeps no copy, so a late answer (a save's, and the session read anew after it) cannot put one back.
- `SessionGate` leaves the copy once the session is answered `not_a_member`: the copy is someone else's, and the not-member screen shows, as it does when that answer is quick.
- The top bar (`components/shell/page.tsx`) draws a screen's `note` (Today's date) before its `tag` (Today's "Offline", a group's name), since the tag takes the room left: drawn after the tag, the note was pushed to the far end of the bar, beside the buttons.
- Today drawn from the copy (no answer to the session, or to Today for want of a network) says "Offline" and "Hearth cannot reach the server", with a tile for each kept metric under "Your metrics": its definition alone, no value, streak or line, and no Wealth, "This week" or GitHub Trending. Its +1 has no Undo, which is for an entry the server has; a tile says what of it waits on the device ("Waiting to send: 7.5 h") while the queue is stuck or Hearth runs on the copy. Today keeps its answer's metrics in the copy only when `spaceId` is the drawn person's own space: a page left open after someone else signed in is answered as them.
- A unit test of a slow start fakes timers with `shouldAdvanceTime: true` (`session/offline.test.tsx`), so that testing-library's `waitFor` still runs; `vi.useFakeTimers({ toFake: ["Date"] })` fakes the clock alone, so a component's timers stay real.
- A test that the queue is tried again on a trigger (back online, shown again, an answer after a 401) keeps real timers and waits a second at most (`session/device.test.tsx`): only the trigger can send before `RETRY_MS`, so a test that advances fake timers past it proves nothing of the trigger.
- The only breakpoint is `md`, 760px (`styles/index.css`): `sm:`, `lg:`
  and their `max-` forms build nothing, silently. Use `max-md:` for phones,
  or a container query on the shell's content column, which leaves out the
  sidebar (`@min-[640px]/main:`, as Today's tiles, a metric's figures and
  GitHub Trending's languages do). Text sizes are `2xs` to `xl` alone
  (`text-2xl` is drawn at the size around it), and radii and shadows are
  the theme's own names: `tests/theme-classes.test.ts` finds any class in
  `src` that names one the theme does not define.
- The kit's `Input` is as wide as its place unless its `className` gives a
  width of its own (`w-28`, `w-auto`), never both: `cx` only joins classes,
  and of two widths the stylesheet's order picks, where `w-full` comes
  last. A `Row` (`ui/rows.tsx`) is never squeezed below its content: in
  `Rows` of a greatest height, which scroll, rows otherwise shrink to their
  least height and their lines run over the next.
- A line of parts that may wrap (an entry's value · day · category) holds
  each part in an `inline-block`, so it breaks between them; a day inside
  running text keeps its spaces as non-breaking ones and, in Chinese, is
  kept whole by `break-keep` (`wrap-anywhere` for a word too long for the
  line): never "2026年12" and "月2日". `e2e/today.spec.ts` counts the lines
  of each in Chinese.
- The UI kit is `packages/web/src/ui`. Tailwind finds the classes it builds
  by reading the files of `packages/web`: a class used in a file it does
  not read is silently missing from the stylesheet; unit tests do not
  notice, only the end-to-end tests (`e2e/shell.spec.ts`, "styles the UI
  kit") and your eyes do.
- Icon and colour names are listed in `src/ui/palette.ts` (`ICONS`,
  `COLORS`), which imports nothing, so that the contrast test, run in Node,
  reads it. A new icon also needs its Lucide icon in `src/ui/icon.tsx` (a
  type error until then); a new colour needs a `--hearth-app-*` token in
  light and dark (`packages/web/tests/contrast.test.ts` fails until then),
  and the same name in `METRIC_COLORS` (`packages/shared`), the colours a
  metric may have on the server, which `src/ui/palette.test.ts` holds equal.
- The kit's `Segmented` has no fixed height: labels that one row does not
  hold side by side wrap inside their buttons, in lines of like length
  (`text-balance`), and the row grows with them (a group's "Who sees it"
  in English, in a dialog 460 px wide: at a fixed height the second line
  hung out of the row). `e2e/assistant-card.spec.ts` measures it.
- What stands under the chat's centred greeting sets `text-left` itself: a
  card whose words took two lines read centred over a button at its edge.
