/**
 * The web app against the real server (see playwright.config.ts for how it is started).
 * Everything else in this folder answers /api itself, but for the chat's
 * conversations (chat-history.spec.ts); these few tests check that the two
 * halves really fit: the session, saving preferences, the security headers
 * the server sends, the screen for someone who was not invited, Wealth's
 * accounts in dollars and yuan with net worth ≈ at the rate, Lin's
 * spending in yuan against its budget in both languages, Lin logging her
 * weight on her phone in two taps on her own today in Asia/Shanghai, the
 * only person in a group leaving it, which deletes it with everything in
 * it, and the service worker. Hearth has no apps since December 2026
 * (docs/quantified.md); GitHub Trending, Hearth's own since step 8, is
 * tried in github.spec.ts.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PHONE } from "./fixtures.ts";
import { dayIn } from "./numbers-stand-in.ts";
import { GUEST_URL, MEMBER_EMAIL, MEMBER_URL, OWNER_EMAIL, SERVER_VERSION } from "./servers.ts";

// The tests share one person's saved preferences, so they run in order.
test.describe.configure({ mode: "serial" });

/** Collects script errors and anything the browser refused because of the Content-Security-Policy. */
function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  return problems;
}

async function savePreferences(page: Page, action: () => Promise<void>): Promise<void> {
  // Not the zone the web app sets by itself while the owner has none: the save the action asks for.
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/me") &&
      response.request().method() === "PATCH" &&
      !("timeZone" in ((response.request().postDataJSON() as Record<string, unknown> | null) ?? {})),
  );
  await action();
  expect((await saved).status()).toBe(200);
}

/** What the tests read of a session. */
type SessionNow = { user: { id: string; timeZone: string | null }; spaces: { id: string; kind: string; name: string; held?: string[] }[] };

/** The owner's session as the server gives it now. */
async function sessionOf(api: APIRequestContext): Promise<SessionNow> {
  return (await (await api.get("/api/session")).json()) as SessionNow;
}

