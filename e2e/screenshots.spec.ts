/**
 * Not a test: takes screenshots for looking over the design.
 * Skipped unless HEARTH_SHOTS_DIR names a folder to write to, for example
 *   HEARTH_SHOTS_DIR=/tmp/hearth-shots pnpm e2e screenshots
 * Each is taken on a desktop and on Playwright's iPhone 13, in light and
 * dark, in English and Chinese, at two device pixels to a CSS pixel; set
 * HEARTH_SHOTS_SCALE=1 for smaller files. Today, Trends, a metric's page and
 * rest days (step 10 of docs/quantified.md) are drawn with two months of
 * sample numbers; the charts and every form of the number sheet of step 9
 * are drawn side by side too, on a page built for the screenshots alone
 * (packages/web/shots.html, built only while HEARTH_SHOTS_DIR is set).
 */
import { join } from "node:path";
import { devices, type Page } from "@playwright/test";
import { FAMILY_SPACE, PERSONAL_SPACE, ownAFamily, sampleGithub, sampleWealth, sessionWithFamily, test } from "./fixtures.ts";
import { entryOf } from "./numbers-stand-in.ts";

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
            // Today on a first visit: "Start tracking".
            await page.goto("/");
            await page.getByTestId("start-card").waitFor();
            await shot(page, file("today-first"));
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
            await page.goto("/github");
            await page.getByTestId("github-lists").getByRole("list").waitFor();
            await shot(page, file("github"));
          });

          test("Today, Trends, a metric's page and rest days, with numbers", async ({ page, api }) => {
            // Two months of the person's own numbers with their rest days, two accounts and GitHub Trending.
            api.setSession(sessionWithFamily({ theme, locale }));
            api.wealth[PERSONAL_SPACE] = sampleWealth();
            api.github[PERSONAL_SPACE] = sampleGithub();
            const sleep = api.giveSampleNumbers().metrics.find((metric) => metric.kind === "sleep");
            const spending = api.wealth[PERSONAL_SPACE].month.flows[0]?.metric;
            if (!sleep || !spending) throw new Error("The sample has no Sleep or no Spending");
            // Spending's entries, as its month adds them up: lunch, and shopping outside budgets.
            const day = api.wealth[PERSONAL_SPACE].today;
            api.entries[spending.id] = [
              { ...entryOf("e-sample0032", spending.id, day, 12000, "user-1", 1), currency: "CNY", tag: "shopping" },
              { ...entryOf("e-sample0031", spending.id, day, 3500, "user-1"), currency: "CNY", tag: "food", note: "Lunch" },
            ];
            await page.goto("/");
            await page.getByTestId("tile").first().waitFor();
            await page.getByTestId("github-card").getByRole("list").waitFor();
            await whole(page, () => shot(page, file("today")));
            // A tile's sheet, opened by a tap with its field focused.
            await page.getByTestId("tile").first().locator("[data-log]").click();
            await page.getByRole("dialog").locator("[data-sheet-focus]").first().waitFor();
            await shot(page, file("today-sheet"));
            await page.keyboard.press("Escape");
            await page.goto("/trends");
            await page.getByTestId("trends").getByRole("listitem").first().waitFor();
            await whole(page, () => shot(page, file("trends")));
            await page.goto(`/trends/${PERSONAL_SPACE}/${sleep.id}`);
            await page.getByTestId("metric-chart").getByRole("img").waitFor();
            await page.getByTestId("metric-year").getByRole("img").waitFor();
            await whole(page, () => shot(page, file("metric")));
            await page.goto(`/trends/${PERSONAL_SPACE}/${spending.id}`);
            await page.getByTestId("by-category").waitFor();
            await whole(page, () => shot(page, file("metric-spending")));
            await page.goto("/settings");
            const rest = page.getByTestId("rest-days");
            await rest.locator("li[data-rest]").first().waitFor();
            await rest.screenshot({ path: file("rest-days"), animations: "disabled" });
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
