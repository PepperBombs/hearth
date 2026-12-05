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
 * after. Step 13's chat for numbers is drawn with them too: the greeting
 * with its examples, in the person's own space and in a group; one tapped
 * into the box; a conversation with each kind of card, Undo beside what can
 * be taken back, and once it was; "Ask about this" and the level in a
 * metric's settings; the level in Wealth's dialogs, the person's own and a
 * group's; and the Assistant card with each metric by its level. A second
 * test draws the chat as it happens: "slept 7.5 hours" logged, the same
 * again refused (the model says so, with no card), and its Undo; each
 * sentence a card holds, in one turn and under names as long as they may
 * be, an Undo that found its entry gone and one that failed; the chat held
 * back, by a space's level, for a member, and with no model; Spending's
 * page and its question; a group's Spending with its level; and the
 * Assistant card as a member reads it, and once a space's metrics could not
 * be read. The charts and every form of the number sheet of step 9
 * are drawn side by side too, on a page built for the screenshots alone
 * (packages/web/shots.html, built only while HEARTH_SHOTS_DIR is set).
 */
import { join } from "node:path";
import { devices, type Page, type Route } from "@playwright/test";
import type { Chat, ChatEvent, Entry, MemberAccess, MetricKind, Money, Session, Wealth, WealthMonth } from "../packages/shared/src/index.ts";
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

/**
 * The chat's conversation drawn whole, then the screen as it was: the
 * conversation scrolls by itself inside its page, which fills the screen,
 * so the screen is grown by what the conversation holds past its own height.
 */
async function wholeChat(page: Page, take: () => Promise<unknown>): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("No viewport to grow");
  const more = await page.getByRole("region", { name: /^(Messages|消息)$/ }).evaluate((region) => region.scrollHeight - region.clientHeight);
  await page.setViewportSize({ width: viewport.width, height: viewport.height + more });
  await take();
  await page.setViewportSize(viewport);
}

/** The metrics `giveNumbers` draws, by what they are. */
const SLEEP = "k-sample0101";
const STEPS = "k-sample0102";
const WEIGHT = "k-sample0103";
const WATER = "k-sample0104";
const READING = "k-sample0105";
const WORKOUT = "k-sample0106";
const MOOD = "k-sample0107";
const PUSH_UPS = "k-sample0108";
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
 * A conversation in which the person's model did each thing it can do with
 * numbers, an hour ago: added a metric, logged a night's sleep and a
 * weight, changed that night, and read the week. The entries are as the
 * model left them, so Undo stands beside the weight and the change, and not
 * beside the night as first logged, which the change replaced. What the
 * person and the model said is sample content, in the language drawn; the
 * cards are Hearth's own words.
 */
