# Notes: the web app

The React app in `packages/web`: the session, the dashboard while it is a stub, dialogs, the UI kit it is drawn with, the two languages. The chat is in `docs/notes/chat.md`.

Notes for whoever changes this part, people and agents alike. They are read when needed, not at the start of every session: add what you learn as one line, and correct a note in the change that makes it untrue.

- Every interface string goes in both `packages/web/src/i18n/en.ts` and
  `zh.ts`; a missing key is a type error. Every Chinese string must hold
  Chinese text (an i18n test), so what is punctuation alone stays in code:
  `joinNames` (`packages/web/src/i18n/index.ts`) joins names that are the
  same in both languages, such as host names, with ", " or "、". Words in
  [brackets] name a page and are drawn as a link to it by `LinkedText`
  (`packages/web/src/components/linked-text.tsx`), wherever they fall in
  each language; an i18n test checks that both languages mark the same
  link. A string with brackets must be drawn with `LinkedText`.
- Home is a stub until Today takes its place (`pages/dashboard.tsx`,
  `docs/quantified.md`, "What goes"): the date, the chat, and a note for
  each thing that comes back, drawn from the session's `held`: Money's to
  whoever is in a space that holds it (`dashboard.moneyBack`), GitHub
  Trending's to whoever's own space holds it (`dashboard.comingBack`). A
  group's GitHub Trending is never marked. Each note is a card with
  `data-held-note`, which the end-to-end tests find it by.
- Hearth has no apps since December 2026: the sidebar leads to the
  dashboard, the chat and Settings, the phone's tab bar is Home, Search and
  Me, and the quick switcher finds pages and actions. The session still
  carries `apps` (always `[]`) and each space's `canAddApps` (always
  `false`) for one release; nothing in the web app reads them.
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
- The kit's `Dialog` closes itself when it is taken off the page while open (a parent that draws it only while some state is set), so the browser gives focus back to what had it. When that control goes too, as a deleted conversation's delete button does, move focus to something that stays, in an effect once it is gone (`chat.tsx`, `refocus`).
- When the person is a group's only member, Leave in `groups/groups.tsx` (`DeleteGroupForm`) deletes the group: it lists what goes (Money's data, kept for Wealth, when the people route's `held` counts any; the person's conversations; `pendingInvitations` from the session) and enables its red button only once the name typed, trimmed and case for case, matches and `held` is known. It reloads the session alone (`useGroupChange(null, …)`), since the group's people now answer 404, and the Groups card says the group was deleted and takes the focus. The session is not loaded again on focus, so the dialog can open in the wrong form: the server refuses (409 `conflict` for a name sent by someone not alone, `confirm_required` for a plain leave by someone alone), the session reloads, and `LeaveGroup` changes form in place, dropping the old refusal in a layout effect (`leave.reset()`, which also detaches a request still settling) and saying what changed (`groups.notAlone`, `groups.nowAlone`). Never call `onDeleted` on anything but a 204 to a request with the name.
- The kit's `Button` has a `danger` variant (red, for what cannot be undone: leaving a group that goes with it); `packages/web/tests/contrast.test.ts` holds its colours in light and dark.
- A new required field in the session must also go into the sessions written
  by hand in `e2e/fixtures.ts`, `packages/web/src/session/api.test.ts`,
  the dashboard's, sidebar's, groups' and assistant card's tests, and
  `packages/web/src/components/switcher/quick-switcher.test.tsx`.
- The kit's components live in the SDK but their styles are built by the web
  app: `@source` in `packages/web/src/styles/index.css` makes Tailwind read
  `packages/sdk/src/web`. A class used in a file Tailwind does not read is
  silently missing from the stylesheet; unit tests do not notice, only the
  end-to-end tests and your eyes do.
- `resolve.dedupe` in `packages/web/vite.config.ts` gives the kit, which
  lives outside this package, this package's React: without it the page
  would hold two.
- Icon and colour names are listed in the SDK (`APP_ICONS`, `APP_COLORS`).
  A new icon also needs its Lucide icon in `packages/sdk/src/web/icon.tsx`
  (a type error until then); a new colour needs a `--hearth-app-*` token in
  light and dark (`packages/web/tests/contrast.test.ts` fails until then).
- The SDK has two type-check projects, because only the kit may use the
  browser: `packages/sdk/tsconfig.json` (everything but `src/web`, no DOM
  types) and `packages/sdk/src/web/tsconfig.json`. Its unit tests likewise
  run as two vitest projects, Node and jsdom.
