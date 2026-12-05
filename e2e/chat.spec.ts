/**
 * How the chat page is laid out, in a real browser, where jsdom cannot
 * measure: the list's rows, the notice above the box when it is off, the
 * fade where the conversation meets the box, reaching the conversation from
 * the keyboard and the box fitting its text at any width. The server is the
 * stand-in of e2e/fixtures.ts, whose made-up model answers "Noted: " and
 * the message; nothing reaches a real model. And the chat for numbers
 * (step 13 of docs/quantified.md): on a phone, in both languages, an
 * example goes into the box, the number the stand-in logs is a card of the
 * conversation, and its Undo takes the entry back; "Ask about this" on a
 * metric's page hands the chat a question, once. The real server and its
 * stand-in model do the same in chat-history.spec.ts.
 */
import type { Page } from "@playwright/test";
import type { Session } from "../packages/shared/src/index.ts";
import { PERSONAL_SPACE, PHONE, expect, expectNothingPastTheEdge, sessionWithFamily, test, type FakeApi } from "./fixtures.ts";
import { metricOf } from "./numbers-stand-in.ts";

/** A session whose spaces all let the person's model work, or none of them. */
function sessionWith(assistant: "none" | "edit", locale: "en" | "zh" = "en"): Session {
  const session = sessionWithFamily({ locale });
  return { ...session, spaces: session.spaces.map((space) => ({ ...space, assistant })) };
}

/** A reply long enough to fill a screen, in Markdown: paragraphs, a list, a table and code. */
function longReply(n: number): string {
  return [
    `## Step ${n}`,
    "Here is how I would **set it up**, so that each day's spending is kept in one place:",
    "1. One collection, `expenses`, with an `item` and an `amount`.\n2. A card on the dashboard with **today's total**.\n3. A list you can edit.",
    "| Field | Type | Required |\n| --- | --- | --- |\n| item | text | yes |\n| amount | number | yes |\n| when | date | no |",
    "```\nexpenses: item, amount, when\n```",
    "Tell me what to add, and I will keep it.",
  ].join("\n\n");
}

/** Two conversations in the person's space: a long one and a short one. */
function twoConversations(api: FakeApi): { long: string; short: string } {
  const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const long = "Make me a ledger for my daily spending";
  const short = "Groceries";
  const entries = Array.from({ length: 5 }, (_, index) => [
    { kind: "user" as const, text: index === 0 ? long : `And step ${index + 1}?` },
    { kind: "model" as const, text: longReply(index + 1) },
  ]).flat();
  api.chats = {
    [PERSONAL_SPACE]: [
      { chat: { id: "chat-long", title: long, createdAt: at(1), updatedAt: at(1) }, entries: [...entries, { kind: "user", text: "The last thing said" }] },
      { chat: { id: "chat-short", title: short, createdAt: at(30), updatedAt: at(30) }, entries: [{ kind: "user", text: short }] },
    ],
  };
  return { long, short };
}

const MODEL = { protocol: "openai" as const, baseUrl: "https://api.example.com/v1", model: "sample-model", hasKey: true };

/** The conversation, which scrolls by itself above the box. */
const messages = (page: Page) => page.getByRole("region", { name: "Messages" });
const listOn = (page: Page) => page.getByRole("navigation", { name: "Conversations" });

/** The person's Sleep, at the level every metric starts at: their model may log it. */
const SLEEP = "k-sleep00001";

/** One Sleep in the person's own space, against 8 hours a night, with nothing logged. */
function giveSleep(api: FakeApi): void {
  api.numbers[PERSONAL_SPACE] = [metricOf(SLEEP, "sleep", { color: "purple", target: 480 })];
  api.entries[SLEEP] = [];
}