function giveChat(api: FakeApi, today: string, zh: boolean): void {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const sleep = { metricId: SLEEP, metricName: null, metricKind: "sleep" as const };
  const steps = { metricId: STEPS, metricName: null, metricKind: "steps" as const };
  const pushUps = zh ? "俯卧撑" : "Push-ups";
  const said = zh
    ? {
        title: "开始记录俯卧撑",
        asks: ["开始记录俯卧撑", "睡了 7.5 小时", "体重 70.2", "睡眠改成 7 小时", "我这一周怎么样？"],
        answers: [
          "“俯卧撑”已经加到今日页了，做了多少随时告诉我。",
          "已记录昨晚睡眠 7.5 小时。",
          "已记录 70.2 千克。",
          "已把昨晚的睡眠改成 7 小时。",
          "这一周你平均每晚睡 **7 小时 40 分**，有两晚达到了 8 小时的目标。\n\n- 睡得最好：周三，8 小时 20 分\n- 步数：有五天超过 8,000 步",
        ],
      }
    : {
        title: "Start tracking push-ups",
        asks: ["Start tracking push-ups", "Slept 7.5 hours", "Weight 70.2", "Make the sleep 7 hours", "How was my week?"],
        answers: [
          "Push-ups is on Today now. Tell me a number whenever you do some.",
          "Logged 7.5 hours of sleep for last night.",
          "Logged 70.2 kg.",
          "Changed last night's sleep to 7 hours.",
          "You slept **7 h 40 min** a night on average, and met your 8 hours on two nights.\n\n- Best night: Wednesday, 8 h 20 min\n- Steps: over 8,000 on five days",
        ],
      };
  const actions: Extract<Chat["entries"][number], { kind: "action" }>[] = [
    { kind: "action", action: "metric_added", metricId: PUSH_UPS, metricName: pushUps, metricKind: "own", unit: null },
    { kind: "action", action: "number_logged", ...sleep, unit: null, currency: null, entryId: "e-chat000001", day: today, value: 450, at: at(64) },
    { kind: "action", action: "number_logged", metricId: WEIGHT, metricName: null, metricKind: "weight", unit: null, currency: null, entryId: "e-chat000002", day: today, value: 70.2, at: at(63) },
    {
      kind: "action",
      action: "number_changed",
      ...sleep,
      unit: null,
      currency: null,
      entryId: "e-chat000001",
      day: today,
      value: 420,
      note: null,
      previousDay: today,
      previous: 450,
      previousNote: null,
      at: at(62),
    },
    { kind: "action", action: "numbers_read", metrics: [sleep, steps], from: addDays(today, -6), to: today, by: "day" },
  ];
  api.chats[PERSONAL_SPACE] = [
    {
      chat: { id: "chat-numbers", title: said.title, createdAt: at(65), updatedAt: at(61) },
      entries: actions.flatMap((action, index) => [{ kind: "user" as const, text: said.asks[index] ?? "" }, action, { kind: "model" as const, text: said.answers[index] ?? "" }]),
    },
  ];
  // The numbers as the model left them: the metric it added, last night as it changed it, in place of the one logged by hand, and the weight.
  const fromChat = (id: string, metricId: string, value: number, order: number): Entry => ({ ...entryOf(id, metricId, today, value, "user-1", order), source: "chat" });
  api.numbers[PERSONAL_SPACE] = [...(api.numbers[PERSONAL_SPACE] ?? []), metricOf(PUSH_UPS, "own", { name: pushUps, color: "amber", position: 7 })];
  api.entries[PUSH_UPS] = [];
  api.entries[SLEEP] = [fromChat("e-chat000001", SLEEP, 420, 1), ...(api.entries[SLEEP] ?? []).filter((entry) => entry.day !== today)];
  api.entries[WEIGHT] = [fromChat("e-chat000002", WEIGHT, 70.2, 2), ...(api.entries[WEIGHT] ?? [])];
}

/** The two conversations `giveCards` keeps, and what they name besides `giveNumbers`' metrics. */
const CARDS_CHAT = "chat-cards";
const LONG_CHAT = "chat-long";
const SAVINGS = "k-sample0002";
const PIANO = "k-sample0109";
const VITAMIN = "k-sample0110";
/** A name with nowhere to break: it wraps where the line ends. */
const UNBROKEN = "VitaminD3AndOmega3CapsulesTakenWithBreakfast";

type Kept = Chat["entries"][number];
type Card = Extract<Kept, { kind: "action" }>;

/**
 * Two more conversations of the last hour, with the sentences a card holds
 * that `giveChat`'s has none of, and the ones hardest to fit on a phone.
 * `chat-cards`: money logged, a balance logged "as" its value, a count of
 * one's own with its unit, three numbers logged in one turn, an entry moved,
 * one changed and moved, and a note alone changed. `chat-long`: a metric
 * added and logged to under a name as long as a sentence, one whose name
 * has nowhere to break, a day of another year, six metrics read, a year
 * read across two and one day read, and a turn that ended in a failure
 * after its cards. The entries are as the model left them, so Undo stands
 * beside each but the two it moved afterwards. What the person and the
 * model said is sample content, in the language drawn.
 */
