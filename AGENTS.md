# Hearth: notes for agents

Keep this file short, about 100 lines, and true. It is read at the start of
every session, so every line here is paid for each time. The details live in
`docs/notes/`, one file per area: read the one for what you touch, and write
what you learn there, as one line.

## What this is

Hearth is spaces, groups and the chat with each person's own model, on a
server one owner runs for their family (`docs/chat.md`), while the numbers
it is to keep are built (`docs/quantified.md`). There is no platform of
apps: it was deleted in December 2026. This repository is all of Hearth:
public, MIT. Beside it on the server lies `hearth-data` (private, the
owner's content, for later). The database file and secrets live in
neither.

## Rules that must not be broken

- **Nothing personal in this repository**, in files, commit messages or pull
  requests: no real domain, email address, server path, or real data. Use
  `example.com` and sample data only.
- **No secrets in Git.** Secrets come from a config file on the server.
- **Only Hearth's own code runs**, on the server and in the browser.
- **Every row of data carries a space ID and the ID of the user who created
  it.** Never write a query that is not scoped to a space.
- **Every interface string exists in English and Simplified Chinese.**
  Content typed by users is never translated.
- **Discuss before large changes.** The owner agrees on direction first, and
  reviews work through pull requests into `main`.

## Decisions already made

- TypeScript throughout; React with Vite; a small Node server on Hono; SQLite; Tailwind CSS with shadcn/ui-style components.
- The look is "A · Clean": blue-grey surfaces, white cards with a hairline border, one blue accent, one icon colour per app.
- Cloudflare Access signs people in. The app has no login page; it verifies the signed identity header, behind one small interface.
- Deployment is pull-based: a timer on the server builds `main` of `hearth` and switches over only if the build succeeds.
- On phones the tab bar is Home, Search, Me.

## Where it stands

The first build order was built and reviewed: the app shell, mini-apps
written against the SDK and built into each release from a second
repository, the grocery list, jobs with GitHub Trending, and a connector
for Claude, whose switches stay and now govern each person's model in the
chat (each space's owners choose Off, Read only or Read and change). Then
apps made in the chat with each person's own model, built-in apps, an app
center and Money, accounts in dollars and yuan. In November 2026 the owner
removed the connector and the old framework. In December 2026 the owner
approved `docs/quantified.md`: Hearth becomes a family's numbers over time,
in the build steps it lists. Step 1 deleted the app center; step 2 the
apps, with their data but Money's and GitHub Trending's, held until their
own pages take them over ("Held until moved" there). The chat only talks
until step 13 gives it tools again. The history is in git.

## Layout

| Folder | Holds |
|---|---|
| `packages/shared` | The API contract: types and schemas for server and web. Change it first. |
| `packages/sdk` | `@hearth/sdk`: the UI kit the web app is drawn with (until step 3 moves it into `packages/web`), and the deleted apps' manifest rules. |
| `packages/server` | The Hono server: database, identity, `/api`, the chat (`src/model`), groups and their people (`src/groups`), the assistant's switches, the way out to other hosts (`src/outbound.ts`). |
| `packages/web` | The React app: shell, pages, the chat, `src/i18n` (English and Chinese). |
| `e2e` | Playwright end-to-end tests. |
| `deploy` | The deploy script, its tests, systemd units. |
| `docs` | `architecture.md`, `chat.md`, `quantified.md` (the build steps), `self-hosting.md`, `notes/`. |

## Commands (Node 22, pnpm 10, from the root)

| Command | Does |
|---|---|
| `pnpm install` | Install dependencies. |
| `HEARTH_AUTH=dev HEARTH_OWNER_EMAIL=you@example.com pnpm dev` | Server (4310) and web (5173), sign-in off. |
| `pnpm --filter @hearth/server exec vitest run <file>` | One test file; likewise `@hearth/web`, `@hearth/shared`, `@hearth/sdk`. While working, run the narrowest test that covers the change. |
| `pnpm check` | Everything: types, lint, unit tests, the deploy script's tests. CI runs it on every pull request. |
| `pnpm build`, then `pnpm e2e` | End-to-end tests of the built app. |

## Notes by area: read before you touch it

| File | About |
|---|---|
| `docs/notes/layout.md` | Every folder and command in full. |
| `docs/notes/server.md` | Groups, the people route, what the deleted apps left, refusals, the process, the way out to other hosts. |
| `docs/notes/web.md` | The web app: the session, the dashboard stub, dialogs, the UI kit, the two languages. |
| `docs/notes/e2e.md` | The Playwright tests and the servers they share. |
| `docs/notes/deploy.md` | The deploy script. Read all of it before changing one line. |
| `docs/notes/chat.md` | The chat, each person's model and the assistant's switches. |

## What bites everywhere

- `deploy/hearth-deploy.sh` on `main` is live code: a server runs it about a minute after a merge.
- Nothing automated may reach an outside host, a real model or Cloudflare. Tests answer from stand-ins.
- Every interface string goes in both `packages/web/src/i18n/en.ts` and `zh.ts`; a missing key is a type error.
- The held tables are named only in `db/migrations.ts` and `groups/members.ts` (`deleteGroup` and `held`); a test reads the source.
- A migration must work on a copy of real data, where the deploy tries each release first. Never change one that has shipped; a table nothing needs is dropped by a new migration, children first, in the release whose code stops using it.
- TypeScript stays on version 6 until `typescript-eslint` supports 7.
