/**
 * Not a test: takes screenshots for looking over the design.
 * Skipped unless HEARTH_SHOTS_DIR names a folder to write to, for example
 *   HEARTH_SHOTS_DIR=/tmp/hearth-shots pnpm e2e screenshots
 */
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { FAMILY_SPACE, PERSONAL_SPACE, ownAFamily, sampleGithub, sampleWealth, sessionWithFamily, test } from "./fixtures.ts";

/** Animations are run to their end first, so a dialog is never caught half faded in. */
const shot = (page: Page, path: string) => page.screenshot({ path, animations: "disabled" });

const dir = process.env.HEARTH_SHOTS_DIR;
const sizes = [
  { name: "1440x900", viewport: { width: 1440, height: 900 }, isMobile: false },
  { name: "390x844", viewport: { width: 390, height: 844 }, isMobile: true },
] as const;
const themes = ["light", "dark"] as const;
const locales = ["en", "zh"] as const;

test.describe("screenshots", () => {
  test.skip(!dir, "Set HEARTH_SHOTS_DIR to take screenshots.");

  for (const size of sizes) {
    for (const theme of themes) {
      for (const locale of locales) {
        test.describe(`${size.name} ${theme} ${locale}`, () => {
          test.use({ viewport: size.viewport, isMobile: size.isMobile, hasTouch: size.isMobile, deviceScaleFactor: 2 });
          const file = (screen: string) => join(dir ?? ".", `${screen}-${size.name}-${theme}-${locale}.png`);

          test("empty shell", async ({ page, api }) => {
            api.setSession({ ...api.session, user: { ...api.session.user, theme, locale } });
            await page.goto("/");
            await page.getByRole("heading", { level: 1 }).waitFor();
            await shot(page, file("dashboard"));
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
            await shot(page, file("dashboard-cards"));
            await page.goto("/wealth");
            await page.getByTestId("worth-total").waitFor();
            await shot(page, file("wealth"));
            // The sheet's money form, opened by a tap with its amount focused, the keypad's field on a phone.
            await page.getByRole("button", { name: locale === "zh" ? "记支出" : "Log spending" }).click();
            await page.getByRole("dialog").getByRole("textbox").first().waitFor();
            await shot(page, file("wealth-sheet"));
            await page.keyboard.press("Escape");
            await page.goto("/github");
            await page.getByTestId("github-lists").getByRole("list").waitFor();
            await shot(page, file("github"));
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
