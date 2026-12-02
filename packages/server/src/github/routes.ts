/**
 * The routes of GitHub Trending (docs/quantified.md, "Routes"), in a
 * person's own space alone: every one is 404 for a group, as for a space
 * the person is not in. The shapes are in `@hearth/shared`.
 *
 * - `GET .../github` only reads: the lists of the last good run without
 *   what the person hid, the Hide list, where the runs stand, their range
 *   and descriptions.
 * - `POST .../github/run` asks for a run (./runs.ts): a look when the last
 *   started an hour ago or more, Refresh now (`now`) 10 minutes. It is the
 *   only way a run starts, and the same-origin check covers it
 *   (src/http/security.ts), so a link on another site starts nothing.
 * - `PUT .../github` turns it on or off, with the languages followed;
 *   `PUT` and `DELETE .../github/hidden/:githubId` hide a repository or show
 *   it again; `PATCH .../github/me` changes the person's own range and
 *   descriptions.
 *
 * Each check and the change it allows are one immediate transaction, and
 * each read one deferred transaction.
 */
import {
  GITHUB_RANGES,
  githubHideRequestSchema,
  githubPrefsPatchSchema,
  githubRunRequestSchema,
  githubSettingsRequestSchema,
  MAX_GITHUB_HIDDEN,
  type Github,
  type GithubList,
  type GithubRunResponse,
} from "@hearth/shared";
import type { Context, Hono } from "hono";
import type { Db } from "../db/database";
import { membershipOf } from "../db/people";
import { readBody, readOptionalBody } from "../http/body";
import type { Env, RequireMember } from "../http/env";
import { notFound, Refusal } from "../http/errors";
import { runOf, type GithubRuns } from "./runs";
import {
  countGithubHidden,
  hideGithubRepo,
  listGithubHidden,
  listGithubRepos,
  readGithubPrefs,
  readGithubSpace,
  saveGithubPrefs,
  saveGithubSpace,
  showGithubRepo,
} from "./store";

export type GithubRoutesOptions = {
  db: Db;
  requireMember: RequireMember;
  /** The time now, which runs and the Hide list are stamped with. */
  now: () => Date;
  runs: GithubRuns;
};

/** A GitHub ID in an address: a positive whole number. */
const GITHUB_ID = /^[1-9]\d{0,15}$/;

/** The person and their own space, the one the address names: 404 for a group, a space they are not in, or none. */
function ownSpace(db: Db, c: Context<Env>): { userId: string; spaceId: string } {
  const userId = c.get("user").id;
  const spaceId = c.req.param("spaceId") ?? "";
  if (membershipOf(db, userId, spaceId)?.kind !== "personal") throw notFound();
  return { userId, spaceId };
}

/** The repository an address names, by its GitHub ID. */
function githubIdOf(c: Context<Env>): number {
  const text = c.req.param("githubId") ?? "";
  const id = Number(text);
  if (!GITHUB_ID.test(text) || !Number.isSafeInteger(id)) throw new Refusal(400, "invalid_request", "githubId: Not a GitHub ID.", "githubId");
  return id;
}

/** Refuses what needs GitHub Trending turned on once, before that. */
function requireTurnedOnOnce(db: Db, spaceId: string): void {
  if (readGithubSpace(db, spaceId) === null) throw new Refusal(409, "conflict", "Turn GitHub Trending on first.", "on");
}

/** The person's GitHub Trending as `GET .../github` answers it. */
export function githubOf(db: Db, request: { spaceId: string; userId: string; now: Date }): Github {
  const { spaceId, userId, now } = request;
  const row = readGithubSpace(db, spaceId);
  const prefs = row === null ? null : readGithubPrefs(db, spaceId, userId);
  const languages = row?.languages ?? [];
  const listed = row === null ? [] : listGithubRepos(db, spaceId, languages);
  const lists: GithubList[] = GITHUB_RANGES.flatMap((range) =>
    (["", ...languages] as const).flatMap((language): GithubList[] => {
      const repos = listed.filter((item) => item.range === range && item.list === language).map((item) => item.repo);
      return repos.length === 0 ? [] : [{ range, language, repos }];
    }),
  );
  return {
    on: row !== null && row.offAt === null,
    off: row !== null && row.offAt !== null,
    languages,
    range: prefs?.range ?? "week",
    hideDescriptions: prefs?.hideDescriptions ?? false,
    lists,
    hidden: row === null ? [] : listGithubHidden(db, spaceId),
    run: runOf(row, now),
  };
}

