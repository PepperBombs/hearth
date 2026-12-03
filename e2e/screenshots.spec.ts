/**
 * Not a test: takes screenshots for looking over the design.
 * Skipped unless HEARTH_SHOTS_DIR names a folder to write to, for example
 *   HEARTH_SHOTS_DIR=/tmp/hearth-shots pnpm e2e screenshots
 * Each is taken on a desktop and on Playwright's iPhone 13, in light and
 * dark, in English and Chinese, at two device pixels to a CSS pixel; set
 * HEARTH_SHOTS_SCALE=1 for smaller files. Today, Trends, a metric's page and
 * rest days (step 10 of docs/quantified.md) are drawn with two months of
 * sample numbers, and besides them workouts against a target per week and
 * a mood against one per day; a metric's page in each of its periods, an
 * entry's Change, and Spending's month with an earlier one, over a budget.
 * Step 11's states are drawn too: Today started offline from what the device
 * kept, logging into the queue, the banner while entries wait, once the
 * sign-in has ended and once Hearth turned them down, and signing out with
 * entries unsent. Step 12's "Your data" on Me is drawn with the same numbers:
 * the card, downloading and a download that failed; the dialog of "Delete
 * all my numbers" before and after its tick, deleting, and a deletion that
 * failed; then the card once they were deleted, and Today, Trends and Wealth
 * after. The charts and every form of the number sheet of step 9
 * are drawn side by side too, on a page built for the screenshots alone
 * (packages/web/shots.html, built only while HEARTH_SHOTS_DIR is set).
 */
import { join } from "node:path";
import { devices, type Page, type Route } from "@playwright/test";
import type { Entry, Money, WealthMonth } from "../packages/shared/src/index.ts";
import { FAMILY_SPACE, PERSONAL_SPACE, expect, ownAFamily, sampleGithub, sampleWealth, sessionWithFamily, test, type FakeApi } from "./fixtures.ts";
import { addDays, entryOf, metricOf } from "./numbers-stand-in.ts";

/** Animations are run to their end first, so a dialog is never caught half faded in. */
const shot = (page: Page, path: string) => page.screenshot({ path, animations: "disabled" });

/**
 * With the screen as tall as the content area's content, so that each part of
 * it is drawn whole, then as it was: the shell scrolls the content area by
 * itself, so the page's own height never shows it all.
 */
async function whole(page: Page, take: () => Promise<unknown>): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("No viewport to grow");
  const height = await page.evaluate(() => {
    const main = document.querySelector("main#content");
    return main ? document.documentElement.clientHeight - main.clientHeight + main.scrollHeight : 0;
  });
  await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
  await take();
  await page.setViewportSize(viewport);
}

/** The metrics `giveNumbers` draws, by what they are. */
const SLEEP = "k-sample0101";
const WATER = "k-sample0104";
const READING = "k-sample0105";
const WORKOUT = "k-sample0106";
const MOOD = "k-sample0107";
const SPENDING = "k-sample0003";

/** Yuan, in fen, as a month adds them up. */
const yuan = (amount: number): Money => ({ byCurrency: [{ currency: "CNY", amount }], sum: { currency: "CNY", amount, approximate: false } });

/**
 * The person's own numbers to draw, with their Wealth (`sampleWealth`) and
 * GitHub Trending: the sample (`giveSampleNumbers`: sleep, steps, weight,
 * cups of water and pages read, archived), and besides it workouts against
 * 150 minutes a week, three a week and none today, and a mood a day against
 * 4 a day, none today. Spending's entries as its month adds them up, and
 * the month before, when food went over its budget.
 */
