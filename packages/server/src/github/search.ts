/**
 * GitHub's search, as GitHub Trending asks it (docs/quantified.md, "GitHub
 * Trending, as Hearth's own"): the searches of a run, the address of each,
 * and what of an answer goes into the lists. Plain functions, as the
 * deleted app's page had them (catalog/trending/page.html of commit
 * 92551be, lines 238-376); the run that makes the requests is ./runs.ts.
 *
 * A run asks, for each range (the past day, week and month), for every
 * language and then for each one the person follows, in Trending's order:
 * 3 × (1 + languages) searches. Each asks for the repositories created
 * since the run's start less the range's days, no fork, not archived,
 * forked at least the range's fewest times, most stars first, one page of
 * 25. What it keeps is every repository with an owner/name GitHub could
 * have given and no spam by the deny-list, at most 25 a list.
 */
import { GITHUB_FULL_NAME, GITHUB_LANGUAGES, GITHUB_PER_LIST, GITHUB_RANGES, type GithubLanguage, type GithubRange } from "@hearth/shared";
import type { FetchResponse } from "../outbound";

/** GitHub's search of repositories, on the one host Hearth fetches from (src/outbound.ts). */
export const SEARCH = "https://api.github.com/search/repositories";

/** What every search asks for: GitHub's JSON, in the version of its REST API this is written against (supported until March 2028). */
export const SEARCH_HEADERS: Readonly<Record<string, string>> = {
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
};

/**
 * How far back each range reaches, and the fewest forks a repository needs
 * to be listed in it. `forks:>=10` was measured to leave out most spam for
 * a week; a day gives a real project less time to be forked, and a month
 * asks for less than four weeks' worth, so that a project that rose late
 * in it stays.
 */
export const REACH: Readonly<Record<GithubRange, { days: number; forks: number }>> = {
  day: { days: 1, forks: 3 },
  week: { days: 7, forks: 10 },
  month: { days: 30, forks: 25 },
};

/** The longest description kept, in characters, which is also GitHub's own limit. */
export const LONGEST_DESCRIPTION = 350;
/** The longest language name kept, in characters. GitHub's are far shorter. */
export const LONGEST_LANGUAGE = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One search of a run: a range, of every language ("") or of one followed. */
export type Search = { readonly range: GithubRange; readonly language: "" | GithubLanguage };

/** The searches of a run, in the order they go: within each range, every language first, then the ones followed, in Trending's order. */
export function searchesFor(languages: readonly GithubLanguage[]): Search[] {
  const followed = GITHUB_LANGUAGES.filter((language) => languages.includes(language));
  return GITHUB_RANGES.flatMap((range) => (["", ...followed] as const).map((language) => ({ range, language })));
}

/**
 * The address of one search: repositories created since the run's start
 * less the range's days, in UTC to the second, that are no fork, not
 * archived and forked at least the range's fewest times, of one language
 * when one is named, most stars first, one page of them.
 */
export function searchUrl(search: Search, started: Date): string {
  const { days, forks } = REACH[search.range];
  const since = new Date(started.getTime() - days * DAY_MS).toISOString().slice(0, 19);
  const terms = [`created:>=${since}+00:00`, "fork:false", "archived:false", `forks:>=${forks}`];
  if (search.language !== "") terms.push(`language:${search.language}`);
  const query = new URLSearchParams({ q: terms.join(" "), sort: "stars", order: "desc", per_page: String(GITHUB_PER_LIST) });
  return `${SEARCH}?${query}`;
}

/**
 * The deny-list: the spam GitHub's search still lets through after the
 * query's own filters, as three patterns. A repository matches when its
 * owner/name and description, with `-`, `_`, `.` and `/` read as spaces,
 * match one: "Fake_Balance.v2" holds the words "Fake Balance".
 */
export const SPAM: readonly RegExp[] = [
  // A year, then "installer": "XYZ 2026: Full-Feature Desktop Installer". Not "nix-installer".
  /\b(?:19|20)\d\d\b.*\binstaller\b/i,
  // Crypto bots: "solana-mint-bot", "pump sniper bot", "wallet drainer bot", "volume bot". Not "mint-theme".
  /\b(?:mint|sniper|drainer|volume) ?bot\b/i,
  // Fake balances: "Fake-Balance" wallet tools, "flash USDT". Not "flash-attention", nor "fake-balancer".
  /\b(?:fake ?balance|flash ?usdt)\b/i,
];

