/**
 * What the model did with numbers, as its card says it (./actions.ts): each
 * action's sentence in both languages, its values in the reader's own units
 * and its days as Hearth writes them; and what "Undo" sends, and when the
 * entry still is as an action left it.
 */
import type { ChatAction, Entry } from "@hearth/shared";
import { describe, expect, it } from "vitest";
import { createTranslator } from "../i18n";
import { actionText, asLeft, formatActionDay, formatReadDays, undoPatch, undoes, type ChangedAction, type LoggedAction, type Reader } from "./actions";

const en = createTranslator("en");
const zh = createTranslator("zh");

const TODAY = "2026-12-02";
const metric: Reader = { user: { units: "metric", jin: false }, today: TODAY };
const us: Reader = { user: { units: "us", jin: false }, today: TODAY };
const jin: Reader = { user: { units: "metric", jin: true }, today: TODAY };

/** A sentence as it is read: a value and a day keep their spaces from breaking, which no reader sees. */
const read = (text: string) => text.replaceAll(" ", " ");
const inEnglish = (action: ChatAction, reader: Reader = metric) => read(actionText(action, reader, en, "en"));
const inChinese = (action: ChatAction, reader: Reader = metric) => read(actionText(action, reader, zh, "zh"));

const SLEEP = { metricId: "k-sleep00001", metricName: null, metricKind: "sleep" } as const;
const STEPS = { metricId: "k-steps00001", metricName: null, metricKind: "steps" } as const;
const WEIGHT = { metricId: "k-weight0001", metricName: null, metricKind: "weight" } as const;

function logged(rest: Partial<LoggedAction> = {}): LoggedAction {
  return { kind: "action", action: "number_logged", ...SLEEP, unit: null, currency: null, entryId: "e-0000000001", day: "2026-12-01", value: 450, at: "2026-12-01T23:05:00.000Z", ...rest };
}

function changed(rest: Partial<ChangedAction> = {}): ChangedAction {
  return {
    kind: "action",
    action: "number_changed",
    ...SLEEP,
    unit: null,
    currency: null,
    entryId: "e-0000000001",
    day: "2026-12-01",
    value: 390,
    note: null,
    previousDay: "2026-12-01",
    previous: 450,
    previousNote: null,
    at: "2026-12-01T23:06:00.000Z",
    ...rest,
  };
}

function entryOf(rest: Partial<Entry> = {}): Entry {
  return {
    id: "e-0000000001",
    metricId: SLEEP.metricId,
    day: "2026-12-01",
    at: null,
    value: 450,
    currency: null,
    tag: null,
    note: null,
    source: "chat",
    createdBy: "u1",
    createdAt: "2026-12-01T23:05:00.000Z",
    updatedAt: "2026-12-01T23:05:00.000Z",
    ...rest,
  };
}

