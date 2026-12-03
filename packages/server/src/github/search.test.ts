/**
 * GitHub's search as GitHub Trending asks it (./search.ts): the searches of
 * a run and their query text, the deny-list, and what of an answer fails a
 * run. Plain functions: no request is made. Sample data only.
 */
import { describe, expect, it } from "vitest";
import type { FetchResponse } from "../outbound";
import { foundIn, isSpam, listOf, oneLine, SearchFailure, searchesFor, searchUrl, type FoundItem } from "./search";

/** An answer as the way out gives one. */
function answer(status: number, body: unknown): FetchResponse {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { url: "https://api.github.com/search/repositories", status, ok: status >= 200 && status <= 299, headers: {}, text, json: () => JSON.parse(text) };
}

/** A repository as GitHub's search lists one. */
const item = (id: number, fullName: string, extra: Partial<FoundItem> = {}): FoundItem => ({
  id,
  full_name: fullName,
  description: "A sample repository",
  language: "Rust",
  stargazers_count: 1200,
  forks_count: 40,
  created_at: "2026-11-30T08:00:00Z",
  ...extra,
});

describe("the searches of a run", () => {
  it("asks for each range, every language first, then each one followed in Trending's order", () => {
    expect(searchesFor([])).toEqual([
      { range: "day", language: "" },
      { range: "week", language: "" },
      { range: "month", language: "" },
    ]);
    expect(searchesFor(["rust", "typescript"]).map(({ range, language }) => `${range}:${language}`)).toEqual([
      "day:",
      "day:typescript",
      "day:rust",
      "week:",
      "week:typescript",
      "week:rust",
      "month:",
      "month:typescript",
      "month:rust",
    ]);
    // At most 33: three for each range and each of the ten languages.
    expect(searchesFor(["typescript", "javascript", "python", "go", "rust", "java", "cpp", "csharp", "swift", "kotlin"])).toHaveLength(33);
  });

  it("asks for what was created since the run's start less the range's days, no fork, not archived, forked enough, most stars first, 25 of them", () => {
    const started = new Date("2026-12-01T04:00:00.123Z");
    const query = (range: "day" | "week" | "month", language: "" | "rust") => {
      const url = new URL(searchUrl({ range, language }, started));
      expect(`${url.origin}${url.pathname}`).toBe("https://api.github.com/search/repositories");
      expect([url.searchParams.get("sort"), url.searchParams.get("order"), url.searchParams.get("per_page")]).toEqual(["stars", "desc", "25"]);
      return url.searchParams.get("q");
    };
    expect(query("day", "")).toBe("created:>=2026-11-30T04:00:00+00:00 fork:false archived:false forks:>=3");
    expect(query("week", "rust")).toBe("created:>=2026-11-24T04:00:00+00:00 fork:false archived:false forks:>=10 language:rust");
    expect(query("month", "")).toBe("created:>=2026-11-01T04:00:00+00:00 fork:false archived:false forks:>=25");
  });
});

describe("the deny-list", () => {
  it("leaves out installers of a year, crypto bots and fake balances, whatever separates their words", () => {
    for (const [name, description] of [
      ["sample/app-2026", "Full-Feature Desktop Installer"],
      ["sample/solana-mint-bot", null],
      ["sample/pump_sniper_bot", "fast"],
      ["sample/wallet", "a drainer bot for wallets"],
      ["sample/Fake_Balance.v2", null],
      ["sample/tools", "Flash USDT sender"],
    ] as const) {
      expect(isSpam(name, description), name).toBe(true);
    }
    for (const [name, description] of [
      ["sample/nix-installer", "Installs Nix"],
      ["sample/mint-theme", "A theme"],
      ["sample/flash-attention", null],
      ["sample/fake-balancer", "Load balancing for tests"],
      ["sample/robot", "A robot"],
    ] as const) {
      expect(isSpam(name, description), name).toBe(false);
    }
  });

  it("keeps GitHub's order, 25 at most, of the repositories with an owner/name GitHub could have given and no spam", () => {
    const items = [
      item(1, "sample-org/quill"),
      item(2, "sample-org/solana-mint-bot"),
      item(3, "evil.example/page"),
      item(4, "sample-org/one/two"),
      ...Array.from({ length: 30 }, (_, n) => item(100 + n, `sample-org/repo-${n}`)),
    ];
    const kept = listOf(items);
    expect(kept).toHaveLength(25);
    expect(kept.slice(0, 3).map((repo) => repo.githubId)).toEqual([1, 100, 101]);
    expect(kept[0]).toEqual({
      githubId: 1,
      fullName: "sample-org/quill",
      description: "A sample repository",
      language: "Rust",
      stars: 1200,
      forks: 40,
      createdAt: "2026-11-30T08:00:00.000Z",
    });
  });

  it("keeps a description and a language on one line, cut with an ellipsis, never half of a character, and none as none", () => {
    expect(oneLine("  two\n lines\t", 350)).toBe("two lines");
    expect(oneLine("", 350)).toBeNull();
    expect(oneLine(null, 60)).toBeNull();
    expect(oneLine("x".repeat(400), 350)).toBe(`${"x".repeat(349)}…`);
    // An emoji takes two places, and would be cut in half at the end.
    expect(oneLine(`${"x".repeat(348)}😀😀`, 350)).toBe(`${"x".repeat(348)}…`);
    expect(listOf([item(5, "sample-org/plain", { description: null, language: null })])[0]).toMatchObject({ description: null, language: null });
  });
});

describe("an answer that fails a run", () => {
  const good = { total_count: 1, incomplete_results: false, items: [item(1, "sample-org/quill")] };

  it("is one GitHub turned down, another status, no JSON, no list of repositories, or one cut short", () => {
    expect(foundIn(answer(200, good))).toHaveLength(1);
    expect(foundIn(answer(200, { items: [] }))).toEqual([]);
    for (const [status, body, why] of [
      [403, good, /turned the search down \(403\)/],
      [429, good, /turned the search down \(429\)/],
      [500, good, /answered 500/],
      [200, "<html>", /not JSON/],
      [200, [], /list of repositories/],
      [200, { incomplete_results: false }, /list of repositories/],
      [200, { items: [{ ...item(1, "sample-org/quill"), id: -1 }] }, /list of repositories/],
      [200, { items: [{ ...item(1, "sample-org/quill"), created_at: "yesterday" }] }, /list of repositories/],
      [200, { items: [{ ...item(1, "sample-org/quill"), stargazers_count: "many" }] }, /list of repositories/],
      [200, { incomplete_results: "no", items: [] }, /list of repositories/],
      [200, { ...good, incomplete_results: true }, /incomplete_results/],
    ] as const) {
      expect(() => foundIn(answer(status, body)), `${status} ${JSON.stringify(body).slice(0, 40)}`).toThrow(why);
      expect(() => foundIn(answer(status, body))).toThrow(SearchFailure);
    }
  });
});
