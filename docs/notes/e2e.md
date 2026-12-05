# Notes: the end-to-end tests

The Playwright tests in `e2e`: the stand-in for `/api`, and the copies of the real server they share. `playwright.config.ts` says how they run.

- `e2e/fixtures.ts` stands in for `/api`, and its header says what it
  answers. A test reads what was sent in `groupChanges` and `chatRequests`,
  and `ownAFamily` gives it a ready family. Where a test depends on it, it
  does as the server does: a group's only member leaving deletes it once
  `confirm` is its name (else 409 `confirm_required`), anyone else leaving
  with a name gets 409 `conflict`, and a personal space's people are 409.
  The person's own GitHub Trending is `github` (none set: turned off,
  never run; `sampleGithub()` gives it on, following Rust, with three
  repositories a list). Each space's Wealth is
  `wealth` (none set: no account and an empty month; `sampleWealth()` gives
  two accounts and a month of Spending in yuan against a food budget), its
  accounts, Spending and Income answer `GET .../metrics`, `entries` holds a
  metric's entries by its ID (none where a test set none), and `myEntries`
  is what a person logged in a group's Wealth, which leaving with
  `deleteMyEntries` deletes. An earlier month's Spending and Income
  (`?month=2026-11`) is `wealthMonths` (none set: its budgets alone), and
  the balances of a day for "Update balances" are each account's balance
  from its day on.
- The person's numbers in the stand-in (step 10) are `numbers`, a space's
  metrics that are not Wealth's, by space ID (none set: none, so `/` is a
  first visit's Today), their entries in `entries`, and `restDays`;
  `numberChanges` holds each change asked of them, as "METHOD path body".
  Today, a metric's days and its streaks are worked out by
  `e2e/numbers-stand-in.ts`, a plain copy of the server's rules, which also
  gives a test `dayIn` (a date in a zone, as the server works it out),
  `addDays`, `metricOf` and `entryOf`; `giveSampleNumbers()` fills the
  person's own space with two months of a sample, to their today. A test
  of the person's own today puts the session's `timeZone` and the
  browser's `timezoneId` far apart (`today.spec.ts`: 25 hours, so their
  dates always differ), and accepts the day `dayIn` gives before or after
  the action, since a midnight may pass.
- A phone test checks that nothing reaches past the screen's edge with
  `expectNothingPastTheEdge` (`e2e/fixtures.ts`), never with the document's
  width: the shell clips and the content area scrolls by itself, so the
  document never grows. A part meant to scroll sideways by itself is named
  in its `scrollers`: what is inside it is left to it, and it must fit
  itself. The shell has none today.
- The tests against the real server are `real-server.spec.ts`,
  `chat-history.spec.ts` and `github.spec.ts` (`REAL_SERVER_TESTS`). They share the owner's
  preferences, model and spaces, so the "server" project runs them in one
  worker, one file after another. The first page they load sets the
  owner's time zone from the browser, UTC, with a `PATCH /api/me` of its
  own: a test that waits for its own save must not take that one
  (`savePreferences` skips it). A test there that changes the owner's
  model, the assistant's switch of a space or its conversations puts them
  back when it ends, as the Wealth test does its accounts and the rate,
  having first checked the owner's own Wealth holds none, Lin's spending
  test her Spending, her language and her place in its group, and Lin's
  test of Today the metrics it made, her language and her zone (which is
  never unset: a person who had none is left in UTC) and its group, which
  the owner then leaves. A group a test creates stays for the tests after
  it unless its only member leaves it, which deletes it with the typed
  name: give it a name of its own and do not count groups.
- Three copies of the real server run: the owner's, a family member's (Lin,
  `MEMBER_URL` in `e2e/servers.ts`) and a stranger's. The owner's and Lin's
  share one database file in the system's temporary folder (`SHARED_DB`),
  deleted whenever the owner's copy starts, so that a test can be two
  people on one server. The file of stand-in answers for requests to other
  hosts (`STAND_INS`) lies beside it and goes with it: a test writes it
  whole with `writeStandIns`, and until then every such request fails as
  the network would. No copy reaches a real host. `github.spec.ts` answers
  GitHub's search by the text of each query, and needs the servers
  started afresh: a look starts a run at most once an hour, and the owner's
  and Lin's GitHub Trending last as long as the shared database. It turns
  both off again when it ends.
- The chat of every copy asks `e2e/model-stand-in.ts`, never a real model.
  It answers `POST /chat/completions` alone, with "Noted: " and the
  person's last message as the server sent it, but for two requests (step
  13), which it answers with a tool where the server offers it: "slept "
  and a number calls `log` with that many hours on the first metric of
  kind sleep in the prompt, and "How was my week", or "How was my Sleep
  this week?" as "Ask about this" writes it, calls `read_numbers` on
  every metric the prompt marks "log and read", from the Monday of the
  week before to today. It then says what the server answered: "Logged
  7.5 hours of sleep.", "Not logged: " and the refusal, "Read 1 metric
  from 2026-11-23 to 2026-12-01: 1 day with a value.", "Not read: " and
  the refusal. Its calls all have one ID, as a provider's may. It answers
  400 to an empty list of tools, and to `tool_choice` without them. Every
  copy has the same `HEARTH_SECRET`, so Lin's copy opens the keys the
  owner's sealed. A test may save any OpenAI-compatible model in Settings
  (`https://api.example.com/v1`, a made-up key): nothing reaches that
  host.
