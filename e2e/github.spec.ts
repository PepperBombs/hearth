/**
 * GitHub Trending against the real server (docs/quantified.md, "GitHub
 * Trending, as Hearth's own", step 8): the owner turns it on in their own
 * space, following TypeScript and Rust; their first look starts a run, which
 * searches GitHub through the server's way out and keeps the lists; they
 * pick a range and a language, hide a repository and undo it. Lin, on her
 * phone and in Chinese, turns on her own while GitHub cannot be reached,
 * and sees the banner, then in English. GitHub's search is answered by the
 * text of each query from the stand-in file both copies read
 * (`writeStandIns`); a search for any other language, or anything else,
 * fails as the network would, so nothing reaches GitHub.
 *
 * It needs servers started afresh, as `pnpm e2e` starts them: a look starts
 * a run at most once an hour, and the owner's database lasts until the
 * owner's copy starts again.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PHONE, expectNothingPastTheEdge } from "./fixtures.ts";
import { MEMBER_EMAIL, MEMBER_URL, writeStandIns } from "./servers.ts";

// The tests share the owner, so they run in order.
test.describe.configure({ mode: "serial" });

const SEARCH = "https://api.github.com/search/repositories";

/** Collects script errors and failed requests the browser logs. */
function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  return problems;
}

type GithubNow = { on: boolean; languages: string[]; hidden: { fullName: string }[]; run: { startedAt: string | null; failedAt: string | null; updatedAt: string | null } };

/** A person's own space and their GitHub Trending there, as the server gives them now. */
async function githubOf(api: APIRequestContext): Promise<{ spaceId: string; userId: string; locale: string; github: GithubNow }> {
  const session = (await (await api.get("/api/session")).json()) as { user: { id: string; locale: string }; spaces: { id: string; kind: string }[] };
  const spaceId = session.spaces.find((space) => space.kind === "personal")?.id ?? "";
  const github = (await (await api.get(`/api/spaces/${spaceId}/github`)).json()) as GithubNow;
  return { spaceId, userId: session.user.id, locale: session.user.locale, github };
}

/** A repository as GitHub's search lists one, created two days ago. */
const found = (id: number, name: string, language: string, stars: number) => ({
  id,
  full_name: `sample-org/${name}`,
  description: `A sample ${language} repository`,
  language,
  stargazers_count: stars,
  forks_count: 60,
  created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
});

/**
 * GitHub's search, answered by the text of each query: for each range (its
 * fewest forks), TypeScript's, Rust's, then every language's, each with a
 * repository every list holds. A search for any other language fails.
 */
function standInsForTypeScriptAndRust(): unknown[] {
  const page = { sort: "stars", order: "desc", per_page: "25" };
  const answer = (items: unknown[]) => ({ total_count: items.length, incomplete_results: false, items });
  const everywhere = found(9000, "everywhere", "Go", 9000);
  return [
    ...[["3", "day"], ["10", "week"], ["25", "month"]].flatMap(([forks, range], index) => [
      { url: SEARCH, query: { ...page, q: `fork:false archived:false forks:>=${forks} language:typescript` }, body: answer([everywhere, found(9100 + index, `${range}-quill`, "TypeScript", 800)]) },
      { url: SEARCH, query: { ...page, q: `fork:false archived:false forks:>=${forks} language:rust` }, body: answer([everywhere, found(9200 + index, `${range}-lantern`, "Rust", 700)]) },
    ]),
    { url: SEARCH, query: { q: "language:" }, error: "network" },
    ...[["3", "day"], ["10", "week"], ["25", "month"]].map(([forks, range], index) => ({
      url: SEARCH,
      query: { ...page, q: `fork:false archived:false forks:>=${forks}` },
      body: answer([everywhere, found(9300 + index, `${range}-kettle`, "Python", 600), found(9400 + index, `${range}-teapot`, "C", 500)]),
    })),
  ];
}