describe("a number logged", () => {
  it("says the value in the reader's unit, the metric and the day with its weekday", () => {
    expect(inEnglish(logged())).toBe("Logged 7.5 h of Sleep for Tue, Dec 1");
    expect(inChinese(logged())).toBe("已记录睡眠 7.5 小时（12月1日 周二）");
  });

  it("keeps a value with its unit and a day with its weekday on one line", () => {
    expect(actionText(logged(), metric, en, "en")).toBe("Logged 7.5 h of Sleep for Tue, Dec 1");
    expect(actionText(logged(), metric, zh, "zh")).toBe("已记录睡眠 7.5 小时（12月1日 周二）");
  });

  it("names a metric by its person's own words, never translated, and one of its own by its label", () => {
    const water = logged({ metricId: "k-water00001", metricName: "Water", metricKind: "own", unit: "glasses", value: 3 });
    expect(inEnglish(water)).toBe("Logged 3 glasses of Water for Tue, Dec 1");
    expect(inChinese(water)).toBe("已记录Water 3 glasses（12月1日 周二）");
    expect(inEnglish(logged({ metricId: "k-coffee0001", metricName: "Coffee", metricKind: "own", unit: null, value: 1 }))).toBe("Logged 1 of Coffee for Tue, Dec 1");
    expect(inChinese(logged({ metricName: "午睡" }))).toBe("已记录午睡 7.5 小时（12月1日 周二）");
  });

  it("says a reading, whose day is its last value or their mean, as what the metric was logged as", () => {
    const weight = logged({ ...WEIGHT, value: 70.2 });
    expect(inEnglish(weight)).toBe("Logged Weight as 70.2 kg for Tue, Dec 1");
    expect(inEnglish(weight, us)).toBe("Logged Weight as 154.8 lb for Tue, Dec 1");
    expect(inEnglish(weight, jin)).toBe("Logged Weight as 140.4 jin for Tue, Dec 1");
    expect(inChinese(weight, jin)).toBe("已把 12月1日 周二 的体重记为 140.4 斤");
    const mood = logged({ metricId: "k-mood000001", metricKind: "mood", value: 4 });
    expect(inEnglish(mood)).toBe("Logged Mood as 4 of 5 for Tue, Dec 1");
    expect(inChinese(mood)).toBe("已把 12月1日 周二 的心情记为 4 分（满分 5 分）");
    const savings = logged({ metricId: "k-savings001", metricName: "Savings", metricKind: "balance", currency: "CNY", value: 120_000 });
    expect(inEnglish(savings)).toBe("Logged Savings as CN¥1,200.00 for Tue, Dec 1");
    expect(inChinese(savings)).toBe("已把 12月1日 周二 的Savings记为 ¥1,200.00");
  });

  it("says money in the entry's own currency, and other amounts in the unit their person reads", () => {
    const lunch = logged({ metricId: "k-spending01", metricKind: "spending", currency: "USD", value: 3500 });
    expect(inEnglish(lunch)).toBe("Logged $35.00 of Spending for Tue, Dec 1");
    expect(inChinese({ ...lunch, currency: "CNY" })).toBe("已记录支出 ¥35.00（12月1日 周二）");
    // An amount of money with no currency kept is still an amount, never a count of cents.
    expect(inEnglish({ ...lunch, currency: null })).toBe("Logged 35 of Spending for Tue, Dec 1");
    const run = logged({ metricId: "k-distance01", metricKind: "distance", value: 8.04672 });
    expect(inEnglish(run)).toBe("Logged 8.05 km of Distance for Tue, Dec 1");
    expect(inEnglish(run, us)).toBe("Logged 5 mi of Distance for Tue, Dec 1");
    expect(inEnglish(logged({ ...STEPS, value: 12_345 }))).toBe("Logged 12,345 steps of Steps for Tue, Dec 1");
  });

  it("writes the year of a day that is not in the person's own year, and a day that is no date as it is", () => {
    expect(inEnglish(logged({ day: "2025-12-30" }))).toBe("Logged 7.5 h of Sleep for Tue, Dec 30, 2025");
    expect(inChinese(logged({ day: "2025-12-30" }))).toBe("已记录睡眠 7.5 小时（2025年12月30日 周二）");
    expect(read(formatActionDay("2026-12-01", "2027-01-01", "en"))).toBe("Tue, Dec 1, 2026");
    expect(inEnglish(logged({ day: "soon" }))).toBe("Logged 7.5 h of Sleep for soon");
    expect(inChinese(logged({ day: "2026-13-45" }))).toBe("已记录睡眠 7.5 小时（2026-13-45）");
  });
});