test.describe("the chat on a desktop", () => {
  test("a row of the list gives its title the whole row, and its delete button takes the time's place where the pointer is", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    const { long, short } = twoConversations(api);
    await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-short`);
    await expect(listOn(page).getByRole("link")).toHaveCount(2);
    for (const title of [long, short]) {
      // With a mouse the delete button keeps no room on a row it is not shown on: the time ends where the row does.
      const row = listOn(page).getByRole("listitem").filter({ hasText: title });
      const rowBox = await row.boundingBox();
      const timeBox = await row.locator("time").boundingBox();
      expect(rowBox && timeBox && rowBox.x + rowBox.width - (timeBox.x + timeBox.width)).toBeLessThanOrEqual(10);
    }
    // On hover the button takes the time's place, and leaves the title where it was.
    const row = listOn(page).getByRole("listitem").filter({ hasText: long });
    const titleBefore = await row.locator(".clip").boundingBox();
    await row.hover();
    const del = row.getByRole("button", { name: `Delete conversation ${long}` });
    await expect(del).toHaveCSS("opacity", "1");
    await expect(row.locator("time")).toHaveCSS("visibility", "hidden");
    const delBox = await del.boundingBox();
    const timeBox = await row.locator("time").boundingBox();
    expect(delBox && timeBox && delBox.x >= timeBox.x - 1 && delBox.x + delBox.width <= timeBox.x + timeBox.width + 8).toBe(true);
    expect(await row.locator(".clip").boundingBox()).toEqual(titleBefore);
    await page.mouse.move(0, 0);
    await expect(row.locator("time")).toHaveCSS("visibility", "visible");
    // The keyboard shows it too, and it still opens the dialog.
    await del.focus();
    await expect(del).toHaveCSS("opacity", "1");
    await expect(row.locator("time")).toHaveCSS("visibility", "hidden");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Delete this conversation?" })).toBeVisible();
  });

  test("the conversation fades into the box where they meet, and its last line is never under the fade", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    twoConversations(api);
    await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-long`);
    const region = messages(page);
    const last = page.getByText("The last thing said");
    await expect(last).toBeVisible();
    const fade = page.locator("[data-composer-fade]");
    await expect(fade).toHaveCSS("pointer-events", "none");
    expect(await fade.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain("gradient");
    // Opened, it is at its end: the last line sits above the fade.
    const form = page.locator("form").filter({ has: page.getByRole("textbox", { name: "Message your model" }) });
    await expect.poll(async () => {
      const lastBox = await last.boundingBox();
      const fadeBox = await fade.boundingBox();
      return lastBox && fadeBox ? fadeBox.y - (lastBox.y + lastBox.height) : -1;
    }).toBeGreaterThanOrEqual(0);
    // Scrolled back, what is cut by the end of the conversation is under the fade, not right on the box.
    await region.evaluate((element) => (element.scrollTop = 0));
    const regionBox = (await region.boundingBox())!;
    const fadeBox = (await fade.boundingBox())!;
    const formBox = (await form.boundingBox())!;
    expect(fadeBox.y).toBeLessThan(regionBox.y + regionBox.height - 8);
    expect(fadeBox.y + fadeBox.height).toBeGreaterThanOrEqual(regionBox.y + regionBox.height);
    expect(fadeBox.y + fadeBox.height).toBeLessThanOrEqual(formBox.y + 1);
    expect(formBox.y - (regionBox.y + regionBox.height)).toBeGreaterThanOrEqual(8);
  });

  test("the keyboard reaches the conversation after the skip link, and scrolls it", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    twoConversations(api);
    await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-long`);
    await expect(page.getByText("The last thing said")).toBeVisible();
    const region = messages(page);
    // Opened at its end.
    await expect.poll(() => region.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThanOrEqual(2);
    await page.locator('a[href="#content"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("main#content")).toBeFocused();
    for (let step = 0; step < 20 && !(await region.evaluate((element) => element === document.activeElement)); step += 1) {
      await page.keyboard.press("Tab");
    }
    await expect(region).toBeFocused();
    const before = await region.evaluate((element) => element.scrollTop);
    await page.keyboard.press("PageUp");
    await expect.poll(() => region.evaluate((element) => element.scrollTop)).toBeLessThan(before);
  });

  test("in an open conversation where the assistant is off, the notice above the box is one line, as wide as the box", async ({ page, api }) => {
    api.setSession(sessionWith("none"));
    api.model = MODEL;
    twoConversations(api);
    await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-long`);
    await expect(page.getByText("The last thing said")).toBeVisible();
    const allow = page.getByRole("button", { name: "Allow it here" });
    await expect(allow).toBeVisible();
    const notice = page.locator("div", { has: allow }).last();
    const box = (await notice.boundingBox())!;
    const form = (await page.locator("form").filter({ has: page.getByRole("textbox", { name: "Message your model" }) }).boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(64);
    expect(box.width).toBeLessThanOrEqual(form.width + 1);
    // So is the one that asks for a model.
    api.model = null;
    await page.reload();
    await expect(page.getByText("The last thing said")).toBeVisible();
    const choose = page.getByRole("link", { name: "Choose your model" });
    await expect(choose).toBeVisible();
    expect((await page.locator("div", { has: choose }).last().boundingBox())!.height).toBeLessThanOrEqual(64);
  });

  test("the box to write in fits its text again when its width changes", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat");
    const box = page.getByRole("textbox", { name: "Message your model" });
    await expect(box).toBeEnabled();
    await box.fill("A ledger for my daily spending, with the date, what it was and how much, and a total for each week. ".repeat(2));
    const fits = () =>
      box.evaluate((element: HTMLTextAreaElement) => {
        const kept = element.style.height;
        element.style.height = "auto";
        const needs = Math.min(element.scrollHeight, parseFloat(getComputedStyle(element).maxHeight));
        element.style.height = kept;
        return Math.abs(element.getBoundingClientRect().height - needs) <= 1;
      });
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 844, height: 390 }); // turned: fewer lines, no blank ones left
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 320, height: 844 }); // narrower: more lines, not scrolled under the cap
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 }); // the list beside it
    await expect.poll(fits).toBe(true);
  });
});