function giveCards(api: FakeApi, today: string, zh: boolean): void {
  const say = (en: string, chinese: string) => (zh ? chinese : en);
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const yesterday = addDays(today, -1);
  const before = addDays(today, -2);
  const [year = 2026, month = 12] = today.split("-").map(Number);
  const dayOf = (date: Date) => date.toISOString().slice(0, 10);
  const lastMonth = { from: dayOf(new Date(Date.UTC(year, month - 2, 1))), to: dayOf(new Date(Date.UTC(year, month - 1, 0))) };
  const yearBack = dayOf(new Date(Date.UTC(year - 1, month - 1, 1)));
  const newYearsEve = `${year - 1}-12-31`;

  const named = (metricId: string, metricKind: MetricKind, metricName: string | null = null) => ({ metricId, metricName, metricKind });
  const sleep = named(SLEEP, "sleep");
  const steps = named(STEPS, "steps");
  const weight = named(WEIGHT, "weight");
  const workout = named(WORKOUT, "workout");
  const water = named(WATER, "own", "Water");
  const spending = named(SPENDING, "spending");
  const savings = named(SAVINGS, "balance", say("Savings", "储蓄卡"));
  const piano = named(PIANO, "own", say("Piano practice before breakfast on school days and weekends", "上学日和周末早饭前的钢琴音阶与琶音练习时间"));
  const vitamin = named(VITAMIN, "own", UNBROKEN);
  const minutes = say("min", "分钟");
  const boots = say("Winter boots", "冬靴");

  type Shown = { unit?: string; currency?: "CNY" };
  const logged = (metric: ReturnType<typeof named>, entryId: string, day: string, value: number, ago: number, shown: Shown = {}): Card => ({
    kind: "action",
    action: "number_logged",
    ...metric,
    unit: shown.unit ?? null,
    currency: shown.currency ?? null,
    entryId,
    day,
    value,
    at: at(ago),
  });
  const changed = (
    metric: ReturnType<typeof named>,
    entryId: string,
    now: { day: string; value: number; note?: string },
    was: { day: string; value: number },
    ago: number,
    shown: Shown = {},
  ): Card => ({
    kind: "action",
    action: "number_changed",
    ...metric,
    unit: shown.unit ?? null,
    currency: shown.currency ?? null,
    entryId,
    day: now.day,
    value: now.value,
    note: now.note ?? null,
    previousDay: was.day,
    previous: was.value,
    previousNote: null,
    at: at(ago),
  });
  const read = (metrics: ReturnType<typeof named>[], from: string, to: string, by: "day" | "month"): Card => ({ kind: "action", action: "numbers_read", metrics, from, to, by });
  /** One turn: what the person said, what the model did, and what it said of it, if it got that far. */
  const turn = (ask: string, did: Card[], answer: string | null = null): Kept[] => [
    { kind: "user", text: ask },
    ...did,
    ...(answer === null ? [] : [{ kind: "model" as const, text: answer }]),
  ];

  const cards: Kept[] = [
    ...turn(say("Lunch 35", "午饭 35"), [logged(spending, "e-sample0031", today, 3500, 58, { currency: "CNY" })], say("Logged ¥35 for lunch, under food.", "已记下午饭 35 元，归在“餐饮”类。")),
    ...turn(
      say("Savings is at 7,200 now", "储蓄卡现在是 7200"),
      [logged(savings, "e-chat000011", today, 720000, 57, { currency: "CNY" })],
      say("Savings stands at ¥7,200 as of today.", "储蓄卡今天的余额已记为 7,200 元。"),
    ),
    ...turn(say("Three cups of water yesterday", "昨天喝了三杯水"), [logged(water, "e-chat000012", yesterday, 3, 56, { unit: "cups" })], say("Added 3 cups to yesterday.", "已给昨天加上 3 杯。")),
    ...turn(
      say("Yesterday too: 9,200 steps, a 45-minute workout, weight 69.8", "昨天还有：9200 步，运动 45 分钟，体重 69.8"),
      [logged(steps, "e-chat000013", yesterday, 9200, 55), logged(workout, "e-chat000014", yesterday, 45, 55), logged(weight, "e-chat000015", yesterday, 69.8, 55)],
      say("All three are logged for yesterday.", "三项都已记到昨天。"),
    ),
    ...turn(
      say("The steps and the weight were from the day before, and the weight was 70.1", "步数和体重其实是前天的，体重应该是 70.1"),
      [
        changed(steps, "e-chat000013", { day: before, value: 9200 }, { day: yesterday, value: 9200 }, 54),
        changed(weight, "e-chat000015", { day: before, value: 70.1 }, { day: yesterday, value: 69.8 }, 54),
      ],
      say("Moved both to the day before, and set the weight to 70.1 kg.", "两项都已改到前天，体重改为 70.1 千克。"),
    ),
    ...turn(
      say("Put a note on the 120: winter boots", "给那笔 120 加个备注：冬靴"),
      [changed(spending, "e-sample0032", { day: today, value: 12000, note: boots }, { day: today, value: 12000 }, 53, { currency: "CNY" })],
      say("The note is on it.", "备注已加上。"),
    ),
  ];
  const asked = say(
    "Start tracking piano practice before breakfast on school days and weekends, in minutes. 20 today.",
    "开始记录上学日和周末早饭前的钢琴音阶与琶音练习时间，单位是分钟。今天 20 分钟。",
  );
  const long: Kept[] = [
    ...turn(
      asked,
      [{ kind: "action", action: "metric_added", ...piano, unit: minutes }, logged(piano, "e-chat000021", today, 20, 38, { unit: minutes })],
      say("It is on Today now, with today's 20 minutes.", "已加到今日页，今天的 20 分钟也记上了。"),
    ),
    ...turn(`${UNBROKEN} 2`, [logged(vitamin, "e-chat000022", today, 2, 37)], say("Logged 2.", "已记录 2。")),
    ...turn(say("On New Year's Eve I slept 6 hours", "去年跨年夜我睡了 6 小时"), [logged(sleep, "e-chat000023", newYearsEve, 360, 36)], say("Logged 6 hours for that night.", "已记到那一晚，6 小时。")),
    ...turn(
      say("How did last month go, and how has my weight moved over the past year?", "上个月过得怎么样？这一年体重变化如何？"),
      [read([sleep, steps, weight, water, workout, spending], lastMonth.from, lastMonth.to, "day"), read([weight], yearBack, lastMonth.to, "month")],
      say(
        "Last month was steady:\n\n- Sleep: **7 h 35 min** a night\n- Steps: 8,100 a day\n- Spending: ¥1,845, with food over its budget\n\nOver the year your weight went from 72.4 kg to 70.1 kg.",
        "上个月比较平稳：\n\n- 睡眠：平均每晚 **7 小时 35 分**\n- 步数：平均每天 8,100 步\n- 支出：1,845 元，其中餐饮超出了预算\n\n这一年里，你的体重从 72.4 千克降到了 70.1 千克。",
      ),
    ),
    ...turn(say("And my steps the day before yesterday?", "前天走了多少步？"), [read([steps], before, before, "day")], say("9,200 steps.", "9,200 步。")),
    // It logged two days, and was stopped before the rest: what it did stands, with Undo, above why the turn ended.
    ...turn(say("Log a 30-minute workout for every day of last week", "给上周每天都记 30 分钟运动"), [
      logged(workout, "e-chat000024", addDays(today, -6), 30, 34),
      logged(workout, "e-chat000025", addDays(today, -5), 30, 34),
    ]),
    { kind: "failure", failure: "too_many_steps", detail: "" },
  ];
  // As the server titles a conversation: its first message on one line, cut at 80 characters.
  const titled = (ask: string) => (ask.length > 80 ? `${ask.slice(0, 80).trimEnd()}…` : ask);
  api.chats[PERSONAL_SPACE] = [
    ...(api.chats[PERSONAL_SPACE] ?? []),
    { chat: { id: CARDS_CHAT, title: say("Lunch 35", "午饭 35"), createdAt: at(59), updatedAt: at(52) }, entries: cards },
    { chat: { id: LONG_CHAT, title: titled(asked), createdAt: at(39), updatedAt: at(33) }, entries: long },
  ];

  // The numbers as the model left them: the two metrics it logged to under their long names, and each entry where it stands now.
  api.numbers[PERSONAL_SPACE] = [
    ...(api.numbers[PERSONAL_SPACE] ?? []),
    metricOf(PIANO, "own", { name: piano.metricName, unit: minutes, color: "amber", position: 7 }),
    metricOf(VITAMIN, "own", { name: UNBROKEN, color: "pink", position: 8 }),
  ];
  const keep = (id: string, metricId: string, day: string, value: number, rest: Partial<Entry> = {}) => {
    api.entries[metricId] = [{ ...entryOf(id, metricId, day, value, "user-1", 9), source: "chat", ...rest }, ...(api.entries[metricId] ?? [])];
  };
  keep("e-chat000011", SAVINGS, today, 720000, { currency: "CNY" });
  keep("e-chat000012", WATER, yesterday, 3);
  keep("e-chat000013", STEPS, before, 9200);
  keep("e-chat000014", WORKOUT, yesterday, 45);
  keep("e-chat000015", WEIGHT, before, 70.1);
  keep("e-chat000021", PIANO, today, 20);
  keep("e-chat000022", VITAMIN, today, 2);
  keep("e-chat000023", SLEEP, newYearsEve, 360);
  keep("e-chat000024", WORKOUT, addDays(today, -6), 30);
  keep("e-chat000025", WORKOUT, addDays(today, -5), 30);
  api.entries[SPENDING] = (api.entries[SPENDING] ?? []).map((entry) => (entry.id === "e-sample0032" ? { ...entry, note: boots } : entry));
}

