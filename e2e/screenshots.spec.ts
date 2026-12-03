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
 * The charts and every form of the number sheet of step 9 are drawn side by
 * side too, on a page built for the screenshots alone
 * (packages/web/shots.html, built only while HEARTH_SHOTS_DIR is set).
 */
import { join } from "node:path";
import { devices, type Page } from "@playwright/test";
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