test("the owner gets the shell, with nothing blocked by the server's security headers", async ({ page, request }) => {
  const problems = watchForProblems(page);
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain("script-src 'self'");
  // The owner's days follow the zone of the first browser they used, as the server knows it.
  await expect.poll(async () => (await sessionOf(request)).user.timeZone).toBe("UTC");

  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  // The owner tracks nothing yet: Today offers what to start with.
  await expect(page.getByRole("heading", { name: "Start tracking" })).toBeVisible();
  // The script that sets the theme before first paint ran, despite inline scripts being forbidden.
  await expect(page.locator("html")).toHaveAttribute("data-theme", /^(light|dark)$/);

  await page.getByRole("link", { name: "Settings" }).click();
  const account = page.locator("section", { has: page.getByRole("heading", { name: "Account" }) });
  await expect(account.getByText(OWNER_EMAIL).first()).toBeVisible();
  await expect(account.getByTestId("build-version")).toHaveText(SERVER_VERSION);

  // A reload on a client-side address is answered with the app, not a 404.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("theme, language, name, units and jin are stored by the server, not just by the browser", async ({ page }) => {
  await page.goto("/settings");
  const theme = () => page.getByRole("group", { name: /^(Theme|主题)$/ });
  const language = () => page.getByRole("group", { name: /^(Language|语言)$/ });

  await savePreferences(page, () => theme().getByRole("button", { name: /^(Dark|深色)$/ }).click());
  await savePreferences(page, () => language().getByRole("button", { name: "中文" }).click());
  const name = page.getByLabel("名字");
  await name.fill("Sam Example");
  await savePreferences(page, () => name.press("Enter"));
  const units = () => page.getByRole("group", { name: /^(Units|单位)$/ });
  const jin = () => page.getByRole("checkbox", { name: /^(Body weight in jin \(斤\)|体重用斤)$/ });
  await savePreferences(page, () => units().getByRole("button", { name: "英美制（磅、英里）" }).click());
  await savePreferences(page, () => jin().check());

  // Forget everything this browser remembered: what comes back now comes from the server.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "设置" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  await expect(page.getByLabel("名字")).toHaveValue("Sam Example");
  await expect(units().getByRole("button", { name: "英美制（磅、英里）" })).toHaveAttribute("aria-pressed", "true");
  await expect(jin()).toBeChecked();

  // Put things back for whoever runs next against the same server.
  await savePreferences(page, () => jin().uncheck());
  await savePreferences(page, () => units().getByRole("button", { name: "公制（千克、千米）" }).click());
  await savePreferences(page, () => language().getByRole("button", { name: "English" }).click());
  await savePreferences(page, () => theme().getByRole("button", { name: "System" }).click());
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

test("someone who was never invited gets the not-a-member screen", async ({ page }) => {
  const session = page.waitForResponse((response) => response.url().endsWith("/api/session"));
  await page.goto(GUEST_URL);
  expect((await session).status()).toBe(403);
  await expect(page.getByRole("heading", { level: 1, name: "You are not a member yet" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("the owner updates two accounts, in dollars and yuan, and sees net worth ≈ at the rate", async ({ page, request }) => {
  test.setTimeout(60_000);
  const stamp = Date.now().toString(36);
  const checking = `Checking ${stamp}`;
  const savings = `Savings ${stamp}`;
  const problems = watchForProblems(page);
  const own = (await sessionOf(request)).spaces.find((space) => space.kind === "personal")!.id;
  type WealthNow = { rate: number | null; accounts: { metric: { id: string; name: string } }[]; worth: { currency: string; total: number; approximate: boolean } | null };
  const wealthNow = async () => (await (await request.get(`/api/spaces/${own}/wealth`)).json()) as WealthNow;
  // This test counts on the owner's own Wealth holding nothing else.
  expect((await wealthNow()).accounts).toEqual([]);

  try {
    await page.goto("/wealth");
    await expect(page.getByRole("heading", { level: 1, name: "Wealth" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No accounts yet" })).toBeVisible();

    // Two accounts, each with what it holds today: one in dollars, one in yuan.
    for (const [name, currency, balance] of [
      [checking, "US dollar", "1000"],
      [savings, "Chinese yuan", "7200"],
    ] as const) {
      await page.getByRole("button", { name: "Add an account" }).first().click();
      const form = page.getByRole("dialog", { name: "New account" });
      await form.getByLabel("Name").fill(name);
      await form.getByLabel("Type").selectOption(currency === "US dollar" ? "checking" : "savings");
      await form.getByRole("button", { name: currency }).click();
      await form.getByLabel("Balance").fill(balance);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(form).toBeHidden();
      await expect(page.getByRole("listitem").filter({ hasText: name })).toBeVisible();
    }
    // Dollars and yuan are not added together without a rate.
    await expect(page.getByTestId("net-worth").getByText("Set a rate to add dollars and yuan together.")).toBeVisible();
    const rate = page.getByLabel("Yuan per US dollar");
    await rate.fill("7.2");
    await rate.press("Enter");
    await expect(page.getByTestId("worth-total")).toHaveText("≈ $2,000.00 at 7.2");

    // Update balances: both on one form, each box starting at what it holds.
    await page.getByRole("button", { name: "Update balances" }).click();
    const update = page.getByRole("dialog", { name: "Update balances" });
    await expect(update.getByLabel(checking)).toHaveValue("1000");
    await expect(update.getByLabel(savings)).toHaveValue("7200");
    await update.getByLabel(checking).fill("1,250");
    await update.getByLabel(savings).fill("7920");
    await update.getByRole("button", { name: "Save" }).click();
    await expect(update).toBeHidden();
    await expect(page.getByText("2 balances saved.")).toBeVisible();
    // $1,250 and ¥7,920, which is $1,100 at 7.2.
    await expect(page.getByTestId("worth-total")).toHaveText("≈ $2,350.00 at 7.2");
    await expect(page.getByTestId("by-currency")).toHaveText("$1,250.00CN¥7,920.00");
    const now = await wealthNow();
    expect(now.rate).toBe(7.2);
    expect(now.worth).toEqual(expect.objectContaining({ currency: "USD", total: 235000, approximate: true }));

    // Today's "Net worth" says the same.
    await page.goto("/");
    await expect(page.getByTestId("wealth-card").getByText("≈ $2,350.00 at 7.2")).toBeVisible();
    expect(problems).toEqual([]);
  } finally {
    // Put things back for whoever runs next against the same server.
    for (const account of (await wealthNow()).accounts) {
      if (account.metric.name === checking || account.metric.name === savings) {
        await request.delete(`/api/spaces/${own}/metrics/${account.metric.id}`, { data: { confirm: account.metric.name } });
      }
    }
    await request.put(`/api/spaces/${own}/rate`, { data: { cnyPerUsd: null } });
  }
});

test("Lin logs spending in yuan with a category, and sees the month against its budget and what was spent outside budgets, in both languages", async ({
  request,
  browser,
  playwright,
}) => {
  test.setTimeout(90_000);
  // A name of its own, so that a group an earlier run left on a reused server is not taken for this one.
  const groupName = `Spending family ${Date.now().toString(36)}`;
  const linApi = await playwright.request.newContext({ baseURL: MEMBER_URL });
  const linContext = await browser.newContext({ baseURL: MEMBER_URL });
  const linPage = await linContext.newPage();
  const problems = watchForProblems(linPage);
  let groupId = "";
  let linId = "";
  let linsSpace = "";
  let before: { locale: string; currency: string | null } | null = null;
  type MonthNow = { month: { flows: { metric: { id: string; kind: string; name: string | null } }[] } };
  const wealthOfLin = async () => (await (await linApi.get(`/api/spaces/${linsSpace}/wealth`)).json()) as MonthNow;

  try {
    // Lin comes onto the server by the owner's invitation to a group (at once, if an earlier test introduced her).
    const created = await request.post("/api/spaces", { data: { name: groupName } });
    expect(created.status()).toBe(201);
    groupId = ((await created.json()) as { id: string }).id;
    expect((await request.post(`/api/spaces/${groupId}/members`, { data: { email: MEMBER_EMAIL } })).status()).toBe(200);
    const linSession = (await (await linApi.get("/api/session")).json()) as SessionNow & { user: { locale: string; currency: string | null } };
    linId = linSession.user.id;
    linsSpace = linSession.spaces.find((space) => space.kind === "personal")!.id;
    before = { locale: linSession.user.locale, currency: linSession.user.currency };
    // She reads Hearth in English, with no currency of her own chosen: dollars, until she says yuan.
    expect((await linApi.patch("/api/me", { data: { locale: "en" } })).status()).toBe(200);
    // This test counts on Lin's own Wealth holding no Spending yet.
    expect((await wealthOfLin()).month.flows).toEqual([]);

    await linPage.goto("/wealth");
    await expect(linPage.getByRole("heading", { level: 1, name: "Wealth" })).toBeVisible();
    const log = async (amount: string, category: string, note?: string) => {
      await linPage.getByRole("button", { name: "Log spending" }).click();
      const sheet = linPage.getByRole("dialog", { name: "Log spending" });
      await sheet.getByLabel("Amount").fill(amount);
      await sheet.getByRole("button", { name: "Chinese yuan" }).click();
      await sheet.getByLabel("Category").selectOption(category);
      if (note) await sheet.getByLabel("Note").fill(note);
      await sheet.getByRole("button", { name: "Log", exact: true }).click();
      await expect(sheet).toBeHidden();
    };

    // Lunch, ¥35 of food: her first log defines her Spending.
    await log("35", "food", "Lunch");
    await expect(linPage.getByText("Logged.")).toBeVisible();
    const spending = linPage.getByRole("region", { name: "Spending" });
    await expect(spending.getByText("CN¥35.00").first()).toBeVisible();

    // A budget of ¥1,000 a month for food, and ¥120 of shopping outside it.
    await spending.getByRole("button", { name: "Add a budget" }).click();
    const budget = linPage.getByRole("dialog", { name: "New budget" });
    await expect(budget.getByLabel("Category")).toHaveValue("food");
    await budget.getByLabel("Each month").fill("1000");
    await budget.getByRole("button", { name: "Chinese yuan" }).click();
    await budget.getByRole("button", { name: "Save" }).click();
    await expect(budget).toBeHidden();
    await log("120", "shopping");

    // The month: what was spent, food against its budget, and what was spent outside budgets.
    await expect(spending.locator("dl")).toHaveText("Spent this monthCN¥155.00");
    await expect(spending.getByTestId("budgets").getByRole("listitem")).toHaveText([
      "All budgetsCN¥35.00 of CN¥1,000.00 · CN¥965.00 left",
      "Food & diningCN¥35.00 of CN¥1,000.00 · CN¥965.00 left",
    ]);
    await expect(spending.getByTestId("outside-budgets")).toHaveText("Spent outside budgets: CN¥120.00");
    // As the server keeps it: each entry in yuan, with its category.
    const metricId = (await wealthOfLin()).month.flows[0]!.metric.id;
    const entries = (await (await linApi.get(`/api/spaces/${linsSpace}/metrics/${metricId}/entries`)).json()) as {
      entries: { value: number; currency: string; tag: string; note: string | null }[];
    };
    expect(entries.entries.map(({ value, currency, tag, note }) => [value, currency, tag, note])).toEqual([
      [12000, "CNY", "shopping", null],
      [3500, "CNY", "food", "Lunch"],
    ]);

    // In Chinese, where the sheet starts in yuan: ¥20 of transport, outside budgets too.
    expect((await linApi.patch("/api/me", { data: { locale: "zh" } })).status()).toBe(200);
    await linPage.reload();
    await expect(linPage.getByRole("heading", { level: 1, name: "财富" })).toBeVisible();
    await linPage.getByRole("button", { name: "记支出" }).click();
    const sheet = linPage.getByRole("dialog", { name: "记支出" });
    await expect(sheet.getByRole("button", { name: "人民币" })).toHaveAttribute("aria-pressed", "true");
    await sheet.getByLabel("金额").fill("20");
    await sheet.getByLabel("分类").selectOption({ label: "交通" });
    await sheet.getByRole("button", { name: "记录", exact: true }).click();
    await expect(sheet).toBeHidden();
    const zhSpending = linPage.getByRole("region", { name: "支出" });
    await expect(zhSpending.locator("dl")).toHaveText("本月支出¥175.00");
    await expect(zhSpending.getByTestId("budgets").getByRole("listitem")).toHaveText([
      "全部预算已花 ¥35.00，预算 ¥1,000.00 · 还剩 ¥965.00",
      "餐饮已花 ¥35.00，预算 ¥1,000.00 · 还剩 ¥965.00",
    ]);
    await expect(zhSpending.getByTestId("outside-budgets")).toHaveText("预算外支出：¥140.00");
    expect(problems).toEqual([]);
  } finally {
    // Put things back for whoever runs next: Lin's Spending with its history, her language, and her place in the group, which stays.
    if (linsSpace) {
      for (const flow of (await wealthOfLin()).month.flows) {
        await linApi.delete(`/api/spaces/${linsSpace}/metrics/${flow.metric.id}`, { data: { confirm: flow.metric.name ?? flow.metric.kind } });
      }
    }
    if (before) await linApi.patch("/api/me", { data: { locale: before.locale, ...(before.currency === null ? {} : { currency: before.currency }) } });
    if (groupId && linId) await request.delete(`/api/spaces/${groupId}/members/${linId}`);
    await linContext.close();
    await linApi.dispose();
  }
});

test("Lin, whose days follow Asia/Shanghai, logs her weight on her phone in two taps and a number, on her own today, in both languages", async ({
  request,
  browser,
  playwright,
}) => {
  test.setTimeout(90_000);
  const zone = "Asia/Shanghai";
  // A name of its own, so that a group an earlier run left on a reused server is not taken for this one.
  const groupName = `Today family ${Date.now().toString(36)}`;
  const linApi = await playwright.request.newContext({ baseURL: MEMBER_URL });
  // Her phone keeps her zone; the config's browsers are in UTC.
  const linContext = await browser.newContext({ ...PHONE, baseURL: MEMBER_URL, timezoneId: zone });
  const linPage = await linContext.newPage();
  const problems = watchForProblems(linPage);
  let groupId = "";
  let linId = "";
  let linsSpace = "";
  let before: { locale: string; timeZone: string | null } | null = null;
  // What she tracked before this test, which it leaves alone.
  let had: Set<string> | null = null;
  type TodayNow = { today: string; tiles: { metric: { id: string; kind: string; name: string | null } }[] };
  const todayOfLin = async () => (await (await linApi.get("/api/today")).json()) as TodayNow;
  const entriesOf = async (metricId: string) =>
    ((await (await linApi.get(`/api/spaces/${linsSpace}/metrics/${metricId}/entries`)).json()) as { entries: { day: string; value: number }[] })
      .entries;

  try {
    // Lin comes onto the server by the owner's invitation to a group (at once, if an earlier test introduced her).
    const created = await request.post("/api/spaces", { data: { name: groupName } });
    expect(created.status()).toBe(201);
    groupId = ((await created.json()) as { id: string }).id;
    expect((await request.post(`/api/spaces/${groupId}/members`, { data: { email: MEMBER_EMAIL } })).status()).toBe(200);
    const linSession = (await (await linApi.get("/api/session")).json()) as SessionNow & { user: { locale: string } };
    linId = linSession.user.id;
    linsSpace = linSession.spaces.find((space) => space.kind === "personal")!.id;
    before = { locale: linSession.user.locale, timeZone: linSession.user.timeZone };
    // Her days follow Asia/Shanghai, as Me would set it, and she reads Hearth in English to begin with.
    expect((await linApi.patch("/api/me", { data: { locale: "en", timeZone: zone } })).status()).toBe(200);
    // Her today, worked out as the server does it: the date in her zone. Her midnight may pass while the test runs.
    const herDays = [dayIn(zone)];
    const first = await todayOfLin();
    had = new Set(first.tiles.map((tile) => tile.metric.id));
    herDays.push(dayIn(zone));
    expect(herDays).toContain(first.today);
    // This test counts on Lin tracking nothing yet.
    expect(first.tiles).toEqual([]);

    // Her first visit: Today offers what to start with, and she starts with Weight.
    await linPage.goto("/");
    await expect(linPage.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await linPage.getByTestId("start-card").getByRole("button", { name: "Weight", exact: true }).tap();
    const notLogged = linPage.getByRole("region", { name: "Not logged yet" });
    await expect(notLogged.getByTestId("tile")).toHaveCount(1);

    // Two taps and a number: the tile, which opens its sheet with the keypad's field focused, and Log.
    await notLogged.getByRole("button", { name: "Log Weight" }).tap();
    const sheet = linPage.getByRole("dialog", { name: "Log Weight" });
    await expect(sheet.getByLabel("Kilograms")).toBeFocused();
    await linPage.keyboard.type("70.5");
    await sheet.getByRole("button", { name: "Log", exact: true }).tap();
    await expect(sheet).toBeHidden();
    await expect(linPage.getByText("Logged.", { exact: true })).toBeVisible();
    const logged = linPage.getByRole("region", { name: "Logged today" });
    await expect(logged.getByTestId("tile")).toContainText("70.5 kg");
    await expect(notLogged).toHaveCount(0);
    // As the server keeps it: 70.5 kg on her today in Asia/Shanghai, not on the server's or the config's.
    const weight = (await todayOfLin()).tiles[0]!.metric;
    expect(weight.kind).toBe("weight");
    herDays.push(dayIn(zone));
    const [entry] = await entriesOf(weight.id);
    expect(entry?.value).toBe(70.5);
    expect(herDays).toContain(entry?.day);

    // In Chinese: the sheet starts at what she logged, selected, so that the number she types takes its place.
    expect((await linApi.patch("/api/me", { data: { locale: "zh" } })).status()).toBe(200);
    await linPage.reload();
    await expect(linPage.getByRole("heading", { level: 1, name: "今天" })).toBeVisible();
    const zhLogged = linPage.getByRole("region", { name: "今天已记录" });
    await expect(zhLogged.getByTestId("tile")).toContainText("70.5 千克");
    await zhLogged.getByRole("button", { name: "记录体重" }).tap();
    const zhSheet = linPage.getByRole("dialog", { name: "记录体重" });
    await expect(zhSheet.getByLabel("千克")).toBeFocused();
    await expect(zhSheet.getByLabel("千克")).toHaveValue("70.5");
    await linPage.keyboard.type("70.2");
    await zhSheet.getByRole("button", { name: "记录", exact: true }).tap();
    await expect(zhSheet).toBeHidden();
    await expect(linPage.getByText("已记录。", { exact: true })).toBeVisible();
    // A day keeps the weight logged last.
    await expect(zhLogged.getByTestId("tile")).toContainText("70.2 千克");
    herDays.push(dayIn(zone));
    expect((await entriesOf(weight.id)).map(({ value }) => value)).toEqual([70.2, 70.5]);
    expect(problems).toEqual([]);
  } finally {
    // Put things back for whoever runs next: what she started with its history, her language and zone, and the group.
    if (linsSpace && had) {
      for (const tile of (await todayOfLin()).tiles) {
        if (had.has(tile.metric.id)) continue;
        await linApi.delete(`/api/spaces/${linsSpace}/metrics/${tile.metric.id}`, { data: { confirm: tile.metric.name ?? tile.metric.kind } });
      }
    }
    // A zone is never unset: one she had none of goes back to UTC, which the config's browsers give her at once anyway.
    if (before) await linApi.patch("/api/me", { data: { locale: before.locale, timeZone: before.timeZone ?? "UTC" } });
    if (groupId && linId) await request.delete(`/api/spaces/${groupId}/members/${linId}`);
    // The owner, alone in it now, leaves it, which deletes it.
    if (groupId) await request.delete(`/api/spaces/${groupId}/members/${(await sessionOf(request)).user.id}`, { data: { confirm: groupName } });
    await linContext.close();
    await linApi.dispose();
  }
});

test("the only person in a group leaves it once they have typed its name, and the group goes with everything in it", async ({ page, request }) => {
  test.setTimeout(60_000);
  const stamp = Date.now().toString(36);
  const groupName = `Leaving ${stamp}`;
  const invited = `invited-${stamp}@example.com`;
  const problems = watchForProblems(page);
  let groupId = "";

  try {
    // A group of the owner's alone, with someone invited who has not arrived.
    const created = await request.post("/api/spaces", { data: { name: groupName } });
    expect(created.status()).toBe(201);
    groupId = ((await created.json()) as { id: string }).id;
    expect((await request.post(`/api/spaces/${groupId}/members`, { data: { email: invited } })).status()).toBe(200);
    // Its owner reads its people: the owner, the invitation, and no metric yet.
    const people = await request.get(`/api/spaces/${groupId}/people`);
    expect(people.status()).toBe(200);
    expect(await people.json()).toEqual({
      members: [expect.objectContaining({ email: OWNER_EMAIL, role: "owner" })],
      invitations: [{ email: invited, role: "member" }],
      metrics: 0,
    });
    const before = await sessionOf(request);
    // The session names no apps, nor a right to add one, and marks nothing as held.
    expect(before).not.toHaveProperty("apps");
    expect(before.spaces.find((space) => space.id === groupId)).not.toHaveProperty("canAddApps");
    expect(before.spaces.filter((space) => space.held !== undefined)).toEqual([]);
    const leave = `/api/spaces/${groupId}/members/${before.user.id}`;

    // The server wants the group's name, whatever the page does: without it, or with another, nothing goes.
    for (const attempt of [await request.delete(leave), await request.delete(leave, { data: { confirm: groupName.toUpperCase() } })]) {
      expect(attempt.status()).toBe(409);
      expect(((await attempt.json()) as { error: { code: string } }).error.code).toBe("confirm_required");
    }
    expect((await request.delete(leave, { data: { confirm: groupName, also: true } })).status()).toBe(400);
    expect((await sessionOf(request)).spaces.map((space) => space.id)).toContain(groupId);

    // In Settings, Leave asks to delete the group, says what goes, and wants its name typed.
    await page.goto("/settings");
    const card = page.getByRole("main").getByRole("region", { name: groupName });
    await card.getByRole("button", { name: "Leave the group" }).click();
    const dialog = page.getByRole("dialog", { name: `Leave and delete ${groupName}?` });
    await expect(dialog.getByRole("listitem")).toHaveText(["your conversations in it", "its pending invitation"]);
    const confirm = dialog.getByRole("button", { name: "Leave and delete" });
    await dialog.getByLabel(`Type “${groupName}” to confirm`).fill(groupName.slice(0, -1));
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(`Type “${groupName}” to confirm`).fill(groupName);
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("region", { name: "Groups" }).getByText(`${groupName} was deleted.`)).toBeFocused();

    // Nothing of it is left: not in the session, and its people are not there to read.
    expect((await sessionOf(request)).spaces.map((space) => space.id)).not.toContain(groupId);
    expect((await request.get(`/api/spaces/${groupId}/people`)).status()).toBe(404);
    await page.reload();
    await expect(page.getByRole("main").getByRole("region", { name: groupName })).toHaveCount(0);
    expect(problems).toEqual([]);
    groupId = "";
  } finally {
    // Should the test stop before the group went, it goes now.
    if (groupId) {
      const ownerId = (await sessionOf(request)).user.id;
      await request.delete(`/api/spaces/${groupId}/members/${ownerId}`, { data: { confirm: groupName } });
    }
  }
});

test.describe("installed", () => {
  test.use({ serviceWorkers: "allow" });

  test("the service worker installs from the real server and leaves /api alone", async ({ page }) => {
    const problems = watchForProblems(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname);
      }
      return urls;
    });
    expect(cached).toContain("/");
    expect(cached.filter((url) => url.startsWith("/api"))).toEqual([]);

    const session = page.waitForResponse((response) => response.url().endsWith("/api/session"));
    await page.reload();
    expect((await session).fromServiceWorker()).toBe(false);
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    expect(problems).toEqual([]);
  });
});