/** The family's account and Spending, and the flat's: a group Sam is a member of, which Kim owns. */
const FAMILY_WEALTH = { account: "k-family0001", spending: "k-family0003" };
const FLAT_SPACE = "space-flat";
const FLAT_WEALTH = { account: "k-flat000001", spending: "k-flat000003" };

/** A group's Wealth to draw: one account its owners keep, under `name`, and its Spending, as the person's own are but for their IDs. */
function groupWealth(own: Wealth, ids: { account: string; spending: string }, name: string): Wealth {
  return {
    ...own,
    accounts: own.accounts.slice(0, 1).map((account) => ({ ...account, metric: { ...account.metric, id: ids.account, name, loggers: "owners" as const } })),
    byCurrency: own.byCurrency.slice(0, 1),
    worth: { currency: "USD", assets: 120000, debts: 0, total: 120000, approximate: false },
    line: null,
    month: { ...own.month, flows: own.month.flows.map((flow) => ({ ...flow, metric: { ...flow.metric, id: ids.spending } })) },
  };
}

/** A turn of the model's as POST /api/chat streams it: `events`, then its end. A turn the spec answers itself, in the language drawn. */
const modelTurn = (events: ChatEvent[]) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    body: [...events, { type: "done" } satisfies ChatEvent].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
  });