export function registerGithubRoutes(app: Hono<Env>, options: GithubRoutesOptions): void {
  const { db, requireMember, now, runs } = options;

  app.get("/api/spaces/:spaceId/github", requireMember, (c) => {
    const answer = db
      .transaction(() => {
        const { userId, spaceId } = ownSpace(db, c);
        return githubOf(db, { spaceId, userId, now: now() });
      })
      .deferred();
    return c.json(answer satisfies Github);
  });

  app.post("/api/spaces/:spaceId/github/run", requireMember, async (c) => {
    const body = await readOptionalBody(c, githubRunRequestSchema);
    const { userId, spaceId } = ownSpace(db, c);
    const asked = body.now === true;
    const start = runs.start({ spaceId, userId, now: asked });
    if (start === "started") return c.json({ started: true } satisfies GithubRunResponse, 202);
    if (start === "off") throw new Refusal(409, "conflict", "GitHub Trending is turned off here.", "on");
    if (asked) {
      throw new Refusal(
        409,
        "conflict",
        start === "running" ? "A refresh is going on already." : "Refreshed less than 10 minutes ago. Try again later.",
        "now",
      );
    }
    return c.json({ started: false } satisfies GithubRunResponse, 200);
  });

  app.put("/api/spaces/:spaceId/github", requireMember, async (c) => {
    const body = await readBody(c, githubSettingsRequestSchema);
    const answer = db
      .transaction(() => {
        const { userId, spaceId } = ownSpace(db, c);
        const at = now();
        saveGithubSpace(db, { spaceId, userId, on: body.on, languages: body.languages, at: at.toISOString() });
        return githubOf(db, { spaceId, userId, now: at });
      })
      .immediate();
    return c.json(answer satisfies Github);
  });

  app.put("/api/spaces/:spaceId/github/hidden/:githubId", requireMember, async (c) => {
    const body = await readBody(c, githubHideRequestSchema);
    db.transaction(() => {
      const { userId, spaceId } = ownSpace(db, c);
      const githubId = githubIdOf(c);
      requireTurnedOnOnce(db, spaceId);
      const { count, hidden } = countGithubHidden(db, spaceId, githubId);
      if (hidden) return;
      if (count >= MAX_GITHUB_HIDDEN) {
        throw new Refusal(409, "conflict", `The Hide list holds ${MAX_GITHUB_HIDDEN} repositories, as many as it can.`, "hidden");
      }
      hideGithubRepo(db, { spaceId, userId, githubId, fullName: body.fullName, at: now().toISOString() });
    }).immediate();
    return c.body(null, 204);
  });

  app.delete("/api/spaces/:spaceId/github/hidden/:githubId", requireMember, (c) => {
    db.transaction(() => {
      const { spaceId } = ownSpace(db, c);
      showGithubRepo(db, { spaceId, githubId: githubIdOf(c) });
    }).immediate();
    return c.body(null, 204);
  });

  app.patch("/api/spaces/:spaceId/github/me", requireMember, async (c) => {
    const body = await readBody(c, githubPrefsPatchSchema);
    db.transaction(() => {
      const { userId, spaceId } = ownSpace(db, c);
      requireTurnedOnOnce(db, spaceId);
      saveGithubPrefs(db, { spaceId, userId, range: body.range, hideDescriptions: body.hideDescriptions });
    }).immediate();
    return c.body(null, 204);
  });
}