/** Whether a repository is spam by the deny-list. */
export function isSpam(fullName: string, description: string | null): boolean {
  const text = `${fullName} ${description ?? ""}`.replace(/[-_./]/g, " ");
  return SPAM.some((pattern) => pattern.test(text));
}

/** A moment as GitHub writes `created_at`: a date, a time to the second and Z or an offset (RFC 3339). */
const DATE_TIME =
  /^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/** A repository as GitHub's search lists one, with every field the lists read. */
export type FoundItem = {
  readonly id: number;
  readonly full_name: string;
  readonly description: string | null;
  readonly language: string | null;
  readonly stargazers_count: number;
  readonly forks_count: number;
  readonly created_at: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const textOrNull = (value: unknown) => typeof value === "string" || value === null;

function isFound(item: unknown): item is FoundItem {
  return (
    isRecord(item) &&
    Number.isSafeInteger(item["id"]) &&
    (item["id"] as number) > 0 &&
    typeof item["full_name"] === "string" &&
    textOrNull(item["description"]) &&
    textOrNull(item["language"]) &&
    isCount(item["stargazers_count"]) &&
    isCount(item["forks_count"]) &&
    typeof item["created_at"] === "string" &&
    DATE_TIME.test(item["created_at"])
  );
}

/** Why a run failed: its message is kept as the run's error, in English, for whoever reads the database. */
export class SearchFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchFailure";
  }
}

/**
 * The repositories of one search's answer, or why the run fails: GitHub
 * turned it down (403 and 429 are its answers to too many searches), said
 * something else than 2xx, answered with something else than a list of
 * repositories, or cut the search short (`incomplete_results`: it ran out
 * of time and gives what it found so far, maybe nothing).
 */
export function foundIn(answer: FetchResponse): FoundItem[] {
  if (answer.status === 403 || answer.status === 429) {
    throw new SearchFailure(`GitHub turned the search down (${answer.status}), most likely for its rate limit.`);
  }
  if (!answer.ok) throw new SearchFailure(`GitHub's search answered ${answer.status}.`);
  let body: unknown;
  try {
    body = JSON.parse(answer.text);
  } catch {
    throw new SearchFailure(`The answer from ${SEARCH} is not JSON.`);
  }
  if (!isRecord(body)) throw new SearchFailure("GitHub's search did not answer with a list of repositories.");
  const incomplete = body["incomplete_results"];
  const items = body["items"];
  if ((incomplete !== undefined && typeof incomplete !== "boolean") || !Array.isArray(items) || !items.every(isFound)) {
    throw new SearchFailure("GitHub's search did not answer with a list of repositories.");
  }
  if (incomplete === true) {
    throw new SearchFailure("GitHub's search ran out of time and gave only part of its results (incomplete_results).");
  }
  return items;
}

/** A repository of a list, as `github_repos` keeps it. */
export type FoundRepo = {
  readonly githubId: number;
  readonly fullName: string;
  readonly description: string | null;
  readonly language: string | null;
  readonly stars: number;
  readonly forks: number;
  /** When it was created, an instant in UTC. */
  readonly createdAt: string;
};

/** A text on one line, at most `longest` characters, "…" last when cut, never half of a character; null for none. */
export function oneLine(text: string | null, longest: number): string | null {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  if (line === "") return null;
  if (line.length <= longest) return line;
  // A character beyond the basic plane takes two places, and is not cut in half.
  return `${line.slice(0, longest - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** One list of a search's answer: GitHub's order, an owner/name GitHub could have given, no spam, at most 25. */
export function listOf(items: readonly FoundItem[]): FoundRepo[] {
  return items
    .filter((item) => GITHUB_FULL_NAME.test(item.full_name) && !isSpam(item.full_name, item.description))
    .slice(0, GITHUB_PER_LIST)
    .map((item) => ({
      githubId: item.id,
      fullName: item.full_name,
      description: oneLine(item.description, LONGEST_DESCRIPTION),
      language: oneLine(item.language, LONGEST_LANGUAGE),
      stars: item.stargazers_count,
      forks: item.forks_count,
      createdAt: new Date(item.created_at).toISOString(),
    }));
}
