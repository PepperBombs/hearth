/**
 * The shell around every page: the sidebar, the top bar, Today at "/"
 * (docs/quantified.md, "Pages", step 10) with its Net worth and GitHub
 * Trending's card, Settings' account, the phone's tab bar, and that
 * nothing reaches past a phone's edge, Wealth's, GitHub Trending's,
 * Trends' and a metric's pages included. The sidebar's "Dashboard" and the
 * tab bar's "Home" stay until step 15 brings the new shell.
 * Hearth has no apps since December 2026: no page lists any.
 */
import { PERSONAL_SPACE, PHONE, expect, expectNothingPastTheEdge, sampleGithub, sampleWealth, sessionWithFamily, test } from "./fixtures.ts";

test.describe("shell on a desktop", () => {
  test("shows the sidebar, top bar and Today, offering what to track on a first visit", async ({ page, api }) => {
    await page.goto("/");

    const sidebar = page.getByRole("navigation", { name: "Main" });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByText("Hearth", { exact: true })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: /Search or jump to/ })).toContainText("Ctrl K");
    await expect(sidebar.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link")).toHaveText(["Dashboard", "Chat", "Settings"]);
    await expect(sidebar.getByRole("button", { name: "Dark mode" })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: /中文/ })).toBeVisible();

    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(page).toHaveTitle("Today · Hearth");
    // Nothing tracked yet: Today offers kinds to start with.
    const start = page.getByTestId("start-card");
    await expect(start.getByRole("heading", { name: "Start tracking" })).toBeVisible();
    await expect(start.getByText("Only you see your numbers, unless you put one on a leaderboard.")).toBeVisible();
    await expect(page.getByTestId("tile")).toHaveCount(0);
    // Net worth, with no account yet; and GitHub Trending, which says what it is until the person turns it on.
    await expect(page.getByTestId("wealth-card").getByText("Add your accounts to see your net worth over time.")).toBeVisible();
    await expect(page.getByTestId("github-card").getByText("New repositories on GitHub with the most stars, by day, week and month.")).toBeVisible();

    await expect(page.getByRole("navigation", { name: "Tabs" })).toBeHidden();
    expect(api.sessionRequests).toBe(1);
  });

  test("Today leads to Wealth, GitHub Trending and the chat in the person's own space; the Apps page is gone", async ({ page, api }) => {
    api.setSession(sessionWithFamily());
    await page.goto("/");
    // GitHub Trending's card, at Today's foot: the person's own, turned off.
    const github = page.getByTestId("github-card");
    await github.getByRole("link", { name: "Open GitHub Trending" }).click();
    await expect(page).toHaveURL(/\/github$/);
    await expect(page.getByRole("heading", { level: 1, name: "GitHub Trending" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn on" })).toBeVisible();
    await page.goBack();
    // Net worth, where the stub's card of Wealth was: the person's own, with no account yet.
    const wealth = page.getByTestId("wealth-card");
    await expect(wealth.getByRole("heading", { name: "Net worth" })).toBeVisible();
    await expect(wealth.getByText("Add your accounts to see your net worth over time.")).toBeVisible();
    await wealth.getByRole("link", { name: "Open Wealth" }).click();
    await expect(page).toHaveURL(/\/wealth$/);
    await expect(page.getByRole("heading", { level: 1, name: "Wealth" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No accounts yet" })).toBeVisible();
    await page.goBack();
    // "Ask", in the top bar, on phones too, where there is no sidebar: the chat in the person's own space.
    await page.getByRole("banner").getByRole("link", { name: "Ask" }).click();
    await expect(page).toHaveURL(new RegExp(`/chat\\?space=${PERSONAL_SPACE}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Chat" })).toBeVisible();

    // An address of the Apps page, kept from before, leads nowhere now.
    for (const path of ["/apps", `/apps/${PERSONAL_SPACE}/m-sample`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    }
  });

  test("shows the account, saves a new name, and explains signing out", async ({ page, api }) => {
    await page.goto("/settings");

    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expect(page.getByText("Changes save automatically")).toBeVisible();
    const account = page.locator("section", { has: page.getByRole("heading", { name: "Account" }) });
    await expect(account.getByText("sam@example.com").first()).toBeVisible();
    await expect(account.getByTestId("build-version")).toHaveText("a1b2c3d");
    await expect(account.getByText(/Cloudflare Access/)).toBeVisible();
    // A button: a link to Access's sign-out, opened in a new tab, would sign out with nothing on the device forgotten.
    await expect(account.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(account.getByRole("link", { name: "Sign out" })).toHaveCount(0);

    const name = account.getByLabel("Name");
    await expect(name).toHaveValue("Sam Example");
    await name.fill("  Sam Q. Example ");
    await name.press("Enter");
    await expect(account.getByRole("status")).toHaveText("Saved");
    expect(api.saved).toEqual([{ name: "Sam Q. Example" }]);
    await expect(name).toHaveValue("Sam Q. Example");

    await name.fill("   ");
    await name.blur();
    await expect(account.getByRole("status")).toHaveText("Enter a name of 1 to 80 characters.");
    expect(api.saved).toHaveLength(1);
  });

  test("keeps the typed name when saving it fails, so it can be sent again", async ({ page, api }) => {
    await page.goto("/settings");
    const account = page.locator("section", { has: page.getByRole("heading", { name: "Account" }) });
    const name = account.getByLabel("Name");
    await expect(name).toHaveValue("Sam Example");

    api.failSaves = true;
    await name.fill("A much better name");
    await name.press("Enter");
    await expect(account.getByRole("status")).toHaveText("The name could not be saved. Try again.");
    // What was typed is still there, and the name shown elsewhere is still the saved one.
    await expect(name).toHaveValue("A much better name");
    await expect(account.getByText("Sam Example")).toBeVisible();
    expect(api.saved).toEqual([]);

    // Trying again needs no retyping.
    api.failSaves = false;
    await name.press("Enter");
    await expect(account.getByRole("status")).toHaveText("Saved");
    expect(api.saved).toEqual([{ name: "A much better name" }]);
    await expect(account.getByText("Sam Example")).toHaveCount(0);
  });

  test("the date in the top bar changes at midnight, and after the device slept", async ({ page, api }) => {
    void api;
    // The tests run in UTC (see playwright.config.ts).
    await page.clock.install({ time: new Date("2026-11-10T23:59:30Z") });
    await page.goto("/");
    const bar = page.getByRole("banner");
    await expect(bar.getByText("Tuesday, November 10")).toBeVisible();

    await page.clock.fastForward("01:00");
    await expect(bar.getByText("Wednesday, November 11")).toBeVisible();

    // A sleeping device runs no timers: the clock jumps, and the page is shown again.
    await page.clock.setSystemTime(new Date("2026-11-13T07:00:00Z"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(bar.getByText("Friday, November 13")).toBeVisible();
  });

  test("styles the UI kit", async ({ page, api }) => {
    void api;
    await page.goto("/settings");
    // The look of the pressed choice comes from classes that only the kit's own
    // source uses (src/ui), so it is lost if the stylesheet is built without reading it.
    const pressed = page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" });
    await expect(pressed).toHaveAttribute("aria-pressed", "true");
    const look = await pressed.evaluate((el) => {
      const style = getComputedStyle(el);
      return { radius: style.borderRadius, shadow: style.boxShadow, height: style.height };
    });
    expect(look.radius).toBe("6px");
    expect(look.shadow).not.toBe("none");
    expect(look.height).toBe("28px");
  });

  test("says so when a page does not exist", async ({ page, api }) => {
    void api;
    await page.goto("/no/such/page");
    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await page.getByRole("link", { name: "Go to the dashboard" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  });

  test("can be used from the keyboard, with a visible focus ring", async ({ page, api }) => {
    void api;
    await page.goto("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Tab");
    const search = page.getByRole("button", { name: /Search or jump to/ });
    await expect(search).toBeFocused();
    expect(await search.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    expect(await search.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
  });
});

test.describe("shell on a phone", () => {
  test.use(PHONE);

  test("replaces the sidebar with a tab bar of three 44px targets: Home, Search and Me", async ({ page, api }) => {
    void api;
    await page.goto("/");

    const tabs = page.getByRole("navigation", { name: "Tabs" });
    await expect(tabs).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Start tracking" })).toBeVisible();

    await expect(tabs.locator(":scope > *")).toHaveText(["Home", "Search", "Me"]);
    const targets = [
      tabs.getByRole("link", { name: "Home" }),
      tabs.getByRole("button", { name: "Search" }),
      tabs.getByRole("link", { name: "Me", exact: true }),
    ];
    for (const target of targets) {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await expect(tabs.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");

    await expectNothingPastTheEdge(page);
    // The bar sits on the bottom edge.
    const bar = await tabs.boundingBox();
    expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBe(844);
  });

  test("moves between Home and Me with the tabs", async ({ page, api }) => {
    void api;
    await page.goto("/");
    const tabs = page.getByRole("navigation", { name: "Tabs" });

    await tabs.getByRole("link", { name: "Me", exact: true }).tap();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Theme" })).toBeVisible();
    await expect(tabs.getByRole("link", { name: "Me", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(tabs.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current", "page");

    // Controls on the page are finger-sized too.
    const search = page.getByRole("banner").getByRole("button", { name: "Search" });
    const box = await search.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    await expectNothingPastTheEdge(page);

    await tabs.getByRole("link", { name: "Home" }).tap();
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(tabs.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });

  test("keeps every screen inside the edges, Today's tiles and cards, Trends, a metric's page, Wealth with its month and GitHub Trending's lists too, in both languages", async ({
    page,
    api,
  }) => {
    api.wealth[PERSONAL_SPACE] = sampleWealth();
    api.github[PERSONAL_SPACE] = sampleGithub();
    const [sleep] = api.giveSampleNumbers().metrics;
    const spending = api.wealth[PERSONAL_SPACE].month.flows[0]!.metric;
    for (const locale of ["en", "zh"] as const) {
      api.setSession(sessionWithFamily({ locale, name: "A person with quite a long name indeed" }));
      const paths = ["/", "/trends", `/trends/${PERSONAL_SPACE}/${sleep!.id}`, `/trends/${PERSONAL_SPACE}/${spending.id}`, "/wealth", "/github", "/settings", "/chat", "/no/such/page"];
      for (const path of paths) {
        await page.goto(path);
        await page.getByRole("heading", { level: 1 }).waitFor();
        if (path === "/") await expect(page.getByTestId("tile")).toHaveCount(4);
        if (path === "/") await expect(page.getByTestId("week-card").getByRole("listitem")).toHaveCount(2);
        if (path === "/") await expect(page.getByTestId("github-card").getByRole("link")).toHaveCount(4);
        if (path === "/") await expect(page.getByTestId("wealth-card").getByRole("img")).toBeVisible();
        if (path === "/trends") await expect(page.getByTestId("trends").getByRole("listitem")).toHaveCount(4);
        if (path.endsWith(sleep!.id)) await expect(page.getByTestId("metric-year").getByRole("img")).toBeVisible();
        if (path.endsWith(spending.id)) await expect(page.getByTestId("by-category")).toBeVisible();
        if (path === "/settings") await expect(page.getByTestId("rest-days").locator("li[data-rest]")).toHaveCount(2);
        if (path === "/github") await expect(page.getByTestId("github-lists").getByRole("listitem")).toHaveCount(3);
        if (path === "/wealth") await expect(page.getByTestId("worth-total")).toBeVisible();
        // The month's spending against its budget, and what was spent outside budgets.
        if (path === "/wealth") await expect(page.getByTestId("outside-budgets")).toBeVisible();
        await expectNothingPastTheEdge(page);
      }
    }
  });

  test("the chat, its conversations and the list of them stay inside the edges, in both languages", async ({ page, api }) => {
    const long = "Make me a ledger for our daily spending, with a column for who paid and one for what it was for, kept for the whole year";
    for (const locale of ["en", "zh"] as const) {
      const session = sessionWithFamily({ locale, name: "A person with quite a long name indeed" });
      api.setSession({ ...session, spaces: session.spaces.map((space) => ({ ...space, assistant: "edit" as const })) });
      api.model = { protocol: "openai", baseUrl: "https://api.example.com/v1", model: "sample-model", hasKey: true };
      const at = "2026-11-20T08:00:00.000Z";
      api.chats = {
        [PERSONAL_SPACE]: [
          { chat: { id: "chat-long", title: `${long.slice(0, 80)}…`, createdAt: at, updatedAt: at }, entries: [{ kind: "user", text: long }, { kind: "model", text: `Noted: ${long}` }] },
          { chat: { id: "chat-short", title: "Groceries", createdAt: at, updatedAt: at }, entries: [{ kind: "user", text: "Groceries" }] },
        ],
      };

      await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-long`);
      await expect(page.getByText(`Noted: ${long}`)).toBeVisible();
      await expectNothingPastTheEdge(page);

      // On a phone the list is a dialog, opened from a button, and the open conversation is marked in it.
      await page.getByRole("button", { name: locale === "zh" ? "对话记录" : "Conversations" }).click();
      const list = page.getByRole("dialog");
      await expect(list.getByRole("link", { name: /^Make me a ledger/ })).toHaveAttribute("aria-current", "page");
      await expectNothingPastTheEdge(page);
      await list.getByRole("link", { name: /^Groceries/ }).click();
      await expect(list).toBeHidden();
      await expect(page).toHaveURL(/chat=chat-short/);

      // A message in a new conversation: its answer comes, and its ID goes into the address.
      await page.getByRole("button", { name: locale === "zh" ? "新对话" : "New conversation" }).click();
      const box = page.getByRole("textbox", { name: locale === "zh" ? "给你的模型发消息" : "Message your model" });
      await box.fill(long);
      await box.press("Enter");
      await expect(page.getByText(`Noted: ${long}`)).toBeVisible();
      await expect(page).toHaveURL(/chat=chat-\d+/);
      await expectNothingPastTheEdge(page);
    }
  });

  test("the edge check notices content that is too wide", async ({ page, api }) => {
    void api;
    await page.goto("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.evaluate(() => {
      const wide = document.createElement("div");
      wide.style.width = "2000px";
      wide.style.height = "10px";
      document.querySelector("main#content")?.append(wide);
    });
    // The measure the old check used does not move at all.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await expect(expectNothingPastTheEdge(page)).rejects.toThrow();
  });

  test("the edge check leaves what scrolls inside a named element to it, and that element must fit", async ({ page, api }) => {
    void api;
    await page.goto("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.evaluate(() => {
      const scroller = document.createElement("div");
      scroller.dataset.testid = "sideways";
      scroller.style.overflowX = "auto";
      const wide = document.createElement("div");
      wide.style.width = "2000px";
      wide.style.height = "10px";
      scroller.append(wide);
      document.querySelector("main#content")?.append(scroller);
    });
    await expectNothingPastTheEdge(page, ['[data-testid="sideways"]']);
    // Not named, the same content is a problem; named, but letting its content out, so is the element.
    await expect(expectNothingPastTheEdge(page)).rejects.toThrow();
    await page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>('[data-testid="sideways"]');
      if (scroller) scroller.style.overflowX = "visible";
    });
    await expect(expectNothingPastTheEdge(page, ['[data-testid="sideways"]'])).rejects.toThrow();
  });
});