test("GitHub Trending: the owner follows TypeScript and Rust, sees the lists, hides and undoes; Lin sees the banner in both languages", async ({
  page,
  request,
  browser,
  playwright,
}) => {
  test.setTimeout(90_000);
  const groupName = `Trending family ${Date.now().toString(36)}`;
  const problems = watchForProblems(page);
  const linApi = await playwright.request.newContext({ baseURL: MEMBER_URL });
  const linContext = await browser.newContext({ ...PHONE, baseURL: MEMBER_URL, locale: "zh-CN", timezoneId: "UTC", colorScheme: "light" });
  const linPage = await linContext.newPage();
  const linProblems = watchForProblems(linPage);
  let groupId = "";
  let owner: Awaited<ReturnType<typeof githubOf>> | null = null;
  let lin: Awaited<ReturnType<typeof githubOf>> | null = null;

  try {
    owner = await githubOf(request);
    expect(owner.github.run.startedAt, "The owner's GitHub Trending has run already: start the end-to-end servers afresh.").toBeNull();
    writeStandIns(standInsForTypeScriptAndRust());

    // The owner turns it on, following TypeScript and Rust: the first look starts a run through the server.
    await page.goto("/github");
    await expect(page.getByRole("heading", { level: 1, name: "GitHub Trending" })).toBeVisible();
    await page.getByRole("checkbox", { name: "TypeScript" }).check();
    await page.getByRole("checkbox", { name: "Rust" }).check();
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByText("Updated just now")).toBeVisible({ timeout: 20_000 });
    const lists = page.getByTestId("github-lists");
    const names = (label: string) => lists.getByRole("list", { name: label }).getByRole("link");
    await expect(names("Past week · All")).toHaveText(["sample-org/everywhere", "sample-org/week-kettle", "sample-org/week-teapot"]);
    // Kept by the server: nine searches went well, three for each range.
    expect((await githubOf(request)).github).toMatchObject({ on: true, languages: ["typescript", "rust"], run: { failedAt: null } });

    // A range of the owner's own, and a language followed.
    await page.getByRole("button", { name: "Past month" }).click();
    await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "Rust" }).click();
    await expect(names("Past month · Rust")).toHaveText(["sample-org/everywhere", "sample-org/month-lantern"]);

    // Hide: "Hid …. Undo" stands where the repository was, and Undo brings it back.
    const hide = () => lists.getByRole("listitem").filter({ hasText: "sample-org/everywhere" }).getByRole("button", { name: "Hide" }).click();
    await hide();
    await expect(lists.getByRole("listitem").nth(0)).toHaveText("Hid sample-org/everywhere.Undo");
    await expect(names("Past month · Rust")).toHaveText(["sample-org/month-lantern"]);
    expect((await githubOf(request)).github.hidden.map((hidden) => hidden.fullName)).toEqual(["sample-org/everywhere"]);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(names("Past month · Rust")).toHaveText(["sample-org/everywhere", "sample-org/month-lantern"]);
    await expect(page.getByRole("button", { name: /^Hidden/ })).toHaveCount(0);
    // Hidden again, it leaves every list, and "Hidden (1)" shows it again.
    await hide();
    await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "All" }).click();
    await expect(names("Past month · All")).toHaveText(["sample-org/month-kettle", "sample-org/month-teapot"]);
    await page.getByRole("button", { name: "Hidden (1)" }).click();
    await page.getByRole("button", { name: "Show again" }).click();
    await expect(names("Past month · All")).toHaveText(["sample-org/everywhere", "sample-org/month-kettle", "sample-org/month-teapot"]);
    expect((await githubOf(request)).github.hidden).toEqual([]);

    // The dashboard's card: the first of the owner's own range, now the past month.
    await page.goto("/");
    await expect(page.getByTestId("github-card").getByRole("list", { name: "Past month" }).getByRole("link")).toHaveText([
      "sample-org/everywhere",
      "sample-org/month-kettle",
      "sample-org/month-teapot",
    ]);

    // Lin comes onto the server by the owner's invitation to a group (at once, if an earlier test introduced her).
    const created = await request.post("/api/spaces", { data: { name: groupName } });
    expect(created.status()).toBe(201);
    groupId = ((await created.json()) as { id: string }).id;
    expect((await request.post(`/api/spaces/${groupId}/members`, { data: { email: MEMBER_EMAIL } })).status()).toBe(200);
    lin = await githubOf(linApi);
    expect(lin.github.run.startedAt, "Lin's GitHub Trending has run already: start the end-to-end servers afresh.").toBeNull();
    expect((await linApi.patch("/api/me", { data: { locale: "zh" } })).status()).toBe(200);

    // GitHub cannot be reached now. Lin, on her phone and in Chinese, turns on her own: its first run fails.
    writeStandIns([{ url: SEARCH, error: "network" }]);
    await linPage.goto("/github");
    await expect(linPage.getByRole("heading", { level: 1, name: "GitHub 热门" })).toBeVisible();
    await linPage.getByRole("button", { name: "打开" }).click();
    await expect.poll(async () => (await githubOf(linApi)).github.run.failedAt, { timeout: 20_000 }).not.toBeNull();
    const failedAt = String((await githubOf(linApi)).github.run.failedAt);
    // A moment as the page writes it, on the browser's clock, which is UTC here: "14:05".
    const time = new Date(failedAt).toISOString().slice(11, 16);
    await expect(linPage.getByText(`${time} 时无法连接 GitHub。`)).toBeVisible({ timeout: 20_000 });
    await expect(linPage.getByRole("button", { name: "重试" })).toBeVisible();
    await expect(linPage.getByText("还没有结果，第一次刷新马上就到。")).toBeVisible();
    await expectNothingPastTheEdge(linPage);
    // In English, the same banner.
    expect((await linApi.patch("/api/me", { data: { locale: "en" } })).status()).toBe(200);
    await linPage.reload();
    await expect(linPage.getByText(`Couldn't reach GitHub at ${time}.`)).toBeVisible();
    await expect(linPage.getByRole("button", { name: "Try again" })).toBeVisible();
    // Her lists are her own: the owner's are not there.
    await expect(linPage.getByRole("link", { name: "sample-org/everywhere" })).toHaveCount(0);

    expect(problems).toEqual([]);
    expect(linProblems).toEqual([]);
  } finally {
    // Put things back for whoever runs next: both turned off (their Hide lists and languages kept),
    // Lin's language, and the group, which goes with its only member once Lin has left it.
    if (owner) await request.put(`/api/spaces/${owner.spaceId}/github`, { data: { on: false, languages: ["typescript", "rust"] } });
    if (lin) {
      await linApi.put(`/api/spaces/${lin.spaceId}/github`, { data: { on: false, languages: [] } });
      await linApi.patch("/api/me", { data: { locale: lin.locale } });
      if (groupId) await request.delete(`/api/spaces/${groupId}/members/${lin.userId}`);
    }
    if (groupId && owner) await request.delete(`/api/spaces/${groupId}/members/${owner.userId}`, { data: { confirm: groupName } });
    writeStandIns([]);
    await linContext.close();
    await linApi.dispose();
  }
});
