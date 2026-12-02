# Notes: the end-to-end tests

The Playwright tests in `e2e`: the stand-in for the server, and the copies of the real server they share.

Notes for whoever changes this part, people and agents alike. They are read when needed, not at the start of every session: add what you learn as one line, and correct a note in the change that makes it untrue.

- The stand-in in `e2e/fixtures.ts` answers the session, the person's
  preferences, groups and the chat. Its session lists no apps (Hearth has
  none since December 2026); a test marks a space as holding what the
  deleted apps left with `held`, and the dashboard's notes follow. It keeps
  groups: the people of each, as the people route gives them to owners
  (`groups`: members with addresses, invitations, `held`), the people it
  knows (`people`), `ownAFamily` for a ready family, and records their
  changes in `groupChanges`. Its only member leaving deletes a group, as
  the server does, once `confirm` is its name (else 409
  `confirm_required`), and anyone else leaving with a name gets 409
  `conflict`; the session gives a group's owners `pendingInvitations` from
  `groups`. The people of a group it was given none for are drawn from the
  session; a personal space's are 409, as on the server. For the chat it
  answers the person's model (`model`, null until a test sets one), their
  conversations in each space (`chats`: listed, read and deleted, 404 for a
  space or conversation not theirs) and `POST /api/chat`, whose made-up
  model answers "Noted: " and the message, keeping both and recording the
  request in `chatRequests`.
- The end-to-end tests against the real server share one server. A group a
  test creates stays for the tests after it unless its only member leaves
  it, which deletes it with the typed name (`real-server.spec.ts`): give it
  a name of its own and do not count groups.
- A phone test checks that nothing reaches past the screen's edge with
  `expectNothingPastTheEdge` (`e2e/fixtures.ts`), never with the document's
  width: the shell clips and the content area scrolls by itself, so the
  document never grows. A part meant to scroll sideways by itself is named
  in its `scrollers`: what is inside it is left to it, and it must fit
  itself. The shell has none today.
- The end-to-end tests start three copies of the real server: the owner's,
  a family member's (Lin, `MEMBER_URL` in `e2e/servers.ts`) and a
  stranger's. The owner's and Lin's share one database file in the system's
  temporary folder (`SHARED_DB`), deleted whenever the owner's copy starts,
  so that a test can be two people on one server. Every copy answers the
  requests it makes to other hosts from one file of stand-in answers beside
  that database (`STAND_INS`, `HEARTH_FETCH_STANDINS`), so it goes when the
  owner's copy starts: a test writes it whole with `writeStandIns`, and
  until then every request fails as the network would. Nothing makes one
  until GitHub Trending's searches come back. No copy reaches a real host.
- The chat of every copy of the real server asks a stand-in model, never a
  real one: `e2e/model-stand-in.ts`, a small Node server that
  `playwright.config.ts` starts on `MODEL_PORT` (`e2e/servers.ts`, the port
  after Lin's) and every copy is given as `HEARTH_MODEL_STANDIN`, with a
  `HEARTH_SECRET` of their own that seals the keys the tests save (the same
  in every copy, so Lin's copy opens what the owner's sealed). It answers
  `POST /chat/completions` alone, with "Noted: " and the person's last
  message as the server sent it, calling no tool, and 400 to a request that
  carries `tools` or `tool_choice`, which Hearth's chat no longer sends. A
  test may save any OpenAI-compatible model
  in Settings (`https://api.example.com/v1`, a made-up key): nothing reaches
  that host.
- The tests against the real server are `real-server.spec.ts` and
  `chat-history.spec.ts` (`REAL_SERVER_TESTS`); they share the owner's
  preferences, model and spaces, so the "server" project runs them in one
  worker, one file after another. A test there that changes the owner's
  model, the assistant's switch of a space or its conversations puts them
  back when it ends. GitHub Trending's and Money's tests there come back
  with their pages (steps 6 and 8 of `docs/quantified.md`).
- Playwright's `serviceWorkers: "block"` (the default in `playwright.config.ts`) keeps the service worker away from every test but the one that checks it, which allows it (`test.use({ serviceWorkers: "allow" })`).
- `pnpm e2e` builds the web app and the server itself, and runs every test in `e2e`. The tests of the mini-apps of another repository, `e2e/mini-apps` and `pnpm e2e:mini-apps`, went with the mini-apps framework in November 2026.
