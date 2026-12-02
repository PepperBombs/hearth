/**
 * Every statement about GitHub Trending's tables (migration 16), and no
 * other file has one: `numbers/seen.test.ts` reads the source. Each holds
 * `space_id = @spaceId`, or is an INSERT that binds `@spaceId` to
 * `space_id`, so that it reaches the person's own space alone; the routes
 * (./routes.ts) have checked it is theirs.
 *
 * `github_spaces` and `github_prefs` are written by an UPDATE, then an
 * INSERT where it changed nothing, in the caller's immediate transaction:
 * never INSERT OR REPLACE, which would delete the row of `github_spaces`
 * and the Hide list and ranges with it. (The test that reads the source
 * finds the space of an INSERT in its `VALUES (...)` at the statement's
 * end, which `ON CONFLICT` would follow.)
 */
import { GITHUB_LANGUAGES, githubLanguageSchema, githubRangeSchema, type GithubLanguage, type GithubRange } from "@hearth/shared";
import type { Db } from "../db/database";
import type { FoundRepo } from "./search";

/** A person's GitHub Trending as `github_spaces` keeps it. */
export type GithubSpaceRow = {
  spaceId: string;
  createdBy: string;
  languages: GithubLanguage[];
  offAt: string | null;
  startedAt: string | null;
  startedBy: string | null;
  beatAt: string | null;
  done: number;
  total: number;
  /** 1 when the last run went well, 0 when it failed, null while it runs (or once cut off). */
  ok: 0 | 1 | null;
  goodAt: string | null;
  createdAt: string;
};

/** The languages of a row, Trending's own alone, in its order: a value written by an older release is read as it can be. */
function languagesOf(text: string): GithubLanguage[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const listed: unknown[] = Array.isArray(parsed) ? parsed : [];
  return GITHUB_LANGUAGES.filter((language) => listed.includes(language));
}

/** The person's GitHub Trending in their own space, or null before they first turned it on. */
export function readGithubSpace(db: Db, spaceId: string): GithubSpaceRow | null {
  const row = db
    .prepare(
      `SELECT space_id AS spaceId, created_by AS createdBy, languages, off_at AS offAt, started_at AS startedAt,
              started_by AS startedBy, beat_at AS beatAt, done, total, ok, good_at AS goodAt, created_at AS createdAt
         FROM github_spaces
        WHERE space_id = @spaceId`,
    )
    .get({ spaceId }) as (Omit<GithubSpaceRow, "languages"> & { languages: string }) | undefined;
  return row === undefined ? null : { ...row, languages: languagesOf(row.languages) };
}

/**
 * Turns it on or off, with the languages followed, kept in Trending's order.
 * Turning it off keeps the Hide list, the languages and the ranges, and
 * when it was turned off; turning it on again clears that.
 */
export function saveGithubSpace(
  db: Db,
  request: { spaceId: string; userId: string; on: boolean; languages: readonly GithubLanguage[]; at: string },
): void {
  const values = {
    spaceId: request.spaceId,
    userId: request.userId,
    on: request.on ? 1 : 0,
    offAt: request.on ? null : request.at,
    languages: JSON.stringify(GITHUB_LANGUAGES.filter((language) => request.languages.includes(language))),
    at: request.at,
  };
  const changed = db
    .prepare(
      `UPDATE github_spaces
          SET languages = @languages,
              off_at = CASE WHEN @on = 1 THEN NULL ELSE coalesce(off_at, @offAt) END
        WHERE space_id = @spaceId`,
    )
    .run(values);
  if (changed.changes === 1) return;
  db.prepare(
    `INSERT INTO github_spaces (space_id, created_by, languages, off_at, created_at)
     VALUES (@spaceId, @userId, @languages, @offAt, @at)`,
  ).run(values);
}

/** One repository of a stored list: the list's range and language ("" for every language), and the repository. */
export type ListedRepo = { range: GithubRange; list: "" | GithubLanguage; repo: FoundRepo };

/**
 * The lists of the last good run, of every language and of the languages
 * named, without what the person hid: each list in GitHub's order, most
 * stars first.
 */
