/**
 * GitHub Trending's runs (docs/quantified.md, "How it runs"): what fetches
 * a person's lists from GitHub's search, through the server's one way out
 * (src/outbound.ts), started when they look, never on a schedule and never
 * at start-up.
 *
 * - A look asks for a run (`POST .../github/run`), which starts when none
 *   goes on and the last started an hour ago or more; Refresh now (`now`)
 *   when the last started 10 minutes ago or more. A run that was cut off
 *   counts as never started.
 * - One at a time: an UPDATE that holds only while the row is as it was
 *   read, in an immediate transaction, claims the space's run, so that two
 *   server processes on one database never run it twice
 *   (`claimGithubRun`).
 * - A running run writes `beat_at` every 15 seconds, waiting for its turn in
 *   the pace or not, and after each search; one whose beat is a minute old
 *   was cut off by a restart, and the next look may start again.
 * - It writes the lists only when every search answered well, all of them
 *   at once; a 403 or 429, another status, a body that is not a list of
 *   repositories, `incomplete_results` or no network fails it, and the last
 *   good lists stay (./search.ts).
 * - It goes on when the page that asked for it closes, and stops with the
 *   server (`stop`).
 *
 * Requests carry the languages and the server's address, never who looked.
 */
import type { GithubLanguage, GithubRange, GithubRun } from "@hearth/shared";
import type { Clock } from "../clock";
import type { Db } from "../db/database";
import { fetchFor, type Outbound } from "../outbound";
import { foundIn, listOf, SEARCH_HEADERS, searchesFor, searchUrl, type FoundRepo } from "./search";
import { beatGithubRun, claimGithubRun, failGithubRun, finishGithubRun, readGithubSpace, type GithubSpaceRow } from "./store";

/** A look starts a run when the last started this long ago or more. */
export const RUN_EVERY_MS = 60 * 60 * 1000;
/** Refresh now starts one when the last started this long ago or more. */
export const REFRESH_AFTER_MS = 10 * 60 * 1000;
/** How often a running run writes its sign of life. */
export const BEAT_MS = 15_000;
/** A run whose last sign of life is this old was cut off. */
export const SILENT_MS = 60_000;

/** What asking for a run came to. */
export type RunStart = "started" | "off" | "running" | "not_due";

export type GithubRuns = {
  /**
   * Starts a run of the person's own space when the rules allow, and does
   * not wait for it. The caller has checked the space is the person's.
   */
  start(request: { spaceId: string; userId: string; now: boolean }): RunStart;
  /** Resolves once every run started has ended. */
  settled(): Promise<void>;
  /** Stops every run going on, writing nothing more. */
  stop(): void;
};

export type GithubRunsOptions = {
  db: Db;
  outbound: Outbound;
  /** Timers: the beat. */
  clock: Clock;
  /** The time now, which runs and their beats are stamped with. */
  now: () => Date;
  logError: (error: unknown) => void;
};

/** Where the runs of a row stand at `now`: what the page is told. */
export function runOf(row: GithubSpaceRow | null, now: Date): GithubRun {
  if (row === null) return { running: false, done: 0, total: 0, startedAt: null, updatedAt: null, failedAt: null, due: false };
  const silentSince = new Date(now.getTime() - SILENT_MS).toISOString();
  const unfinished = row.startedAt !== null && row.ok === null;
  const running = unfinished && row.beatAt !== null && row.beatAt > silentSince;
  const cutOff = unfinished && !running;
  return {
    running,
    done: row.done,
    total: row.total,
    startedAt: row.startedAt,
    updatedAt: row.goodAt,
    failedAt: row.ok === 0 || cutOff ? (row.beatAt ?? row.startedAt) : null,
    due: row.offAt === null && !running && startsAgain(row, now, RUN_EVERY_MS, cutOff),
  };
}

/** Whether a run may start again: none started, the last one cut off, or started `gap` ago or more. */
function startsAgain(row: GithubSpaceRow, now: Date, gap: number, cutOff: boolean): boolean {
  return row.startedAt === null || cutOff || row.startedAt <= new Date(now.getTime() - gap).toISOString();
}

export function createGithubRuns(options: GithubRunsOptions): GithubRuns {
  const { db, outbound, clock, now, logError } = options;
  const going = new Set<Promise<void>>();
  const controllers = new Set<AbortController>();

  /** A write of a run's: none once the database is closed or the run stopped; a failure logged, never thrown. */
  const write = (controller: AbortController, change: () => boolean): boolean => {
    if (controller.signal.aborted || !db.open) return false;
    try {
      return change();
    } catch (error) {
      logError(error);
      return false;
    }
  };

  async function run(claim: { spaceId: string; startedAt: string; row: GithubSpaceRow }, controller: AbortController): Promise<void> {
    const { spaceId, startedAt } = claim;
    const fetch = fetchFor(outbound, { signal: controller.signal });
    let done = 0;
    // The beat, every 15 seconds while the run goes on: a run that is no longer the space's stops.
    let cancelBeat = () => {};
    const beatLater = () => {
      cancelBeat = clock.after(BEAT_MS, () => {
        if (!write(controller, () => beatGithubRun(db, { spaceId, startedAt, at: now().toISOString(), done }))) controller.abort();
        else beatLater();
      });
    };
    beatLater();
    try {
      const started = new Date(startedAt);
      const lists: { range: GithubRange; list: "" | GithubLanguage; repos: FoundRepo[] }[] = [];
      for (const search of searchesFor(claim.row.languages)) {
        const answer = await fetch(searchUrl(search, started), { headers: SEARCH_HEADERS });
        lists.push({ range: search.range, list: search.language, repos: listOf(foundIn(answer)) });
        done += 1;
        if (!write(controller, () => beatGithubRun(db, { spaceId, startedAt, at: now().toISOString(), done }))) return;
      }
      write(controller, () => db.transaction(() => finishGithubRun(db, { spaceId, startedAt, at: now().toISOString(), lists })).immediate());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      write(controller, () => failGithubRun(db, { spaceId, startedAt, at: now().toISOString(), error: message }));
    } finally {
      cancelBeat();
      controllers.delete(controller);
    }
  }

  return {
    start({ spaceId, userId, now: asked }) {
      const at = now();
      const outcome = db
        .transaction((): { start: RunStart; row?: GithubSpaceRow } => {
          const row = readGithubSpace(db, spaceId);
          if (row === null || row.offAt !== null) return { start: "off" };
          const state = runOf(row, at);
          if (state.running) return { start: "running" };
          const cutOff = row.startedAt !== null && row.ok === null;
          if (!startsAgain(row, at, asked ? REFRESH_AFTER_MS : RUN_EVERY_MS, cutOff)) return { start: "not_due" };
          const claimed = claimGithubRun(db, {
            spaceId,
            userId,
            at: at.toISOString(),
            previous: { startedAt: row.startedAt, beatAt: row.beatAt },
          });
          if (!claimed) return { start: "running" };
          return { start: "started", row: { ...row, startedAt: at.toISOString() } };
        })
        .immediate();
      if (outcome.start !== "started" || outcome.row === undefined) return outcome.start;
      const controller = new AbortController();
      controllers.add(controller);
      const running = run({ spaceId, startedAt: at.toISOString(), row: outcome.row }, controller).catch(logError);
      going.add(running);
      void running.finally(() => going.delete(running));
      return "started";
    },
    async settled() {
      while (going.size > 0) await Promise.all([...going]);
    },
    stop() {
      for (const controller of controllers) controller.abort();
    },
  };
}
