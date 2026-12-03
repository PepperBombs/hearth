/**
 * Each person's own day, units and currency (docs/quantified.md, "Days,
 * weeks and units"), against the stand-in server (e2e/fixtures.ts), in a
 * real browser whose time zone each test chooses: the zone set from the
 * browser while the person has none, the question a device in another zone
 * asks once for that pair, and the Appearance card, on a phone in both
 * languages. The server's side is tried in packages/server/src/app.test.ts.
 */
import type { Page } from "@playwright/test";
import { PHONE, emptySession, expect, expectNothingPastTheEdge, test } from "./fixtures.ts";

const question = (page: Page) => page.locator("[data-zone-question]");
const appearance = (page: Page) => page.getByRole("main").locator("section", { has: page.getByRole("heading", { level: 2, name: /^(Appearance|外观)$/ }) });

test("a person with no time zone yet gets the browser's, and is asked nothing", async ({ page, api }) => {
  api.setSession(emptySession({ timeZone: null }));
  await page.goto("/settings");
  await expect.poll(() => api.saved).toEqual([{ timeZone: "UTC" }]);
  await expect(appearance(page).getByText("UTC, from this device")).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});

test.describe("a device in another zone than the person's days", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("asks once for that pair: Keep leaves the days where they are", async ({ page, api }) => {
    api.setSession(emptySession({ timeZone: "Asia/Shanghai" }));
    await page.goto("/");
    await expect(question(page)).toHaveText(/This device is in America\/Los_Angeles\. Your days follow Asia\/Shanghai\./);
    await question(page).getByRole("button", { name: "Keep" }).click();
    await expect(question(page)).toHaveCount(0);

    // Not asked again on this device, on another page or after a reload.
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(appearance(page).getByText("This device is in America/Los_Angeles. Your days follow Asia/Shanghai.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expect(question(page)).toHaveCount(0);
    expect(api.saved).toEqual([]);
  });

  test("Follow this device moves the person's days to the device's zone", async ({ page, api }) => {
    api.setSession(emptySession({ timeZone: "Asia/Shanghai" }));
    await page.goto("/settings");
    await question(page).getByRole("button", { name: "Follow this device" }).click();
    await expect(question(page)).toHaveCount(0);
    await expect(appearance(page).getByText("America/Los_Angeles, from this device")).toBeVisible();
    expect(api.saved).toEqual([{ timeZone: "America/Los_Angeles" }]);
  });
});

test.describe("on a phone, in a zone with a long name", () => {
  test.use({ ...PHONE, timezoneId: "America/North_Dakota/New_Salem" });

  for (const [locale, texts] of [
    ["en", { units: "Units", us: "US (lb, mi)", jin: "Body weight in jin (斤)", currency: "Currency for totals", yuan: "Chinese yuan", follow: "Follow this device", keep: "Keep" }],
    ["zh", { units: "单位", us: "英美制（磅、英里）", jin: "体重用斤", currency: "合计用的币种", yuan: "人民币", follow: "改用这台设备的时区", keep: "保留" }],
  ] as const) {
    test(`the question and the Appearance card fit the screen, and save each choice, in ${locale}`, async ({ page, api }) => {
      api.setSession(emptySession({ locale, timeZone: "Asia/Shanghai", name: "A person with quite a long name indeed" }));
      await page.goto("/settings");
      await expect(question(page)).toContainText("America/North_Dakota/New_Salem");
      await expectNothingPastTheEdge(page);
      for (const name of [texts.follow, texts.keep]) {
        expect((await question(page).getByRole("button", { name }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      await question(page).getByRole("button", { name: texts.keep }).tap();
      await expect(question(page)).toHaveCount(0);

      const card = appearance(page);
      await card.getByRole("group", { name: texts.units }).getByRole("button", { name: texts.us }).tap();
      await card.getByRole("checkbox", { name: texts.jin }).tap();
      await card.getByRole("group", { name: texts.currency }).getByRole("button", { name: texts.yuan }).tap();
      await expect.poll(() => api.saved).toEqual([{ units: "us" }, { jin: true }, { currency: "CNY" }]);
      await expect(card.getByRole("group", { name: texts.units }).getByRole("button", { name: texts.us })).toHaveAttribute("aria-pressed", "true");
      await expect(card.getByRole("checkbox", { name: texts.jin })).toBeChecked();
      await expect(card.getByRole("group", { name: texts.currency }).getByRole("button", { name: texts.yuan })).toHaveAttribute("aria-pressed", "true");
      await card.getByRole("button", { name: texts.follow }).scrollIntoViewIfNeeded();
      await expectNothingPastTheEdge(page);
    });
  }
});
