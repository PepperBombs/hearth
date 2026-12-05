# Hearth: notes for agents

Keep this file short, about 70 lines, and true: it is read at the start of
every session. The details live in `docs/notes/`, one file per area: read
the one for what you touch, and write what you learn there, as one line.

## What this is

Hearth is spaces, groups and the chat with each person's own model, on a
server one owner runs for their family (`docs/chat.md`), while the numbers
it is to keep are built (`docs/quantified.md`): their tables and routes are
Hearth's own, and of their pages Today, Trends, each metric's and Wealth's
are built, with GitHub Trending's in each person's own space. There is no
platform of apps: it was deleted in December 2026. This repository is all
of Hearth: public, MIT. The database file and secrets live outside it.

## Rules that must not be broken

- **Nothing personal in this repository**, in files, commit messages or pull requests: no real domain, email address, server path, or real data. Use `example.com` and sample data only.
- **No secrets in Git.** Secrets come from a config file on the server.
- **Only Hearth's own code runs**, on the server and in the browser.
- **Every row of data carries a space ID and the ID of the user who created it.** Never write a query that is not scoped to a space.
- **Every interface string exists in English and Simplified Chinese**, in both `packages/web/src/i18n/en.ts` and `zh.ts` (a missing key is a type error). Content typed by users is never translated.
- **Discuss before large changes.** The owner agrees on direction first, and reviews work through pull requests into `main`.

## Decisions already made

- TypeScript throughout; React with Vite; a small Node server on Hono; SQLite; Tailwind CSS with shadcn/ui-style components.
- The look is "A · Clean": blue-grey surfaces, white cards with a hairline border, one blue accent, one icon colour per metric.
- Cloudflare Access signs people in. The app has no login page; it verifies the signed identity header, behind one small interface.
- Deployment is pull-based: a timer on the server builds `main` of `hearth` and switches over only if the build succeeds.
- On phones the tab bar is Home, Search, Me.

## Where it stands

`docs/quantified.md` is the plan the owner approved: Hearth becomes a
family's numbers over time, in the build steps it lists. Steps 1 to 13 are
built: `/` is Today (`packages/web/src/numbers`), which starts and logs
offline (`src/session/device.tsx`); Me's "Your data" downloads or deletes
one's own numbers; the chat logs and reads numbers at each metric's own
level, with Undo. Migration 15 moved Money's data into Wealth, 17 each
person's GitHub Trending into a page of its own, 18 dropped the platform's
last tables. Step 14, the leaderboard, is next. The history is in git.

## Layout, and the notes to read before you touch it

| Folder | Holds | Notes |
|---|---|---|
| `packages/shared` | The API contract: types and schemas for server and web. Change it first. | `docs/notes/server.md` |
| `packages/server` | The Hono server: database, identity, `/api`, the chat (`src/model`), groups and their people (`src/groups`), numbers (`src/numbers`), Wealth (`src/wealth`), GitHub Trending (`src/github`), the assistant's switches, the way out to other hosts (`src/outbound.ts`). | `docs/notes/server.md`; the chat, `docs/notes/chat.md`; numbers, `docs/notes/numbers.md`; GitHub Trending, `docs/notes/github.md` |
| `packages/web` | The React app: shell, pages, the chat (`src/chat`, `src/pages/chat.tsx`), Today, Trends, a metric's page, rest days, Your data, charts and the sheet (`src/numbers`), Wealth (`src/wealth`), GitHub Trending (`src/github`), the UI kit (`src/ui`), `src/i18n` (English and Chinese). | `docs/notes/web.md`; the chat, `docs/notes/chat.md` |
| `e2e` | Playwright end-to-end tests. | `docs/notes/e2e.md` |
| `deploy` | The deploy script, its tests, systemd units. | `docs/notes/deploy.md`: all of it before changing one line |
| `docs` | `quantified.md` (the plan), `architecture.md`, `chat.md`, `self-hosting.md`, `notes/`. | |

## Commands (Node 22, pnpm 10, from the root)

| Command | Does |
|---|---|
| `pnpm install` | Install dependencies. |
| `HEARTH_AUTH=dev HEARTH_OWNER_EMAIL=you@example.com pnpm dev` | Server (4310) and web (5173), sign-in off. The ports are fixed: a dev server left running keeps the next from starting. |
| `pnpm --filter @hearth/server exec vitest run <file>` | One test file; likewise `@hearth/web` and `@hearth/shared`. While working, run the narrowest test that covers the change. |
| `pnpm check` | Everything: types, lint, unit tests, the deploy script's tests. CI runs it on every pull request. |
| `pnpm e2e` | End-to-end tests. They build the web app and the server themselves. |

## What bites everywhere

- `deploy/hearth-deploy.sh` on `main` is live code: a server runs it about a minute after a merge.
- Nothing automated may reach an outside host, a real model or Cloudflare. Tests answer from stand-ins.
- Who may see a number is decided in one place, `SEEN` (`src/numbers/seen.ts`), read with `detail = 'all'` everywhere but the leaderboard. Add no second one.
- SQL about numbers lives in `src/numbers/*.ts` alone, GitHub Trending's in `src/github/store.ts`; a test reads the source.
- A person's "today" is their own: work it out with `src/days.ts` in the zone `timeZoneOf` gives, never in the server's own zone.
- A migration must work on a copy of real data, where the deploy tries each release first. Never change one that has shipped; a table nothing needs is dropped by a new migration, children first, in the release whose code stops using it.
- TypeScript stays on version 6 until `typescript-eslint` supports 7.