export function listGithubRepos(db: Db, spaceId: string, languages: readonly GithubLanguage[]): ListedRepo[] {
  const rows = db
    .prepare(
      `SELECT r.range, r.language AS list, r.github_id AS githubId, r.full_name AS fullName, r.description,
              r.repo_language AS language, r.stars, r.forks, r.repo_created_at AS createdAt
         FROM github_repos r
        WHERE r.space_id = @spaceId
          AND NOT EXISTS (SELECT 1 FROM github_hidden h WHERE h.space_id = @spaceId AND h.github_id = r.github_id)
        ORDER BY r.range, r.language, r.position`,
    )
    .all({ spaceId }) as (FoundRepo & { range: string; list: string })[];
  return rows.flatMap(({ range, list, ...repo }): ListedRepo[] => {
    const known = githubRangeSchema.safeParse(range);
    const language = list === "" ? "" : githubLanguageSchema.safeParse(list).data;
    if (!known.success || language === undefined || (language !== "" && !languages.includes(language))) return [];
    return [{ range: known.data, list: language, repo }];
  });
}

/** The Hide list, the last hidden first. */
export function listGithubHidden(db: Db, spaceId: string): { githubId: number; fullName: string; hiddenAt: string }[] {
  return db
    .prepare(
      `SELECT github_id AS githubId, full_name AS fullName, created_at AS hiddenAt
         FROM github_hidden
        WHERE space_id = @spaceId
        ORDER BY created_at DESC, github_id DESC`,
    )
    .all({ spaceId }) as { githubId: number; fullName: string; hiddenAt: string }[];
}

/** How many repositories are on the Hide list, and whether this one is. */
export function countGithubHidden(db: Db, spaceId: string, githubId: number): { count: number; hidden: boolean } {
  const row = db
    .prepare(
      `SELECT count(*) AS count, coalesce(max(github_id = @githubId), 0) AS hidden
         FROM github_hidden
        WHERE space_id = @spaceId`,
    )
    .get({ spaceId, githubId }) as { count: number; hidden: number };
  return { count: row.count, hidden: row.hidden === 1 };
}

/** Puts a repository on the Hide list; one already there stays as it was hidden. */
export function hideGithubRepo(db: Db, request: { spaceId: string; userId: string; githubId: number; fullName: string; at: string }): void {
  db.prepare(
    `INSERT OR IGNORE INTO github_hidden (space_id, github_id, full_name, created_by, created_at)
     VALUES (@spaceId, @githubId, @fullName, @userId, @at)`,
  ).run(request);
}

/** Takes a repository off the Hide list, if it is there. */
export function showGithubRepo(db: Db, request: { spaceId: string; githubId: number }): void {
  db.prepare("DELETE FROM github_hidden WHERE space_id = @spaceId AND github_id = @githubId").run(request);
}

/** A person's own range and whether descriptions are hidden, or null where they chose neither. */
export function readGithubPrefs(db: Db, spaceId: string, userId: string): { range: GithubRange; hideDescriptions: boolean } | null {
  const row = db
    .prepare(
      `SELECT range, hide_descriptions AS hideDescriptions
         FROM github_prefs
        WHERE space_id = @spaceId AND created_by = @userId`,
    )
    .get({ spaceId, userId }) as { range: GithubRange; hideDescriptions: number } | undefined;
  return row === undefined ? null : { range: row.range, hideDescriptions: row.hideDescriptions === 1 };
}

/** Changes a person's own range or descriptions; what is left out stays. */
export function saveGithubPrefs(
  db: Db,
  request: { spaceId: string; userId: string; range?: GithubRange | undefined; hideDescriptions?: boolean | undefined },
): void {
  const values = {
    spaceId: request.spaceId,
    userId: request.userId,
    range: request.range ?? null,
    hide: request.hideDescriptions === undefined ? null : request.hideDescriptions ? 1 : 0,
    firstRange: request.range ?? "week",
    firstHide: request.hideDescriptions === true ? 1 : 0,
  };
  const changed = db
    .prepare(
      `UPDATE github_prefs
          SET range = coalesce(@range, range),
              hide_descriptions = coalesce(@hide, hide_descriptions)
        WHERE space_id = @spaceId AND created_by = @userId`,
    )
    .run(values);
  if (changed.changes === 1) return;
  db.prepare(
    `INSERT INTO github_prefs (space_id, created_by, range, hide_descriptions)
     VALUES (@spaceId, @userId, @firstRange, @firstHide)`,
  ).run(values);
}

