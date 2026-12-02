/**
 * The addresses the end-to-end tests use. Shared by playwright.config.ts,
 * which starts the servers, and by the tests that need a second address.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const base = Number(process.env.HEARTH_E2E_PORT ?? 4173);

/** The built web app on its own, served by `vite preview`. Tests answer /api themselves. */
export const WEB_PORT = base;
export const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

/** The real server, with sign-in switched off and every request treated as the owner. */
export const OWNER_PORT = base + 1;
export const OWNER_URL = `http://127.0.0.1:${OWNER_PORT}`;
export const OWNER_EMAIL = "owner@example.com";

/** A second copy of the real server that treats every request as someone who was never invited. */
export const GUEST_PORT = base + 2;
export const GUEST_URL = `http://127.0.0.1:${GUEST_PORT}`;
export const GUEST_EMAIL = "guest@example.com";

/**
 * A third copy that treats every request as a member of the owner's
 * family: Lin, whom the owner invites. It works on the owner's database, so
 * the two copies are two people on one server. The stranger's copy keeps a
 * database of its own, in memory.
 */
export const MEMBER_PORT = base + 3;
export const MEMBER_URL = `http://127.0.0.1:${MEMBER_PORT}`;
export const MEMBER_EMAIL = "lin@example.com";

/**
 * A stand-in for every person's model (e2e/model-stand-in.ts): a small
 * server on this machine that answers OpenAI's chat completions, so that
 * the chat of every copy works with no real model and no outside host.
 * Each copy asks it in place of the model a person chose
 * (HEARTH_MODEL_STANDIN, which only a server in dev mode accepts).
 */
export const MODEL_PORT = base + 4;
export const MODEL_URL = `http://127.0.0.1:${MODEL_PORT}`;

/**
 * The secret that seals the model keys the tests save: the same in every
 * copy, so that a key the owner's copy saved opens in the member's. Made
 * up, and for these tests only.
 */
export const TEST_SECRET = "for-end-to-end-tests-only-not-a-real-secret";

/** The database the owner's and the member's copies share: a fresh file each time the owner's copy starts. */
export const SHARED_DB_DIR = join(tmpdir(), `hearth-e2e-${base}`);
export const SHARED_DB = join(SHARED_DB_DIR, "hearth.db");

/**
 * The stand-in answers for every request the server makes to an outside
 * host (packages/server/src/outbound.ts, HEARTH_FETCH_STANDINS), in every
 * copy: one file, beside the owner's and the member's database, so that it
 * goes when the owner's copy starts. Until a test writes it with
 * `writeStandIns`, every such request fails as the network would, so no
 * copy reaches a real host. Nothing makes one until GitHub Trending's
 * searches come back (docs/quantified.md, step 8).
 */
export const STAND_INS = join(SHARED_DB_DIR, "stand-ins.json");

/** Shown as the build version by every copy. */
export const SERVER_VERSION = "e2e";

/** Set HEARTH_E2E_SERVER=0 to leave the real server out and run only the tests that answer /api themselves. */
export const WITH_REAL_SERVER = process.env.HEARTH_E2E_SERVER !== "0";

/**
 * The command that starts one copy of the built server, serving the built
 * web app, with sign-in switched off: every request it answers is from
 * `devUser`. The server's owner is always OWNER_EMAIL.
 *
 * It reaches no outside host: the file of stand-in answers, STAND_INS,
 * answers every request it makes (HEARTH_FETCH_STANDINS, which only a
 * server in dev mode accepts), and its chat asks the stand-in model at
 * MODEL_URL, whatever model a person chose (HEARTH_MODEL_STANDIN, likewise).
 */
export function realServerCommand(port: number, devUser: string, database = ":memory:"): string {
  return [
    "HOST=127.0.0.1",
    `PORT=${port}`,
    "HEARTH_AUTH=dev",
    `HEARTH_OWNER_EMAIL=${OWNER_EMAIL}`,
    `HEARTH_DEV_USER=${devUser}`,
    `HEARTH_DB=${JSON.stringify(database)}`,
    `HEARTH_VERSION=${SERVER_VERSION}`,
    "HEARTH_WEB_DIST=packages/web/dist",
    `HEARTH_FETCH_STANDINS=${JSON.stringify(STAND_INS)}`,
    `HEARTH_MODEL_STANDIN=${MODEL_URL}`,
    `HEARTH_SECRET=${TEST_SECRET}`,
    "node packages/server/dist/main.js",
  ].join(" ");
}

/**
 * Writes STAND_INS whole: into a file of its own first, then renamed into
 * place, so that a server, which reads it again at every request, never
 * reads half of it. Each entry answers the requests to its `url` (and
 * `query`), with a `status`, `headers` and `body`, or fails them with
 * `error` ("network" or "timeout"); see packages/server/README.md.
 */
export function writeStandIns(standIns: readonly unknown[]): void {
  mkdirSync(dirname(STAND_INS), { recursive: true });
  const next = `${STAND_INS}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(next, `${JSON.stringify(standIns, null, 2)}\n`);
  renameSync(next, STAND_INS);
}