function giveNumbers(api: FakeApi): void {
  const wealth = (api.wealth[PERSONAL_SPACE] = sampleWealth());
  api.github[PERSONAL_SPACE] = sampleGithub();
  const sample = api.giveSampleNumbers();
  const today = wealth.today;
  const workout = metricOf(WORKOUT, "workout", { target: 150, targetPer: "week", color: "orange", position: 5 });
  const mood = metricOf(MOOD, "mood", { target: 4, color: "pink", position: 6 });
  api.numbers[PERSONAL_SPACE] = [...sample.metrics, workout, mood];
  api.entries[WORKOUT] = [];
  api.entries[MOOD] = [];
  for (let back = 1; back < 60; back += 1) {
    const day = addDays(today, -back);
    if ([1, 3, 5].includes(back % 7)) api.entries[WORKOUT].push(entryOf(`e-sample6${back}`, WORKOUT, day, 30 + ((back * 13) % 40), "user-1"));
    api.entries[MOOD].push(entryOf(`e-sample7${back}`, MOOD, day, 2 + ((back * 5) % 4), "user-1"));
  }
  // This month's Spending, as its month adds it up: lunch, and shopping outside budgets. Then the month before.
  const [year = 2026, number = 12] = today.split("-").map(Number);
  const earlier = new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
  const on = (date: number) => `${earlier}-${String(date).padStart(2, "0")}`;
  const spent = (id: string, date: number, amount: number, tag: string, note: string | null = null): Entry => ({
    ...entryOf(`e-sample${id}`, SPENDING, on(date), amount, "user-1"),
    currency: "CNY",
    tag,
    note,
  });
  api.entries[SPENDING] = [
    { ...entryOf("e-sample0032", SPENDING, today, 12000, "user-1", 1), currency: "CNY", tag: "shopping" },
    { ...entryOf("e-sample0031", SPENDING, today, 3500, "user-1"), currency: "CNY", tag: "food", note: "Lunch" },
    spent("0030", 28, 52000, "food", "Dinner with Lin and Kim"),
    spent("0029", 26, 17000, "groceries"),
    spent("0028", 22, 31000, "food"),
    spent("0027", 19, 12000, "shopping"),
    spent("0026", 15, 12500, "transport", "Train tickets"),
    spent("0025", 12, 20000, "food"),
    spent("0024", 7, 25000, "groceries"),
    spent("0023", 3, 15000, "food"),
  ];
  const flow = wealth.month.flows[0];
  if (!flow) throw new Error("The sample Wealth has no Spending");
  const month: WealthMonth = {
    from: on(1),
    to: new Date(Date.UTC(year, number - 1, 0)).toISOString().slice(0, 10),
    flows: [
      {
        metric: flow.metric,
        total: yuan(184500),
        categories: [
          { category: "food", spent: yuan(118000), budget: { category: "food", amount: 100000, currency: "CNY" } },
          { category: "groceries", spent: yuan(42000), budget: null },
          { category: "transport", spent: yuan(12500), budget: null },
          { category: "shopping", spent: yuan(12000), budget: null },
        ],
        budgets: { limit: yuan(100000), spent: yuan(118000) },
        outside: yuan(66500),
      },
    ],
  };
  api.wealthMonths[PERSONAL_SPACE] = { [earlier]: month };
}

/**
 * How many metrics the copy this browser keeps for a start offline holds
 * (IndexedDB `hearth`, `kept`, packages/web/src/session/device-store.ts), or
 * null while it keeps none.
 */
async function keptMetrics(page: Page): Promise<number | null> {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((database) => database.name === "hearth")) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("hearth");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error("IndexedDB could not be opened."));
    });
    const kept = await new Promise<{ metrics: unknown[] }[]>((resolve, reject) => {
      const request = db.transaction("kept").objectStore("kept").getAll();
      request.onsuccess = () => resolve(request.result as { metrics: unknown[] }[]);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB could not be read."));
    });
    db.close();
    return kept[0]?.metrics.length ?? null;
  });
}

/** No answer to anything the page asks: the network is gone, Hearth's own files still served, as the service worker serves them. */
const noNetwork = (route: Route) => route.abort("internetdisconnected");

/** Cloudflare Access's answer once a sign-in has ended, to a request that says it is the page's own: 401, in no shape of Hearth's. */
const signInEnded = (route: Route) => route.fulfill({ status: 401, contentType: "text/plain", body: "Unauthorized" });

/** Hearth turning a log down, as it does one for a metric deleted since it was logged. */
const turnedDown = (route: Route) => route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Sample failure" } } });

/** Where a value is logged, on the sheet or with +1. */
const ENTRIES = "**/api/spaces/*/metrics/*/entries";

/** Answers what is logged there by `answer`, and anything else as before. */
const logsAnswered = (answer: (route: Route) => Promise<void>) => (route: Route) => (route.request().method() === "POST" ? answer(route) : route.fallback());