/**
 * Claims the space's next run: one UPDATE that holds only while the row is
 * as the caller read it in its immediate transaction (`previous`), so that
 * two server processes on one database never start two. The run's total is
 * 3 × (1 + the languages followed). Answers whether it claimed.
 */
export function claimGithubRun(
  db: Db,
  request: { spaceId: string; userId: string; at: string; previous: { startedAt: string | null; beatAt: string | null } },
): boolean {
  const claimed = db
    .prepare(
      `UPDATE github_spaces
          SET started_at = @at, started_by = @userId, beat_at = @at, done = 0,
              total = 3 * (1 + json_array_length(languages)), ok = NULL, error = NULL
        WHERE space_id = @spaceId AND off_at IS NULL AND started_at IS @startedAt AND beat_at IS @beatAt`,
    )
    .run({ spaceId: request.spaceId, userId: request.userId, at: request.at, ...request.previous });
  return claimed.changes === 1;
}

/** A running run's sign of life, with how many searches it has done. Answers false when the run is no longer the space's. */
export function beatGithubRun(db: Db, request: { spaceId: string; startedAt: string; at: string; done: number }): boolean {
  const beat = db
    .prepare(
      `UPDATE github_spaces SET beat_at = @at, done = min(@done, total)
        WHERE space_id = @spaceId AND started_at = @startedAt AND ok IS NULL`,
    )
    .run(request);
  return beat.changes === 1;
}

/**
 * Ends a run that went well: its lists in place of every list before, whole,
 * in the caller's immediate transaction. Answers false, and writes nothing,
 * when the run is no longer the space's.
 */
export function finishGithubRun(
  db: Db,
  request: { spaceId: string; startedAt: string; at: string; lists: readonly { range: GithubRange; list: "" | GithubLanguage; repos: readonly FoundRepo[] }[] },
): boolean {
  const { spaceId, startedAt, at } = request;
  const ended = db
    .prepare(
      `UPDATE github_spaces SET ok = 1, error = NULL, done = total, beat_at = @at, good_at = @at
        WHERE space_id = @spaceId AND started_at = @startedAt AND ok IS NULL`,
    )
    .run({ spaceId, startedAt, at });
  if (ended.changes !== 1) return false;
  const run = db
    .prepare("SELECT started_by AS startedBy FROM github_spaces WHERE space_id = @spaceId")
    .get({ spaceId }) as { startedBy: string };
  db.prepare("DELETE FROM github_repos WHERE space_id = @spaceId").run({ spaceId });
  const insert = db.prepare(
    `INSERT INTO github_repos (space_id, range, language, position, github_id, full_name, description, repo_language, stars, forks,
                               repo_created_at, created_by)
     VALUES (@spaceId, @range, @list, @position, @githubId, @fullName, @description, @language, @stars, @forks, @createdAt, @startedBy)`,
  );
  for (const { range, list, repos } of request.lists) {
    repos.forEach((repo, index) => insert.run({ spaceId, range, list, position: index + 1, startedBy: run.startedBy, ...repo }));
  }
  return true;
}

/** Ends a run that failed, `error` at most 200 characters; the lists of the last good one stay. Answers false when the run is no longer the space's. */
export function failGithubRun(db: Db, request: { spaceId: string; startedAt: string; at: string; error: string }): boolean {
  const failed = db
    .prepare(
      `UPDATE github_spaces SET ok = 0, error = @error, beat_at = @at
        WHERE space_id = @spaceId AND started_at = @startedAt AND ok IS NULL`,
    )
    .run({ ...request, error: request.error.length <= 200 ? request.error : `${request.error.slice(0, 199)}…` });
  return failed.changes === 1;
}