test.describe("the chat on a phone", () => {
  test.use(PHONE);

  test("in an open conversation where the assistant is off, the notice above the box stays small, in both languages", async ({ page, api }) => {
    for (const locale of ["en", "zh"] as const) {
      api.setSession(sessionWith("none", locale));
      api.model = MODEL;
      twoConversations(api);
      await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-long`);
      await expect(page.getByText("The last thing said")).toBeVisible();
      const allow = page.getByRole("button", { name: locale === "zh" ? "在这里允许" : "Allow it here" });
      await expect(allow).toBeVisible();
      const notice = (await page.locator("div", { has: allow }).last().boundingBox())!;
      const form = (await page.locator("form").boundingBox())!;
      expect(notice.height).toBeLessThanOrEqual(100);
      expect(notice.width).toBeLessThanOrEqual(form.width + 1);
      await expectNothingPastTheEdge(page);
    }
  });

  test("under the greeting, the card that says the assistant is off reads from its edge where its words take two lines", async ({ page, api }) => {
    api.setSession(sessionWith("none"));
    api.model = MODEL;
    await page.goto("/chat");
    await expect(page.getByRole("heading", { name: "What would you like to log?" })).toBeVisible();
    const off = page.getByText("Your model may not change anything in this space yet.");
    // Two lines on a phone. The greeting is centred; these words are not, over a button at the card's edge.
    expect((await off.boundingBox())!.height).toBeGreaterThan(30);
    await expect(off).toHaveCSS("text-align", "left");
    const allow = (await page.getByRole("button", { name: "Allow it here" }).boundingBox())!;
    const lines = await off.evaluate((element) => {
      const words = document.createRange();
      words.selectNodeContents(element);
      return [...words.getClientRects()].map((line) => line.left);
    });
    for (const left of lines) expect(Math.abs(left - allow.x)).toBeLessThanOrEqual(1);
    // As the card that asks for a model does.
    api.model = null;
    await page.reload();
    await expect(page.getByText("Hearth works with your own model and key. Choose them first.")).toHaveCSS("text-align", "left");
    await expectNothingPastTheEdge(page);
  });

  test("a row's delete button shows on a touch screen, where there is no hover", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    const { short } = twoConversations(api);
    await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-long`);
    await page.getByRole("button", { name: "Conversations" }).click();
    const list = page.getByRole("dialog", { name: "Conversations" });
    const del = list.getByRole("button", { name: `Delete conversation ${short}` });
    await expect(del).toHaveCSS("opacity", "1");
    await expect(list.getByRole("listitem").filter({ hasText: short }).locator("time")).toBeVisible();
    await expectNothingPastTheEdge(page);
  });
});

