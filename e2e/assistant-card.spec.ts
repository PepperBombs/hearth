/**
 * The Assistant card in Settings, against the stand-in server
 * (e2e/fixtures.ts), on a phone: what each person's own model may do in
 * each of their spaces, with a group its owner switched on, so that the
 * card draws the group's level, and under each space its metrics by what
 * the model may do with each (step 13 of docs/quantified.md), one of them
 * with a name as long as a metric's may be. What the card does when it is
 * pressed is tried in packages/web/src/assistant/assistant-card.test.tsx,
 * and what the levels allow in packages/server/src/assistant/switches.test.ts
 * and packages/server/src/model/tools.test.ts.
 *
 * And the dialog a group's account leads to, where its level stands over
 * who sees it: that choice's labels are too long for one row, and stay
 * inside it.
 */
import { FAMILY_SPACE, PERSONAL_SPACE, PHONE, expect, expectNothingPastTheEdge, ownAFamily, test } from "./fixtures.ts";
import { metricOf } from "./numbers-stand-in.ts";

test.describe("the Assistant card on a phone", () => {
  test.use(PHONE);

  test("fits the screen with a group's level and a long name on it, in both languages", async ({ page, api }) => {
    // One word as long as a group's name may be.
    const groupName = "TheExampleFamilyOfTheNorthernHillsAndValleysWhoWalkTogetherEveryWeekendOfTheYear".slice(0, 80);
    expect(groupName).toHaveLength(80);
    // One word as long as a metric's name may be, too.
    const metricName = "PagesOfTheLongNovelReadAloudAtBedtimeEveryNightOfTheWholeWinter".slice(0, 60);
    expect(metricName).toHaveLength(60);
    const texts = [
      {
        locale: "en",
        title: "Assistant",
        chat: "the chat",
        edit: "Read and change",
        own: "Each metric's level in your personal space",
        family: `Each metric's level in ${groupName}`,
        levels: { read: "Log and read:", log: "Log only:", hidden: "Hidden:" },
        names: { sleep: "Sleep", weight: "Weight", spending: "Spending", checking: "Checking" },
      },
      {
        locale: "zh",
        title: "AI 助手",
        chat: "对话",
        edit: "读写",
        own: "你的个人空间里每个指标的级别",
        family: `${groupName}里每个指标的级别`,
        levels: { read: "记录和读取：", log: "仅记录：", hidden: "隐藏：" },
        names: { sleep: "睡眠", weight: "体重", spending: "支出", checking: "活期" },
      },
    ] as const;

    for (const { locale, title, chat, edit, own, family, levels, names } of texts) {
      ownAFamily(api, { locale });
      api.setSession({
        ...api.session,
        spaces: api.session.spaces.map((space) => (space.id === FAMILY_SPACE ? { ...space, name: groupName, assistant: "edit" } : space)),
      });
      // The person's own: one at each level, an account among them, and one archived, which no model is told of.
      api.numbers[PERSONAL_SPACE] = [
        metricOf("k-own0000001", "sleep", { model: "read", color: "purple" }),
        metricOf("k-own0000002", "own", { name: metricName, unit: "pages", model: "read", position: 1 }),
        metricOf("k-own0000003", "spending", { currency: "USD", position: 2 }),
        metricOf("k-own0000004", "weight", { model: "hidden", position: 3 }),
        metricOf("k-own0000005", "balance", { name: names.checking, account: "checking", currency: "USD", model: "hidden", position: 4 }),
        metricOf("k-own0000006", "steps", { model: "read", position: 5, archivedAt: "2026-11-01T08:00:00.000Z" }),
      ];
      // The family's, which are its Wealth's: each at the level a metric starts at.
      api.numbers[FAMILY_SPACE] = [
        metricOf("k-fam0000001", "spending", { currency: "USD" }),
        metricOf("k-fam0000002", "balance", { name: metricName, account: "savings", currency: "USD", position: 1 }),
      ];
      await page.goto("/settings");
      const card = page.getByRole("main").getByRole("region", { name: title, exact: true });
      await card.scrollIntoViewIfNeeded();
      await expect(card.getByRole("link", { name: chat })).toHaveAttribute("href", "/chat");
      const row = card.getByTestId(`assistant-space-${FAMILY_SPACE}`);
      await expect(row.getByText(groupName, { exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: edit })).toHaveAttribute("aria-pressed", "true");
      // A level per space, and nothing per app: Hearth has none.
      await expect(card.getByRole("checkbox")).toHaveCount(0);

      // Under each space, its open metrics by level, what the model may read first; each leads to where its level is changed.
      const mine = card.getByRole("list", { name: own, exact: true });
      await expect(mine.getByRole("listitem")).toHaveText([
        new RegExp(`^${levels.read}\\s*${names.sleep}\\s*${metricName}$`),
        new RegExp(`^${levels.log}\\s*${names.spending}$`),
        new RegExp(`^${levels.hidden}\\s*${names.weight}\\s*${names.checking}$`),
      ]);
      await expect(mine.getByRole("link", { name: names.sleep, exact: true })).toHaveAttribute("href", `/trends/${PERSONAL_SPACE}/k-own0000001`);
      await expect(mine.getByRole("link", { name: names.checking, exact: true })).toHaveAttribute("href", "/wealth");
      const theirs = card.getByRole("list", { name: family, exact: true });
      await expect(theirs.getByRole("listitem")).toHaveText([new RegExp(`^${levels.log}\\s*${names.spending}\\s*${metricName}$`)]);
      await expect(theirs.getByRole("link", { name: names.spending, exact: true })).toHaveAttribute("href", `/trends/${FAMILY_SPACE}/k-fam0000001`);
      await expect(theirs.getByRole("link", { name: metricName, exact: true })).toHaveAttribute("href", `/wealth/${FAMILY_SPACE}`);
      // A name of one long word wraps inside the card, and each name is a target a finger finds, as tall as the kit's controls.
      const links = card.getByRole("list").getByRole("link");
      await expect(links).toHaveCount(7);
      for (const link of await links.all()) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expectNothingPastTheEdge(page);
    }
  });
});