- `chat-history.spec.ts`'s test of the tools gives the owner a model, their
  own space the level Read and change and one Sleep, asks through the
  page and reads what was kept through `/api`, and puts all of it back
  when it ends. It first checks that the owner keeps no Sleep there, since
  the stand-in logs to the first it finds: a test against the real server
  that gives the owner a Sleep deletes it when it ends. It is step 13's
  "Done when", through the pages: the example sent, the line and its Undo,
  the level set in the metric's settings, "Ask about this", the Assistant
  card's list, and Undo last, since what comes before needs the entry.
- The stand-in `/api` answers a message as its own made-up model does,
  "Noted: " and the message, but for "slept " and a number ("睡了 " too,
  the Chinese example), which it logs as the real server's stand-in does:
  450 minutes for 7.5 on the space's first open Sleep that is not Hidden,
  where the space is at Read and change, with the "action" event before
  the text and the action kept in the conversation (`logSleep` in
  `fixtures.ts`). A test gives the space that Sleep itself (`giveSleep` in
  `chat.spec.ts`); without one the answer is "Noted: " as before.
- A line of what the model did is found by its kind
  (`[data-action="number_logged"]`); its text holds no-break spaces inside
  a value and a day, which `toHaveText` with a string reads as spaces and
  a regular expression matches with `\s`. Its day is the person's today,
  so a test matches it by shape (`\w{3},\s\w{3}\s\d{1,2}`), never by
  a date.
- `e2e/screenshots.spec.ts` takes screenshots to look at, not a test: it
  runs only with `HEARTH_SHOTS_DIR` set to the folder they go in, on a
  desktop and Playwright's iPhone 13, in light and dark, English and
  Chinese, at two device pixels to a CSS pixel (`HEARTH_SHOTS_SCALE=1` for
  one). Today, Trends, a metric's page and rest days are drawn with
  `giveSampleNumbers()`, and Today once more as a first visit; Wealth with
  its dialogs (an account, Update balances) and the rate's form. Step 11's
  states (`--grep "offline|ended with nothing"`): Today offline from the
  copy, with and without kept metrics, the sheet and +1 logging into the
  queue, the banner waiting, asking to sign in again (on a start too) and
  saying what Hearth turned down, Wealth's balances waiting, and signing
  out with entries unsent; a test makes a state by routing `/api` to
  `noNetwork`, `signInEnded` (401) or `turnedDown`. Step 12's
  (`--grep "Your data"`): Me's "Your data" card, downloading and a
  download that failed, the dialog of "Delete all my numbers" before and
  after its tick, deleting and a deletion that failed, then the card,
  Today, Trends and Wealth once all was deleted. Step 13's
  (`--grep "the chat for numbers"`): the chat's greeting with its
  examples, in a group too, an example in the box, what the model did
  with Undo and after it, a metric's page with "Ask about this" and its
  level, the question in the box, Wealth's dialogs with the level, a
  group's among them, and the Assistant card's list; and in a second
  test the chat as it happens (a number logged, the same refused, Undo),
  each sentence a card holds (`giveCards`: kept conversations whose
  entries stand as the model left them, so Undo shows), an Undo gone and
  one failed, the chat held back (a space off, a member, no model), and
  the Assistant card as a member reads it. There the model answers in
  the drawn language (`api.modelSays`), a turn is the test's own with
  `modelTurn`, and a conversation longer than the screen is taken with
  the screen grown by what its Messages region scrolls (`wholeChat`: the
  chat is a page that fills the screen, so `whole` finds nothing to
  grow). Every form
  of the charts and the number sheet is drawn side by side on
  `packages/web/shots.html` (`src/shots/`, made-up numbers for the person
  `ownAFamily` signs in), which `vite.config.ts` builds only while
  `HEARTH_SHOTS_DIR` is set, so no release holds it. `--grep` takes one
  test of it (`pnpm e2e e2e/screenshots.spec.ts --grep "Today, Trends"`).
  Since the content area scrolls by itself, a part longer than the screen
  is taken with the screen grown to fit it (`whole`).
- "Your data" (step 12): the stand-in answers `GET /api/me/numbers.csv` with `numbersFileOf` (`e2e/numbers-stand-in.ts`, the server's file as it writes it) and `DELETE /api/me/numbers` as the server does it; `your-data.spec.ts` takes the file with `page.waitForEvent("download")` and reads it from `download.path()`, and reads what the device keeps with `onDevice` (`fixtures.ts`), which `offline.spec.ts` uses too.
- Playwright's `serviceWorkers: "block"` (the default in `playwright.config.ts`) keeps the service worker away from every test but those that need it, `install.spec.ts` and `offline.spec.ts`, which allow it (`test.use({ serviceWorkers: "allow" })`).
- `offline.spec.ts` (step 11) loads Hearth once, waits for the worker to take the page and for the copy in IndexedDB (`onDevice` reads the page's database), then goes offline with `context.setOffline(true)` and only then `page.unroute("**/api/**")`, since a request between the two would reach the preview's proxy; it comes back with `api.install(page)` before `setOffline(false)`. The stand-in's `loseEntryAnswers` aborts the answer to that many entries once kept, as a connection that drops on the way back, so the device sends the entry again with its key.
- With the worker in control, Chromium now and then sends a GET to `/api` that Playwright neither reports nor routes, offline too: with no server on 4310 (`HEARTH_E2E_SERVER=0`) the preview prints `http proxy error ... ECONNREFUSED`, which is harmless. A test counts what the stand-in answered, never every request the page made.
- `pnpm e2e` builds the web app and the server itself, and runs every test
  in `e2e`; `pnpm e2e e2e/github.spec.ts` runs one spec alone. Outside CI, Playwright uses a server that already answers on one
  of its ports (4173 to 4177) instead, and builds nothing for it: stop one
  left from an earlier run.