test.describe("the chat for numbers on a phone", () => {
  test.use(PHONE);

  test("an example goes into the box unsent, the number the model logs is a card, and its Undo takes the entry back, in both languages", async ({ page, api }) => {
    const texts = [
      {
        locale: "en",
        greeting: "What would you like to log?",
        intro: "Tell your model what to log, or ask about your numbers.",
        group: "Examples",
        examples: ["Slept 7.5 hours", "Lunch 35", "Weight 70.2", "How was my week?"],
        box: "Message your model",
        send: "Send",
        card: /^Your model: Logged 7\.5\sh of Sleep for \w{3},\s\w{3}\s\d{1,2}$/,
        undo: /^Undo: Logged 7\.5\sh of Sleep for /,
        undone: "Undone: the entry is deleted.",
      },
      {
        locale: "zh",
        greeting: "想记录点什么？",
        intro: "告诉你的模型要记录什么，或者问问你的数据。",
        group: "示例",
        examples: ["睡了 7.5 小时", "午饭 35", "体重 140.4 斤", "我这一周怎么样？"],
        box: "给你的模型发消息",
        send: "发送",
        card: /^你的模型：已记录睡眠\s7\.5\s小时（\d{1,2}月\d{1,2}日\s周.）$/,
        undo: /^撤销：已记录睡眠/,
        undone: "已撤销：这条记录已删除。",
      },
    ] as const;

    for (const text of texts) {
      api.setSession(sessionWith("edit", text.locale));
      api.model = MODEL;
      api.chats = {};
      giveSleep(api);
      const sentBefore = api.chatRequests.length;
      await page.goto("/chat");
      await expect(page.getByRole("heading", { name: text.greeting })).toBeVisible();
      await expect(page.getByText(text.intro)).toBeVisible();
      const examples = page.getByRole("group", { name: text.group });
      await expect(examples.getByRole("button")).toHaveText([...text.examples]);
      // Each is a touch target, and the four of them stay on the screen.
      for (const example of await examples.getByRole("button").all()) expect((await example.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expectNothingPastTheEdge(page);

      // A tap puts the example in the box, to send or to change: nothing is sent by it.
      const box = page.getByRole("textbox", { name: text.box });
      await expect(box).toBeEnabled();
      await examples.getByRole("button", { name: text.examples[0] }).tap();
      await expect(box).toHaveValue(text.examples[0]);
      await expect(box).toBeFocused();
      expect(api.chatRequests).toHaveLength(sentBefore);

      // Sent, the stand-in logs it: 450 minutes from the chat, and the card that says so, in the person's own units.
      await page.getByRole("button", { name: text.send }).tap();
      await expect(page.getByText("Logged 7.5 hours of sleep.")).toBeVisible();
      expect(api.chatRequests.slice(sentBefore).map((request) => request.message)).toEqual([text.examples[0]]);
      expect(api.entries[SLEEP]).toEqual([expect.objectContaining({ value: 450, source: "chat" })]);
      const card = page.locator('[data-action="number_logged"]');
      await expect(card).toHaveCount(1);
      await expect(card.locator("p").first()).toHaveText(text.card);
      const undo = card.getByRole("button", { name: text.undo });
      await expect(undo).toBeVisible();
      expect((await undo.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expectNothingPastTheEdge(page);

      // Undo deletes the entry, as the person; the card stays, and says so.
      await undo.tap();
      await expect(card.getByRole("status")).toHaveText(text.undone);
      await expect(card.getByRole("button")).toHaveCount(0);
      expect(api.entries[SLEEP]).toEqual([]);
      await expectNothingPastTheEdge(page);

      // Opened again, the conversation still says what the model did, with nothing left to undo.
      await page.reload();
      await expect(card.locator("p").first()).toHaveText(text.card);
      await expect(page.getByText("Logged 7.5 hours of sleep.")).toBeVisible();
      await expect(card.getByRole("button")).toHaveCount(0);
    }
  });

  test('"Ask about this" and the model\'s level are touch targets on a metric\'s page, which fits with them, and the question fits the box, in both languages', async ({ page, api }) => {
    const texts = [
      { locale: "en", ask: "Ask about this", level: "Your model", question: "How was my Sleep this week?", box: "Message your model" },
      { locale: "zh", ask: "问问这个", level: "你的模型", question: "我这一周的睡眠怎么样？", box: "给你的模型发消息" },
    ] as const;
    for (const text of texts) {
      api.setSession(sessionWith("edit", text.locale));
      api.model = MODEL;
      api.chats = {};
      giveSleep(api);
      await page.goto(`/trends/${PERSONAL_SPACE}/${SLEEP}`);
      const ask = page.getByRole("link", { name: text.ask });
      await ask.scrollIntoViewIfNeeded();
      expect((await ask.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      // What the person's model may do with it, in its settings: at "Log only" as every metric starts, with the note under it.
      const level = page.getByTestId("metric-settings").getByLabel(text.level);
      await level.scrollIntoViewIfNeeded();
      await expect(level).toHaveValue("log");
      expect((await level.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expectNothingPastTheEdge(page);
      await ask.tap();
      const box = page.getByRole("textbox", { name: text.box });
      await expect(box).toHaveValue(text.question);
      await expect(box).toBeFocused();
      await expectNothingPastTheEdge(page);
      expect(api.chatRequests).toEqual([]);
    }
  });
});

test.describe('"Ask about this"', () => {
  test("on a metric's page opens the chat in its space with a question in the box, unsent, and a reload does not bring it back", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    giveSleep(api);
    await page.goto(`/trends/${PERSONAL_SPACE}/${SLEEP}`);
    await page.getByRole("link", { name: "Ask about this" }).click();
    await expect(page).toHaveURL(new RegExp(`/chat\\?space=${PERSONAL_SPACE}$`));
    const box = page.getByRole("textbox", { name: "Message your model" });
    await expect(box).toHaveValue("How was my Sleep this week?");
    await expect(box).toBeFocused();
    // The question is the person's to send or to change: the examples stay beside it, and nothing went to the model.
    await expect(page.getByRole("group", { name: "Examples" })).toBeVisible();
    expect(api.chatRequests).toEqual([]);

    // It was handed over once: a reload starts with an empty box, and so does coming back to the chat.
    await page.reload();
    await expect(box).toBeEnabled();
    await expect(box).toHaveValue("");
    await page.goBack();
    await expect(page.getByRole("link", { name: "Ask about this" })).toBeVisible();
    await page.goForward();
    await expect(box).toBeEnabled();
    await expect(box).toHaveValue("");
    expect(api.chatRequests).toEqual([]);
  });

  test("is not offered for a metric the person hid from their model", async ({ page, api }) => {
    api.setSession(sessionWith("edit"));
    api.model = MODEL;
    api.numbers[PERSONAL_SPACE] = [metricOf(SLEEP, "sleep", { color: "purple", model: "hidden" })];
    await page.goto(`/trends/${PERSONAL_SPACE}/${SLEEP}`);
    await expect(page.getByTestId("metric-settings").getByLabel("Your model")).toHaveValue("hidden");
    await expect(page.getByRole("link", { name: "Ask about this" })).toHaveCount(0);
    // Set to "Log and read" and saved, it is.
    await page.getByTestId("metric-settings").getByLabel("Your model").selectOption("read");
    await page.getByTestId("metric-settings").getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("metric-settings").getByText("Saved.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Ask about this" })).toBeVisible();
    expect(api.numbers[PERSONAL_SPACE]?.[0]?.model).toBe("read");
  });
});