/** A metric's chart and figures once they show what was picked last, not dimmed while it comes, nor "…" while a second read does. */
async function metricShown(page: Page, before: string | null = null): Promise<string> {
  const chart = page.getByTestId("metric-chart");
  const caption = chart.locator("figcaption").first();
  if (before !== null) await expect(caption).not.toHaveText(before);
  await expect(chart.locator(".opacity-60")).toHaveCount(0);
  await expect(page.getByTestId("metric-stats")).not.toContainText("…");
  return (await caption.textContent()) ?? "";
}

const dir = process.env.HEARTH_SHOTS_DIR;
const scale = Number(process.env.HEARTH_SHOTS_SCALE ?? 2);
const iPhone = devices["iPhone 13"];
const sizes = [
  { name: "1440x900", phone: false, use: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false } },
  {
    name: "iphone13",
    phone: true,
    use: { viewport: iPhone.viewport, userAgent: iPhone.userAgent, isMobile: iPhone.isMobile, hasTouch: iPhone.hasTouch },
  },
] as const;
const themes = ["light", "dark"] as const;
const locales = ["en", "zh"] as const;

test.describe("screenshots", () => {
  test.skip(!dir, "Set HEARTH_SHOTS_DIR to take screenshots.");

  for (const size of sizes) {
    for (const theme of themes) {
      for (const locale of locales) {
        test.describe(`${size.name} ${theme} ${locale}`, () => {
          test.use({ ...size.use, deviceScaleFactor: scale });
          const file = (screen: string) => join(dir ?? ".", `${screen}-${size.name}-${theme}-${locale}.png`);

          test("empty shell", async ({ page, api }) => {
            api.setSession({ ...api.session, user: { ...api.session.user, theme, locale } });
            // Today on a first visit: "Start tracking"; then with a kind picked from it, which stays for the next.
            await page.goto("/");
            await page.getByTestId("start-card").waitFor();
            await shot(page, file("today-first"));
            await page.getByTestId("start-card").getByRole("button", { name: locale === "zh" ? "睡眠" : "Sleep", exact: true }).click();
            await page.getByTestId("tile").waitFor();
            await whole(page, () => shot(page, file("today-started")));
            await page.goto("/settings");
            await page.getByRole("heading", { level: 1 }).waitFor();
            await shot(page, file("settings"));
            await page.goto("/");
            await page.getByRole("heading", { level: 1 }).waitFor();
            await page.keyboard.press("Control+K");
            await page.getByRole("dialog").waitFor();
            await shot(page, file("switcher"));
            await page.getByRole("combobox").fill(locale === "zh" ? "深色" : "zzz");
            await shot(page, file("switcher-typed"));
          });

          test("with Wealth and GitHub Trending", async ({ page, api }) => {
            // Two accounts in Wealth, and GitHub Trending turned on, following Rust.
            api.setSession(sessionWithFamily({ theme, locale }));
            api.wealth[PERSONAL_SPACE] = sampleWealth();
            api.github[PERSONAL_SPACE] = sampleGithub();
            await page.goto("/");
            await page.getByTestId("github-card").getByRole("list").waitFor();
            await page.getByTestId("wealth-card").getByRole("img").waitFor();
            await shot(page, file("today-cards"));
            await page.goto("/wealth");
            await page.getByTestId("worth-total").waitFor();
            await shot(page, file("wealth"));
            // Net worth's line, drawn to the charts' standard since step 9, with its table open.
            const history = page.locator("section", { has: page.locator('figure[data-chart="line"]') });
            await history.locator("summary").click();
            await whole(page, () => history.screenshot({ path: file("wealth-line"), animations: "disabled" }));
            // The sheet's money form, opened by a tap with its amount focused, the keypad's field on a phone.
            await page.getByRole("button", { name: locale === "zh" ? "记支出" : "Log spending" }).click();
            await page.getByRole("dialog").getByRole("textbox").first().waitFor();
            await shot(page, file("wealth-sheet"));
            await page.keyboard.press("Escape");
            // Adding an account: its balance and the day of it; and Update balances, its day as wide as a date.
            await page.getByRole("button", { name: locale === "zh" ? "添加账户" : "Add an account" }).first().click();
            await page.getByRole("dialog").getByRole("textbox").first().waitFor();
            await shot(page, file("wealth-account"));
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: locale === "zh" ? "更新余额" : "Update balances" }).first().click();
            await page.getByRole("dialog").getByRole("textbox").first().waitFor();
            await shot(page, file("wealth-balances"));
            await page.keyboard.press("Escape");
            // The rate of the yuan, its box as wide as a rate, with Save beside it.
            const rate = page.getByLabel(locale === "zh" ? "1 美元兑人民币" : "Yuan per US dollar");
            await rate.scrollIntoViewIfNeeded();
            await rate.locator("xpath=ancestor::form[1]").screenshot({ path: file("wealth-rate"), animations: "disabled" });
            await page.goto("/github");
            await page.getByTestId("github-lists").getByRole("list").waitFor();
            await shot(page, file("github"));
          });

          test("Today, Trends and rest days, with numbers", async ({ page, api }) => {
            api.setSession(sessionWithFamily({ theme, locale }));
            giveNumbers(api);
            await page.goto("/");
            await page.getByTestId("tile").first().waitFor();
            await page.getByTestId("github-card").getByRole("list").waitFor();
            await page.getByTestId("wealth-card").getByRole("img").waitFor();
            await whole(page, () => shot(page, file("today")));
            // A count of one's own added to with a tap, with its Undo.
            const water = page.locator(`[data-testid="tile"][data-metric="${WATER}"]`);
            await water.locator("[data-add-one]").click();
            await water.getByRole("button", { name: locale === "zh" ? /撤销/ : /Undo/ }).waitFor();
            await water.screenshot({ path: file("today-undo"), animations: "disabled" });
            // A tile's sheet, opened by a tap with its field focused.
            await page.getByTestId("tile").first().locator("[data-log]").click();
            await page.getByRole("dialog").locator("[data-sheet-focus]").first().waitFor();
            await shot(page, file("today-sheet"));
            await page.keyboard.press("Escape");
            await page.goto("/trends");
            await page.getByTestId("trends").getByRole("listitem").first().waitFor();
            await expect(page.getByTestId("trends").locator("figure")).toHaveCount(6);
            await whole(page, () => shot(page, file("trends")));
            await page.getByRole("banner").getByRole("button", { name: locale === "zh" ? "添加指标" : "Add a metric" }).click();
            await page.getByRole("dialog").getByRole("combobox").first().waitFor();
            await shot(page, file("trends-add"));
            await page.keyboard.press("Escape");
            // An archived metric's page.
            await page.goto(`/trends/${PERSONAL_SPACE}/${READING}`);
            await metricShown(page);
            await whole(page, () => shot(page, file("metric-archived")));
            await page.goto("/settings");
            const rest = page.getByTestId("rest-days");
            await rest.locator("li[data-rest]").first().waitFor();
            await rest.screenshot({ path: file("rest-days"), animations: "disabled" });
          });

          test("a metric's page in each period, with a target a day and a week, Change, and Spending's months", async ({ page, api }) => {
            api.setSession(sessionWithFamily({ theme, locale }));
            giveNumbers(api);
            const spans = locale === "zh" ? { week: "周", year: "年", all: "全部" } : { week: "Week", year: "Year", all: "All" };
            const chart = page.getByTestId("metric-chart");
            // Sleep, in bars against 8 hours a day; a mood, a line against 4 a day: the month whole, then each other period's chart.
            for (const [metric, name] of [
              [SLEEP, "metric"],
              [MOOD, "metric-mood"],
            ] as const) {
              await page.goto(`/trends/${PERSONAL_SPACE}/${metric}`);
              let caption = await metricShown(page);
              await page.getByTestId("metric-year").getByRole("img").waitFor();
              await whole(page, () => shot(page, file(name)));
              for (const [span, label] of Object.entries(spans)) {
                await chart.getByRole("button", { name: label, exact: true }).click();
                caption = await metricShown(page, caption);
                await chart.screenshot({ path: file(`${name}-${span}`), animations: "disabled" });
              }
            }
            // An entry's Change, on the mood's page as it was left: all of it.
            await page.getByTestId("metric-entries").locator("li[data-entry]").first().getByRole("button").first().click();
            await page.getByRole("dialog").getByRole("textbox").first().waitFor();
            await shot(page, file("metric-change"));
            await page.keyboard.press("Escape");
            // Workouts against 150 minutes a week: the month, then the year by week, each week against it.
            await page.goto(`/trends/${PERSONAL_SPACE}/${WORKOUT}`);
            const caption = await metricShown(page);
            await whole(page, () => shot(page, file("metric-workout")));
            await chart.getByRole("button", { name: spans.year, exact: true }).click();
            await metricShown(page, caption);
            await chart.screenshot({ path: file("metric-workout-year"), animations: "disabled" });
            // Spending's month by category against its budget, an entry's Change, then the month before, over budget.
            await page.goto(`/trends/${PERSONAL_SPACE}/${SPENDING}`);
            await page.getByTestId("by-category").waitFor();
            await page.getByTestId("metric-entries").locator("li[data-entry]").first().waitFor();
            await whole(page, () => shot(page, file("metric-spending")));
            await page.getByTestId("metric-entries").locator("li[data-entry]").first().getByRole("button").first().click();
            await page.getByRole("dialog").getByRole("textbox").first().waitFor();
            await shot(page, file("metric-spending-change"));
            await page.keyboard.press("Escape");
            const heading = page.getByTestId("metric-month").getByRole("heading", { level: 2 });
            const shown = await heading.textContent();
            await page.getByRole("button", { name: locale === "zh" ? "上个月" : "Previous month" }).click();
            await expect(heading).not.toHaveText(shown ?? "");
            await expect(page.getByTestId("metric-entries").locator("li[data-entry]")).toHaveCount(8);
            await whole(page, () => shot(page, file("metric-spending-earlier")));
          });

          test("charts and the number sheet", async ({ page, api }) => {
            // Lin and Kim are in the family; what is drawn is the signed-in person's own numbers, in their units:
            // on a phone, pounds and miles in English and jin in Chinese, so that each is seen; else metric.
            ownAFamily(api, { theme, locale, ...(size.phone ? (locale === "en" ? { units: "us" as const } : { jin: true }) : {}) });
            await page.goto("/shots.html");
            await page.locator("[data-shot] figure").first().waitFor();
            await shot(page, file("charts"));
            // The tables of a line and of bars, open as a reader opens them.
            for (const chart of ["line", "bars"]) await page.locator(`figure[data-chart="${chart}"] summary`).first().click();
            await whole(page, async () => {
              for (const part of ["tiles", "lines", "lines-few", "bars", "dots"]) {
                await page.locator(`[data-shot="${part}"]`).screenshot({ path: file(`charts-${part}`), animations: "disabled" });
              }
            });
            // Each form of the sheet, opened by a tap as a tile's will be: the whole screen of a phone, the dialog on a desktop.
            const dialog = page.getByRole("dialog");
            const sheet = (name: string) => (size.phone ? shot(page, file(name)) : dialog.screenshot({ path: file(name), animations: "disabled" }));
            for (const kind of ["sleep", "steps", "weight", "mood", "distance", "own"]) {
              await page.locator(`[data-shot-sheet="${kind}"]`).click();
              await dialog.locator("[data-sheet-focus]").first().waitFor();
              await sheet(`sheet-${kind}`);
              if (kind === "sleep") {
                // The night before last, chosen; then a number no entry may hold, refused.
                await dialog.getByRole("button", { name: locale === "zh" ? "前晚" : "The night before last" }).click();
                await sheet("sheet-sleep-before");
                await dialog.getByRole("textbox").fill("25");
                await dialog.getByRole("button", { name: locale === "zh" ? "记录" : "Log", exact: true }).click();
                await dialog.getByRole("status").filter({ hasText: /\S/ }).waitFor();
                await sheet("sheet-sleep-refused");
              }
              await page.keyboard.press("Escape");
              await dialog.waitFor({ state: "hidden" });
            }
          });

          test("a family in Settings", async ({ page, api }) => {
            ownAFamily(api, { theme, locale });
            await page.goto("/settings");
            const family = page.getByRole("main").getByRole("region", { name: "Family" });
            await family.getByText("lin@example.com").waitFor();
            await family.screenshot({ path: file("group-card"), animations: "disabled" });
            await family.getByRole("button", { name: /Add a person|添加成员/ }).click();
            await page.getByRole("dialog").getByRole("textbox").waitFor();
            await shot(page, file("group-add"));
            await page.keyboard.press("Escape");
            await family.getByRole("button", { name: /Lin Example/ }).click();
            await page.getByRole("dialog").getByRole("group").waitFor();
            await shot(page, file("group-member"));
            await page.keyboard.press("Escape");
            // The only person left deletes the group with what it holds.
            api.setSession({
              ...api.session,
              spaces: api.session.spaces.map((space) => (space.id === FAMILY_SPACE ? { ...space, members: space.members.slice(0, 1) } : space)),
            });
            api.groups[FAMILY_SPACE]!.metrics = 4;
            await page.reload();
            await family.getByRole("button", { name: /Leave the group|退出群组/ }).click();
            await page.getByRole("dialog").getByRole("listitem").first().waitFor();
            await shot(page, file("group-delete"));
          });

          test("offline, entries waiting, a sign-in that has ended, refusals and signing out", async ({ page, api }) => {
            test.slow();
            // Sam's own numbers, as on Today with numbers, kept on the device once Today has been read online.
            api.setSession(sessionWithFamily({ theme, locale }));
            giveNumbers(api);
            const zh = locale === "zh";
            const tile = (metric: string) => page.locator(`[data-testid="tile"][data-metric="${metric}"]`);
            const dialog = page.getByRole("dialog");
            const logSleep = async (hours: string, take?: string) => {
              await tile(SLEEP).locator("[data-log]").click();
              await dialog.locator("[data-sheet-focus]").first().waitFor();
              await dialog.getByRole("textbox").fill(hours);
              if (take) await shot(page, file(take));
              await dialog.getByRole("button", { name: zh ? "记录" : "Log", exact: true }).click();
              await dialog.waitFor({ state: "hidden" });
            };
            await page.goto("/");
            await page.getByTestId("tile").first().waitFor();
            await expect.poll(() => keptMetrics(page)).toBe(6);

            // Started again with no network: Today from what the device kept, marked Offline, a tile for each metric.
            await page.route("**/api/**", noNetwork);
            await page.reload();
            await page.getByTestId("offline-card").waitFor();
            await whole(page, () => shot(page, file("today-offline")));
            // A night's sleep logged on the sheet, which holds no last value offline; then Water's +1, twice.
            await logSleep("7.5", "today-offline-sheet");
            for (const count of ["2", "3"]) {
              await tile(WATER).locator("[data-add-one]").click();
              await expect(page.getByTestId("queue-waiting")).toContainText(count);
            }
            await whole(page, () => shot(page, file("today-offline-waiting")));

            // The network back, but the sign-in ended meanwhile: Access answers 401 to everything, and the copy stays.
            await page.unroute("**/api/**", noNetwork);
            await page.route("**/api/**", signInEnded);
            await page.evaluate(() => window.dispatchEvent(new Event("online")));
            await page.getByTestId("queue-sign-in").waitFor();
            await whole(page, () => shot(page, file("today-offline-signin")));
            // Started again so: the first answer is 401, and Hearth says to sign in again.
            await page.reload();
            await page.getByRole("heading", { level: 1 }).waitFor();
            await shot(page, file("signin-start"));

            // Signed in on load, Access then answering 401 to what is sent: Today drawn, each tile saying what waits for a sign-in.
            await page.unroute("**/api/**", signInEnded);
            await page.route(ENTRIES, logsAnswered(signInEnded));
            await page.reload();
            await page.getByTestId("queue-sign-in").waitFor();
            await page.getByTestId("github-card").getByRole("list").waitFor();
            await page.getByTestId("wealth-card").getByRole("img").waitFor();
            await page.route("**/api/**", signInEnded);
            await whole(page, () => shot(page, file("today-signin")));

            // Signed in again: Hearth turns the three down, as it does entries for a metric deleted since, and says so until dismissed.
            await page.unroute("**/api/**", signInEnded);
            await page.unroute(ENTRIES);
            await page.route(ENTRIES, logsAnswered(turnedDown));
            await page.reload();
            await page.getByTestId("queue-refused").waitFor();
            await page.getByTestId("tile").first().waitFor();
            await shot(page, file("today-refused"));
            await page.getByTestId("queue-refused").getByRole("button").click();
            await page.getByTestId("queue-refused").waitFor({ state: "hidden" });

            // Two nights logged online with no answer: they wait on the device, and the sleep tile says so.
            await page.unroute(ENTRIES);
            await page.route(ENTRIES, logsAnswered(noNetwork));
            await logSleep("7.5");
            await logSleep("8");
            await expect(page.getByTestId("queue-waiting")).toContainText("2");
            await whole(page, () => shot(page, file("today-waiting")));
            // "Update balances" with no answer either: kept on the device, and said so on Wealth's page.
            await page.route("**/api/spaces/*/balances", (route) => (route.request().method() === "POST" ? noNetwork(route) : route.fallback()));
            await page.goto("/wealth");
            await page.getByTestId("worth-total").waitFor();
            await page.getByRole("button", { name: zh ? "更新余额" : "Update balances" }).first().click();
            // The first account's balance, after the day.
            const balance = dialog.locator('input[inputmode="decimal"]').first();
            await expect(balance).toBeEnabled();
            await balance.fill("52000");
            await dialog.getByRole("button", { name: zh ? "保存" : "Save", exact: true }).click();
            await dialog.waitFor({ state: "hidden" });
            await expect(page.getByTestId("queue-waiting")).toContainText("3");
            await shot(page, file("wealth-waiting"));

            // Signing out with the three unsent: Settings' sign-out, then what it asks.
            await page.goto("/settings");
            const signOut = page.getByRole("main").getByRole("button", { name: zh ? "退出登录" : "Sign out", exact: true });
            await signOut.scrollIntoViewIfNeeded();
            await expect(page.getByTestId("queue-waiting")).toContainText("3");
            await shot(page, file("settings-signout"));
            await signOut.click();
            await dialog.waitFor();
            await shot(page, file("signout-unsent"));
            await dialog.getByRole("button", { name: zh ? "取消" : "Cancel" }).click();
          });

          test("a sign-in that has ended with nothing waiting", async ({ page, api }) => {
            // Trends asks three times more before it says it could not load.
            test.slow();
            api.setSession(sessionWithFamily({ theme, locale }));
            giveNumbers(api);
            await page.goto("/");
            await page.getByTestId("tile").first().waitFor();
            // Access answers 401 to everything from now on: Trends cannot be read, and the shell says why.
            await page.route("**/api/**", signInEnded);
            await page.getByRole("link", { name: locale === "zh" ? "全部趋势" : "All trends" }).click();
            await page.getByTestId("queue-sign-in").waitFor();
            await page.getByRole("button", { name: locale === "zh" ? "重试" : "Try again" }).first().waitFor();
            await shot(page, file("trends-ended"));
          });

          test("a start offline with no metric kept", async ({ page, api }) => {
            api.setSession({ ...api.session, user: { ...api.session.user, theme, locale } });
            await page.goto("/");
            await page.getByTestId("start-card").waitFor();
            await expect.poll(() => keptMetrics(page)).toBe(0);
            await page.route("**/api/**", noNetwork);
            await page.reload();
            await page.getByTestId("offline-card").waitFor();
            await shot(page, file("today-offline-empty"));
          });

          test("Your data: downloading, deleting all of it, then Today, Trends and Wealth", async ({ page, api }) => {
            test.slow();
            // Sam's own numbers, as on Today with numbers; Trends read first, as a person who looked at it before going to Me.
            api.setSession(sessionWithFamily({ theme, locale }));
            giveNumbers(api);
            const zh = locale === "zh";
            const dialog = page.getByRole("dialog");
            const card = page.getByTestId("your-data");
            // What the card says under its two buttons, the download's and the deletion's.
            const said = card.getByRole("status");
            await page.goto("/");
            await page.getByTestId("tile").first().waitFor();
            await page.getByRole("link", { name: zh ? "全部趋势" : "All trends" }).click();
            await page.getByTestId("trends").getByRole("listitem").first().waitFor();
            await page.locator('nav a[href="/settings"]:visible').click();
            await page.getByTestId("rest-days").locator("li[data-rest]").first().waitFor();
            await card.scrollIntoViewIfNeeded();
            await card.screenshot({ path: file("your-data"), animations: "disabled" });
            await shot(page, file("settings-your-data"));

            // "Download my numbers" while the file comes, then once it could not be read.
            const download = card.getByRole("button").first();
            let send = () => {};
            const sending = new Promise<void>((resolve) => (send = resolve));
            await page.route("**/api/me/numbers.csv", async (route) => {
              await sending;
              await route.fallback();
            });
            const saved = page.waitForEvent("download");
            await download.click();
            await expect(download).toHaveText(zh ? "正在下载…" : "Downloading…");
            await card.screenshot({ path: file("your-data-downloading"), animations: "disabled" });
            send();
            await saved;
            await expect(download).toHaveText(zh ? "下载我的数据" : "Download my numbers");
            await page.unroute("**/api/me/numbers.csv");
            await page.route("**/api/me/numbers.csv", (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "Sample failure" } } }));
            await download.click();
            await expect(said).toHaveText([zh ? "无法下载你的数据，请重试。" : "Your numbers could not be downloaded. Try again.", ""]);
            await card.screenshot({ path: file("your-data-download-failed"), animations: "disabled" });
            await page.unroute("**/api/me/numbers.csv");

            // "Delete all my numbers": its dialog as it opens, unticked, then ticked; the whole screen of a phone, and the dialog on a desktop.
            const take = async (name: string) => {
              await shot(page, file(name));
              if (!size.phone) await dialog.screenshot({ path: file(`${name}-dialog`), animations: "disabled" });
            };
            await card.getByRole("button", { name: zh ? "删除我的所有数据" : "Delete all my numbers" }).click();
            const tick = dialog.getByRole("checkbox");
            await tick.waitFor();
            const confirm = dialog.getByRole("button").last();
            await expect(confirm).toBeDisabled();
            await take("your-data-delete");
            await tick.check();
            await expect(confirm).toBeEnabled();
            await take("your-data-delete-ticked");
            // Sent, with no answer yet; then turned down, which the dialog says and stays.
            let refuse = () => {};
            const refusing = new Promise<void>((resolve) => (refuse = resolve));
            await page.route("**/api/me/numbers", async (route) => {
              if (route.request().method() !== "DELETE") return route.fallback();
              await refusing;
              return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Sample failure" } } });
            });
            await confirm.click();
            await expect(confirm).toHaveAccessibleName(zh ? "正在删除…" : "Deleting…");
            await take("your-data-deleting");
            refuse();
            await expect(dialog.getByRole("status")).toHaveText(zh ? "你的数据没有删除，请重试。" : "Your numbers were not deleted. Try again.");
            await expect(confirm).toBeEnabled();
            await take("your-data-delete-failed");
            await page.unroute("**/api/me/numbers");
            // Deleted: the card says so, and Rest days, read again, holds none.
            await confirm.click();
            await dialog.waitFor({ state: "hidden" });
            await expect(said).toHaveText(["", zh ? "你的所有数据都已删除。" : "All your numbers were deleted."]);
            await expect(page.getByTestId("rest-days").locator("li[data-rest]")).toHaveCount(0);
            await card.screenshot({ path: file("your-data-deleted"), animations: "disabled" });
            await whole(page, () => shot(page, file("settings-deleted")));

            // Back to Trends as the page reads it again, then Today and Wealth, each reached as a person reaches it.
            await page.goBack();
            await expect(page).toHaveURL(/\/trends$/);
            await page.getByRole("main").getByRole("button", { name: zh ? "添加指标" : "Add a metric" }).waitFor();
            await whole(page, () => shot(page, file("trends-deleted")));
            await page.locator('nav a[href="/"]:visible').click();
            await page.getByTestId("start-card").waitFor();
            await page.getByTestId("github-card").getByRole("list").waitFor();
            await whole(page, () => shot(page, file("today-deleted")));
            await page.getByTestId("wealth-card").getByRole("link").click();
            await page.getByRole("main").getByRole("button", { name: zh ? "添加账户" : "Add an account" }).first().waitFor();
            await whole(page, () => shot(page, file("wealth-deleted")));
          });
        });
      }
    }
  }

  test("screens without a session", async ({ page, api }) => {
    api.failSession(403, "not_a_member");
    await page.goto("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await shot(page, join(dir ?? ".", "not-a-member-1440x900-light-en.png"));
    api.failSession(500, "internal");
    await page.goto("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await shot(page, join(dir ?? ".", "error-1440x900-light-en.png"));
    api.setSession(api.session);
    await page.goto("/nowhere");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await shot(page, join(dir ?? ".", "not-found-1440x900-light-en.png"));
  });
});