describe("a number changed", () => {
  it("says the value before and after", () => {
    expect(inEnglish(changed())).toBe("Changed Sleep from 7.5 h to 6.5 h");
    expect(inChinese(changed())).toBe("已把睡眠从 7.5 小时改为 6.5 小时");
    expect(inEnglish(changed({ ...WEIGHT, previous: 70.2, value: 69.8 }), us)).toBe("Changed Weight from 154.8 lb to 153.9 lb");
  });

  it("says an entry moved to another day, with or without its value changed", () => {
    const moved = changed({ value: 450, day: "2026-11-30" });
    expect(inEnglish(moved)).toBe("Moved Sleep, 7.5 h, from Tue, Dec 1 to Mon, Nov 30");
    expect(inChinese(moved)).toBe("已把睡眠的记录（7.5 小时）从 12月1日 周二 改到 11月30日 周一");
    const both = changed({ day: "2026-11-30" });
    expect(inEnglish(both)).toBe("Changed Sleep from 7.5 h on Tue, Dec 1 to 6.5 h on Mon, Nov 30");
    expect(inChinese(both)).toBe("已把睡眠从 12月1日 周二 的 7.5 小时改为 11月30日 周一 的 6.5 小时");
  });

  it("keeps the space of Chinese after a value that ends in a digit or a letter, as it has one before it", () => {
    const lunch = changed({ metricId: "k-spending01", metricKind: "spending", currency: "CNY", previous: 4000, value: 3500 });
    expect(inChinese(lunch)).toBe("已把支出从 ¥40.00 改为 ¥35.00");
    expect(inChinese({ ...lunch, day: "2026-11-30" })).toBe("已把支出从 12月1日 周二 的 ¥40.00 改为 11月30日 周一 的 ¥35.00");
    // A count of one's own with no unit, and one whose unit its person wrote in Latin letters.
    const pushUps = changed({ metricId: "k-own0000001", metricName: "俯卧撑", metricKind: "own", previous: 20, value: 25 });
    expect(inChinese(pushUps)).toBe("已把俯卧撑从 20 改为 25");
    expect(inChinese({ ...pushUps, metricName: "喝水", unit: "cups" })).toBe("已把喝水从 20 cups 改为 25 cups");
    // A unit in Chinese stands against the words after it, as the plan prints it, and so does a closing bracket.
    expect(inChinese({ ...pushUps, metricName: "喝水", unit: "杯" })).toBe("已把喝水从 20 杯改为 25 杯");
    expect(inChinese(changed({ metricId: "k-mood000001", metricKind: "mood", previous: 3, value: 4 }))).toBe("已把心情从 3 分（满分 5 分）改为 4 分（满分 5 分）");
    // English has its spaces in the sentence itself.
    expect(inEnglish(lunch)).toBe("Changed Spending from CN¥40.00 to CN¥35.00");
  });

  it("says a note changed alone, and a change that changed nothing as the model made it", () => {
    const noted = changed({ value: 450, note: "After the flight" });
    expect(inEnglish(noted)).toBe("Changed the note on Sleep, 7.5 h, for Tue, Dec 1");
    expect(inChinese(noted)).toBe("已修改睡眠记录（7.5 小时，12月1日 周二）的备注");
    expect(inEnglish(changed({ value: 450 }))).toBe("Changed Sleep from 7.5 h to 7.5 h");
  });
});

describe("a metric added and numbers read", () => {
  it("names the metric added", () => {
    const water: ChatAction = { kind: "action", action: "metric_added", metricId: "k-water00001", metricName: "喝水", metricKind: "own", unit: "杯" };
    expect(inEnglish(water)).toBe("Added the metric 喝水");
    expect(inChinese(water)).toBe("已添加指标“喝水”");
    const sleep: ChatAction = { kind: "action", action: "metric_added", ...SLEEP, unit: null };
    expect(inEnglish(sleep)).toBe("Added the metric Sleep");
    expect(inChinese(sleep)).toBe("已添加指标“睡眠”");
  });

  it("lists what was read and over which days", () => {
    const week: ChatAction = { kind: "action", action: "numbers_read", metrics: [SLEEP, STEPS], from: "2026-11-23", to: "2026-11-29", by: "day" };
    expect(inEnglish(week)).toBe("Read Sleep and Steps, Nov 23 to 29");
    expect(inChinese(week)).toBe("已读取睡眠和步数（11月23日至29日）");
    const three: ChatAction = { ...week, metrics: [SLEEP, STEPS, { ...WEIGHT, metricName: "Morning weight" }], from: "2026-09-28", to: "2026-11-29", by: "week" };
    expect(inEnglish(three)).toBe("Read Sleep, Steps and Morning weight, Sep 28 to Nov 29");
    expect(inChinese(three)).toBe("已读取睡眠、步数和Morning weight（9月28日至11月29日）");
    expect(inEnglish({ ...week, metrics: [SLEEP] })).toBe("Read Sleep, Nov 23 to 29");
  });

  it("reads a metric named twice once, a single day as that day, and other years with their years", () => {
    const day: ChatAction = { kind: "action", action: "numbers_read", metrics: [SLEEP, SLEEP], from: "2026-12-01", to: "2026-12-01", by: "day" };
    expect(inEnglish(day)).toBe("Read Sleep, Dec 1");
    expect(inChinese(day)).toBe("已读取睡眠（12月1日）");
    const turn: ChatAction = { ...day, metrics: [SLEEP], from: "2025-12-29", to: "2026-01-04" };
    expect(inEnglish(turn)).toBe("Read Sleep, Dec 29, 2025 to Jan 4, 2026");
    expect(inChinese(turn)).toBe("已读取睡眠（2025年12月29日至2026年1月4日）");
    // A month of last year is written whole on both sides, though both are in one month.
    expect(formatReadDays("2025-11-01", "2025-11-30", TODAY, "en")).toEqual({ from: "Nov 1, 2025", to: "Nov 30, 2025" });
    expect(formatReadDays("first", "last", TODAY, "zh")).toEqual({ from: "first", to: "last" });
  });
});