/** A fault of the server's, to whatever asked. */
const failed = (route: Route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "Sample failure" } } });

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

          test("the chat for numbers: examples, what the model did and Undo, each metric's level and Ask about this", async ({ page, api }) => {
            test.slow();
            const zh = locale === "zh";
            // Sam's own numbers, as on Today with numbers. Their model may log and read in both of their spaces;
            // of their own metrics it may read sleep and steps, is not told of the mood, and may log the rest.
            const session = sessionWithFamily({ theme, locale });
            api.setSession({ ...session, spaces: session.spaces.map((space) => ({ ...space, assistant: "edit" as const })) });
            api.model = { protocol: "openai", baseUrl: "https://api.example.com/v1", model: "sample-model", hasKey: true };
            giveNumbers(api);
            const levels: Record<string, "read" | "hidden"> = { [SLEEP]: "read", [STEPS]: "read", [MOOD]: "hidden" };
            api.numbers[PERSONAL_SPACE] = (api.numbers[PERSONAL_SPACE] ?? []).map((metric) => ({ ...metric, model: levels[metric.id] ?? metric.model }));
            const own = api.wealth[PERSONAL_SPACE];
            if (!own) throw new Error("The sample Wealth is not set");
            // The family's Wealth: one account its owners keep, and its Spending.
            const joint = zh ? "家庭账户" : "Joint account";
            api.wealth[FAMILY_SPACE] = groupWealth(own, FAMILY_WEALTH, joint);
            const dialog = page.getByRole("dialog");
            const box = page.getByRole("textbox", { name: zh ? "给你的模型发消息" : "Message your model" });
            const examples = page.getByRole("group", { name: zh ? "示例" : "Examples" });

            // A new conversation in the person's own space: the greeting and what to say; then an example tapped into the box.
            await page.goto("/chat");
            await examples.getByRole("button").first().waitFor();
            await expect(box).toBeEnabled();
            await shot(page, file("chat-greeting"));
            await examples.getByRole("button").first().click();
            await expect(box).not.toHaveValue("");
            await shot(page, file("chat-example"));
            // And in the family, where the examples are the group's.
            await page.goto(`/chat?space=${FAMILY_SPACE}`);
            await examples.getByRole("button").first().waitFor();
            await expect(box).toBeEnabled();
            await shot(page, file("chat-greeting-group"));

            // A conversation with each kind of card: its end, as it opens, then its start.
            giveChat(api, own.today, zh);
            await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=chat-numbers`);
            const cards = page.locator("[data-action]");
            await expect(cards).toHaveCount(5);
            // Undo beside the weight and the change; not beside the night as first logged, which the change replaced.
            await expect(cards.getByRole("button")).toHaveCount(2);
            await shot(page, file("chat-actions"));
            const said = page.getByRole("region", { name: zh ? "消息" : "Messages" });
            await said.evaluate((region) => region.scrollTo(0, 0));
            await shot(page, file("chat-actions-start"));
            // The change taken back: the card says so, and the night can be undone in its turn.
            await page.locator('[data-action="number_changed"]').getByRole("button").click();
            await expect(page.locator('[data-action="number_changed"]').getByRole("status")).not.toHaveText("");
            await expect(page.locator('[data-action="number_logged"]').getByRole("button")).toHaveCount(2);
            await shot(page, file("chat-undone"));

            // Sleep's page: "Ask about this" under its entries, and in its settings what the model may do with it.
            await page.goto(`/trends/${PERSONAL_SPACE}/${SLEEP}`);
            await metricShown(page);
            await page.getByTestId("metric-year").getByRole("img").waitFor();
            await whole(page, () => shot(page, file("metric-ask")));
            // Drawn with the screen as tall as the page: the card is taller than a phone's, whose bars would be drawn over it.
            await whole(page, () => page.getByTestId("metric-settings").screenshot({ path: file("metric-level"), animations: "disabled" }));
            // The question it hands the chat, in the box, unsent.
            await page.getByRole("link", { name: zh ? "问问这个" : "Ask about this" }).click();
            await expect(box).not.toHaveValue("");
            await expect(box).toBeFocused();
            await shot(page, file("chat-asked"));

            // The level in Wealth's dialogs: an account's and Spending's, the person's own; then an account of the family's, for its members' models.
            const sheet = (name: string) => (size.phone ? shot(page, file(name)) : dialog.screenshot({ path: file(name), animations: "disabled" }));
            await page.goto("/wealth");
            await page.getByTestId("worth-total").waitFor();
            await page.getByRole("button", { name: zh ? "修改 Savings" : "Change Savings" }).click();
            await dialog.getByRole("combobox").last().waitFor();
            await sheet("wealth-account-level");
            await page.keyboard.press("Escape");
            await page.goto(`/trends/${PERSONAL_SPACE}/${SPENDING}`);
            await page.getByTestId("by-category").waitFor();
            await page.getByTestId("metric-settings").getByRole("button").click();
            await dialog.getByRole("combobox").last().waitFor();
            await sheet("wealth-flow-level");
            await page.keyboard.press("Escape");
            await page.goto(`/wealth/${FAMILY_SPACE}`);
            await page.getByTestId("worth-total").waitFor();
            await page.getByRole("button", { name: zh ? `修改 ${joint}` : `Change ${joint}` }).click();
            await dialog.getByRole("combobox").last().waitFor();
            await sheet("wealth-account-level-group");
            await page.keyboard.press("Escape");

            // The Assistant card on Me: under each space's level, its metrics by what the model may do with each.
            await page.goto("/settings");
            const card = page.getByRole("main").getByRole("region", { name: zh ? "AI 助手" : "Assistant", exact: true });
            await card.getByRole("list").first().waitFor();
            await expect(card.getByRole("list")).toHaveCount(2);
            await whole(page, () => card.screenshot({ path: file("assistant-levels"), animations: "disabled" }));
          });

          test("the chat for numbers, as it happens: a number logged, one refused, and Undo; each sentence a card holds; the chat held back; and the levels as a member reads them", async ({ page, api }) => {
            test.slow();
            const zh = locale === "zh";
            const say = (en: string, chinese: string) => (zh ? chinese : en);
            // Sam with their numbers and their own model, in three spaces: their own, the family they own, where it may
            // log and read, and a flat Kim owns, where it is switched off. `own` is its level in Sam's own space.
            const family = sessionWithFamily({ theme, locale });
            const spacesAt = (own: MemberAccess): Session => ({
              ...family,
              spaces: [
                ...family.spaces.map((space) => ({ ...space, assistant: space.kind === "personal" ? own : ("edit" as const) })),
                {
                  id: FLAT_SPACE,
                  kind: "group",
                  name: "Flat",
                  role: "member",
                  assistant: "none",
                  members: [
                    { id: "user-3", name: "Kim Example", role: "owner" },
                    { id: family.user.id, name: family.user.name, role: "member" },
                  ],
                },
              ],
            });
            const model = { protocol: "openai", baseUrl: "https://api.example.com/v1", model: "sample-model", hasKey: true } as const;
            api.setSession(spacesAt("edit"));
            api.model = model;
            giveNumbers(api);
            const sample = api.wealth[PERSONAL_SPACE];
            if (!sample) throw new Error("The sample Wealth is not set");
            const today = sample.today;
            // Of their own metrics their model may read most, Spending among them, is not told of the mood, and may log the rest.
            const read = new Set([SLEEP, STEPS, WEIGHT, WATER, WORKOUT]);
            api.numbers[PERSONAL_SPACE] = (api.numbers[PERSONAL_SPACE] ?? []).map((metric) => ({
              ...metric,
              model: metric.id === MOOD ? "hidden" : read.has(metric.id) ? "read" : metric.model,
            }));
            // Their savings account under a name in the language drawn, as its cards name it.
            const own: Wealth = {
              ...sample,
              accounts: sample.accounts.map((account) => (account.metric.id === SAVINGS ? { ...account, metric: { ...account.metric, name: say("Savings", "储蓄卡") } } : account)),
              month: { ...sample.month, flows: sample.month.flows.map((flow) => ({ ...flow, metric: { ...flow.metric, model: "read" as const } })) },
            };
            api.wealth[PERSONAL_SPACE] = own;
            api.wealth[FAMILY_SPACE] = groupWealth(own, FAMILY_WEALTH, say("Joint account", "家庭账户"));
            api.wealth[FLAT_SPACE] = groupWealth(own, FLAT_WEALTH, say("Rent and bills", "房租和水电"));
            giveCards(api, today, zh);
            // Last night is not logged yet.
            api.entries[SLEEP] = (api.entries[SLEEP] ?? []).filter((entry) => entry.day !== today);

            const dialog = page.getByRole("dialog");
            const box = page.getByRole("textbox", { name: say("Message your model", "给你的模型发消息") });
            const send = page.getByRole("button", { name: say("Send", "发送"), exact: true });
            const examples = page.getByRole("group", { name: say("Examples", "示例") });
            const cards = page.locator("[data-action]");
            const logged = page.locator('[data-action="number_logged"]');
            const changed = page.locator('[data-action="number_changed"]');
            const allow = page.getByRole("button", { name: say("Allow it here", "在这里允许") });

            // A new conversation: the first example tapped into the box and sent. The number's card, with Undo, and what the model says of it.
            const answer = say("Logged 7.5 hours of sleep.", "已记录睡眠 7.5 小时。");
            api.modelSays.push(answer);
            await page.goto("/chat");
            await examples.getByRole("button").first().click();
            await send.click();
            await expect(cards.getByRole("button")).toHaveCount(1);
            await page.getByText(answer, { exact: true }).waitFor();
            await expect(send).toBeVisible();
            await shot(page, file("chat-logged"));
            // The same said again at once: Hearth takes it for the one just logged, said twice, and logs nothing. No card
            // comes of a refusal: the model says why, here in sample words of its own.
            const refusal = say(
              "That is the same 7.5 hours I logged a moment ago, so I did not log it again. If it was a second sleep, say so and I will add it.",
              "这和刚才记下的 7.5 小时是同一条，所以没有再记一次。如果确实是另一段睡眠，告诉我，我再记上。",
            );
            await page.route("**/api/chat", modelTurn([{ type: "text", text: refusal }]));
            await box.fill(say("Slept 7.5 hours", "睡了 7.5 小时"));
            await send.click();
            await page.getByText(refusal).waitFor();
            await expect(send).toBeVisible();
            await page.unroute("**/api/chat");
            await expect(cards).toHaveCount(1);
            await shot(page, file("chat-refused"));
            // Undo beside the number: its entry is deleted, and the card says so in place of the button.
            await cards.getByRole("button").click();
            await expect(cards.getByRole("status")).not.toHaveText("");
            await expect(cards.getByRole("button")).toHaveCount(0);
            await shot(page, file("chat-logged-undone"));

            // The other sentences a card holds, in a conversation of the last hour, drawn whole.
            await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=${CARDS_CHAT}`);
            await expect(cards).toHaveCount(9);
            // Undo beside each but the steps and the weight as first logged, which the model moved since.
            await expect(cards.getByRole("button")).toHaveCount(7);
            await wholeChat(page, () => shot(page, file("chat-cards")));
            // Undo's other endings. The cups of water were deleted since, on their metric's page: nothing is left to take back.
            api.entries[WATER] = (api.entries[WATER] ?? []).filter((entry) => entry.id !== "e-chat000012");
            await logged.nth(2).getByRole("button").click();
            await expect(logged.nth(2).getByRole("status")).not.toHaveText("");
            // And the note Hearth could not put back: the card says so in red, and Undo stays, to try again.
            await page.route("**/api/spaces/*/entries/*", (route) => (route.request().method() === "PATCH" ? failed(route) : route.fallback()));
            await changed.last().getByRole("button").click();
            await expect(changed.last().getByRole("status")).not.toHaveText("");
            await page.unroute("**/api/spaces/*/entries/*");
            await expect(changed.last().getByRole("button")).toBeEnabled();
            await wholeChat(page, () => shot(page, file("chat-cards-undo")));
            // Deleting the conversation: the dialog says that what the model logged stays.
            if (size.phone) await page.getByRole("button", { name: say("Conversations", "对话记录"), exact: true }).click();
            await page.getByRole("button", { name: say("Delete conversation Lunch 35", "删除对话“午饭 35”"), exact: true }).click();
            await dialog.getByRole("button", { name: say("Delete", "删除"), exact: true }).waitFor();
            await shot(page, file("chat-delete"));
            await page.keyboard.press("Escape");

            // The longest a card gets: a name as long as a sentence, one with nowhere to break, a day of another year,
            // six metrics read and a year read across two; and a turn that ended in a failure under its cards.
            await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=${LONG_CHAT}`);
            await expect(cards).toHaveCount(9);
            await expect(cards.getByRole("button")).toHaveCount(5);
            await page.getByRole("region", { name: say("Messages", "消息") }).getByRole("alert").waitFor();
            await wholeChat(page, () => shot(page, file("chat-long")));

            // The chat held back. An open conversation whose space's assistant was switched off since: its cards stay, with
            // Undo, which is the person's own, and a line above the box says why the box is off.
            api.setSession(spacesAt("none"));
            await page.goto(`/chat?space=${PERSONAL_SPACE}&chat=${CARDS_CHAT}`);
            await expect(cards).toHaveCount(9);
            await allow.waitFor();
            await expect(cards.getByRole("button")).toHaveCount(6);
            await shot(page, file("chat-cards-off"));
            // A new conversation there: the same in a card under the greeting, in place of the examples.
            await page.goto("/chat");
            await allow.waitFor();
            await shot(page, file("chat-greeting-off"));
            // In a group the person does not own, its owners may allow it.
            await page.goto(`/chat?space=${FLAT_SPACE}`);
            await page.getByText(say("An owner of this space can allow it in Settings.", "这个空间的所有者可以在设置里允许。")).waitFor();
            await shot(page, file("chat-greeting-off-member"));
            // At "Read only" the model logs nothing: the question alone is offered.
            api.setSession(spacesAt("view"));
            await page.goto("/chat");
            await expect(examples.getByRole("button")).toHaveCount(1);
            await expect(box).toBeEnabled();
            await shot(page, file("chat-greeting-view"));
            // And before the person has chosen a model.
            api.setSession(spacesAt("edit"));
            api.model = null;
            await page.goto("/chat");
            await page.getByRole("link", { name: say("Choose your model", "选择模型") }).waitFor();
            await shot(page, file("chat-greeting-no-model"));
            api.model = model;

            // "Ask about this" on a page of Wealth's, Spending's, and its question in the box.
            await page.goto(`/trends/${PERSONAL_SPACE}/${SPENDING}`);
            await page.getByTestId("by-category").waitFor();
            await whole(page, () => shot(page, file("metric-ask-spending")));
            await page.getByRole("link", { name: say("Ask about this", "问问这个") }).click();
            await expect(box).not.toHaveValue("");
            await expect(box).toBeFocused();
            await shot(page, file("chat-asked-spending"));

            // The level of the family's Spending, for its members' models, under who sees it and who logs it.
            await page.goto(`/trends/${FAMILY_SPACE}/${FAMILY_WEALTH.spending}`);
            await page.getByTestId("metric-settings").getByRole("button").click();
            await dialog.getByRole("combobox").last().waitFor();
            await (size.phone ? shot(page, file("wealth-flow-level-group")) : dialog.screenshot({ path: file("wealth-flow-level-group"), animations: "disabled" }));
            await page.keyboard.press("Escape");

            // The Assistant card with three spaces: the person's own, most of its metrics read and two under long names;
            // the family's; and the flat's as a member reads it, the level its owners set and its metrics by theirs.
            await page.goto("/settings");
            const card = page.getByRole("main").getByRole("region", { name: say("Assistant", "AI 助手"), exact: true });
            await expect(card.getByRole("list")).toHaveCount(3);
            await whole(page, () => card.screenshot({ path: file("assistant-levels-member"), animations: "disabled" }));
            // And once the flat's metrics could not be read.
            await page.route(`**/api/spaces/${FLAT_SPACE}/metrics`, failed);
            await page.goto("/settings");
            await card.getByText(say("Its metrics could not be loaded.", "它的指标没能加载。")).waitFor();
            await expect(card.getByRole("list")).toHaveCount(2);
            await whole(page, () => card.screenshot({ path: file("assistant-levels-failed"), animations: "disabled" }));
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