test.describe("a group's account, where its level is set", () => {
  test("the choice of who sees it keeps its labels inside it, on a desktop and on a phone, in both languages", async ({ page, api }) => {
    const texts = [
      { locale: "en", add: "Add an account", seenBy: "Who sees it", labels: ["Everyone in Family", "Owners only", "Owners and chosen people"] },
      { locale: "zh", add: "添加账户", seenBy: "谁能看到", labels: ["Family 的所有人", "仅所有者", "所有者和选定的人"] },
    ] as const;
    for (const { locale, add, seenBy, labels } of texts) {
      ownAFamily(api, { locale });
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(`/wealth/${FAMILY_SPACE}`);
        await page.getByRole("button", { name: add }).first().click();
        const choice = page.getByRole("dialog").getByRole("group", { name: seenBy });
        await expect(choice.getByRole("button")).toHaveText([...labels]);
        // Three labels that one row of the dialog does not hold side by side: each wraps inside its own button, and the row grows with them.
        const outside = await choice.evaluate((row) => {
          const edge = row.getBoundingClientRect();
          return [...row.querySelectorAll("button")].flatMap((button) => {
            const box = button.getBoundingClientRect();
            const words = document.createRange();
            words.selectNodeContents(button);
            const text = words.getBoundingClientRect();
            const fits = text.top >= box.top - 0.5 && text.bottom <= box.bottom + 0.5 && text.left >= box.left - 0.5 && text.right <= box.right + 0.5;
            const held = box.top >= edge.top - 0.5 && box.bottom <= edge.bottom + 0.5 && box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5;
            return fits && held ? [] : [button.textContent];
          });
        });
        expect(outside, `${locale} at ${viewport.width}`).toEqual([]);
        await expectNothingPastTheEdge(page);
      }
    }
  });
});