describe("Undo", () => {
  it("puts back only what a change changed", () => {
    expect(undoPatch(changed())).toEqual({ value: 450 });
    expect(undoPatch(changed({ value: 450, day: "2026-11-30" }))).toEqual({ day: "2026-12-01" });
    expect(undoPatch(changed({ note: "After the flight", previousNote: "Late" }))).toEqual({ value: 450, note: "Late" });
    // A note the change added goes again: null, which the route takes for none.
    expect(undoPatch(changed({ value: 450, note: "After the flight" }))).toEqual({ note: null });
    expect(undoPatch(changed({ value: 450 }))).toEqual({});
  });

  it("has nothing to do for a change that left the entry as it was", () => {
    expect(undoes(logged())).toBe(true);
    expect(undoes(changed())).toBe(true);
    expect(undoes(changed({ value: 450 }))).toBe(false);
  });

  it("is for an entry that still is as the action left it", () => {
    expect(asLeft(logged(), [entryOf()])).toBe(true);
    // Its note is the person's to add: the number logged is still that number.
    expect(asLeft(logged(), [entryOf({ note: "Typed later" })])).toBe(true);
    expect(asLeft(logged(), [])).toBe(false);
    expect(asLeft(logged(), [entryOf({ id: "e-0000000002" })])).toBe(false);
    expect(asLeft(logged(), [entryOf({ value: 390 })])).toBe(false);
    expect(asLeft(logged(), [entryOf({ day: "2026-11-30" })])).toBe(false);

    expect(asLeft(changed(), [entryOf({ value: 390 })])).toBe(true);
    // Changed again since, by the model or by hand, or put back by Undo: this change is no longer the last.
    expect(asLeft(changed(), [entryOf()])).toBe(false);
    expect(asLeft(changed(), [entryOf({ value: 390, note: "Typed later" })])).toBe(false);
    expect(asLeft(changed({ value: 450, note: "After the flight" }), [entryOf({ note: "After the flight" })])).toBe(true);
  });

  it("is not for money whose currency its person changed since: the same number of dollars is another amount", () => {
    const lunch = { metricId: "k-spending01", metricName: null, metricKind: "spending" } as const;
    const inYuan = entryOf({ metricId: lunch.metricId, value: 3500, currency: "CNY" });
    // Set right on Spending's page, where an amount and its currency change together: 35 yuan became 35 dollars.
    const inDollars = entryOf({ metricId: lunch.metricId, value: 3500, currency: "USD" });
    const loggedLunch = logged({ ...lunch, currency: "CNY", value: 3500 });
    expect(asLeft(loggedLunch, [inYuan])).toBe(true);
    expect(asLeft(loggedLunch, [inDollars])).toBe(false);
    // Putting 40 back would leave 40 dollars, which the entry never was.
    const changedLunch = changed({ ...lunch, currency: "CNY", previous: 4000, value: 3500 });
    expect(asLeft(changedLunch, [inYuan])).toBe(true);
    expect(asLeft(changedLunch, [inDollars])).toBe(false);
  });
});
