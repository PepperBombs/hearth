/**
 * Today on a phone (docs/quantified.md, step 10), against the stand-in
 * (fixtures.ts): a number logged in two taps and a number, in English and
 * in Chinese, on the person's own today whatever zone the phone is in; a
 * count of one's own added to with a tap and taken back with Undo; a first
 * visit's "Start tracking"; a tile's way to its metric's page, where an
 * entry is changed and another deleted; and rest days on Me. Lin does the
 * two taps on the real server in real-server.spec.ts.
 */
import { addDays, dayIn, entryOf, metricOf } from "./numbers-stand-in.ts";
import { PERSONAL_SPACE, PHONE, emptySession, expect, expectNothingPastTheEdge, test } from "./fixtures.ts";

test.use(PHONE);

test.describe("on a phone in another zone than the person's days", () => {
  // The phone is in Pago Pago (UTC−11) and the person's days follow Kiritimati (UTC+14): 25 hours apart, so
  // their dates differ at every hour, and a number logged on the phone's day could not pass for the person's.
  const ZONE = "Pacific/Kiritimati";
  test.use({ timezoneId: "Pacific/Pago_Pago" });

  test("a number is logged in two taps and a number, in English and in Chinese, on the person's own today", async ({ page, api }) => {
    api.setSession(emptySession({ timeZone: ZONE }));
    api.numbers[PERSONAL_SPACE] = [
      metricOf("k-weight01", "weight", { color: "blue" }),
      metricOf("k-sleep001", "sleep", { color: "purple", position: 1, target: 480 }),
    ];
    // Their today, as the server works it out; their midnight may pass while the test runs.
    const days = [dayIn(ZONE)];

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    const notLogged = page.getByRole("region", { name: "Not logged yet" });
    await expect(notLogged.getByTestId("tile")).toHaveCount(2);

    // Tap one: the tile, which opens its sheet with the field focused in the tap itself, for the decimal keypad.
    await notLogged.getByRole("button", { name: "Log Weight" }).tap();
    const sheet = page.getByRole("dialog", { name: "Log Weight" });
    const kilograms = sheet.getByLabel("Kilograms");
    await expect(kilograms).toBeFocused();
    await expect(kilograms).toHaveAttribute("inputmode", "decimal");
    await page.keyboard.type("70.5");
    // Tap two: Log.
    await sheet.getByRole("button", { name: "Log", exact: true }).tap();
    await expect(sheet).toBeHidden();
    await expect(page.getByText("Logged.", { exact: true })).toBeVisible();
    const logged = page.getByRole("region", { name: "Logged today" });
    await expect(logged.getByTestId("tile")).toContainText("70.5 kg");
    await expect(notLogged.getByTestId("tile")).toHaveCount(1);
    days.push(dayIn(ZONE));
    const [weight] = api.entries["k-weight01"] ?? [];
    expect(weight?.value).toBe(70.5);
    expect(days).toContain(weight?.day);
    expect(weight?.day).not.toBe(dayIn("Pacific/Pago_Pago"));

    // In Chinese: Sleep, typed in hours and kept in minutes.
    api.setSession(emptySession({ timeZone: ZONE, locale: "zh" }));
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "今天" })).toBeVisible();
    await page.getByRole("region", { name: "还没记录" }).getByRole("button", { name: "记录睡眠" }).tap();
    const zhSheet = page.getByRole("dialog", { name: "记录睡眠" });
    await expect(zhSheet.getByLabel("小时")).toBeFocused();
    await page.keyboard.type("7.5");
    await zhSheet.getByRole("button", { name: "记录", exact: true }).tap();
    await expect(zhSheet).toBeHidden();
    await expect(page.getByText("已记录。", { exact: true })).toBeVisible();
    const zhLogged = page.getByRole("region", { name: "今天已记录" });
    await expect(zhLogged.getByTestId("tile")).toHaveCount(2);
    await expect(zhLogged.getByTestId("tile").filter({ hasText: "睡眠" })).toContainText("7.5 小时");
    await expect(zhLogged.getByTestId("tile").filter({ hasText: "体重" })).toContainText("70.5 千克");
    await expect(page.getByRole("region", { name: "还没记录" })).toHaveCount(0);
    days.push(dayIn(ZONE));
    const [sleep] = api.entries["k-sleep001"] ?? [];
    expect(sleep?.value).toBe(450);
    expect(days).toContain(sleep?.day);
    expect(sleep?.day).not.toBe(dayIn("Pacific/Pago_Pago"));
    await expectNothingPastTheEdge(page);
  });
});

test("a count of one's own adds one with a tap, and Undo takes back the one added last", async ({ page, api }) => {
  api.numbers[PERSONAL_SPACE] = [metricOf("k-water001", "own", { name: "Water", unit: "cups", daily: "sum", better: "higher", target: 8, color: "teal" })];
  await page.goto("/");
  const addOne = page.getByRole("button", { name: "Add 1 to Water" });
  const tile = page.getByTestId("tile");

  await addOne.tap();
  await expect(page.getByText("Added 1 to Water.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Logged today" }).getByTestId("tile")).toHaveText(/^Water1 cups/);
  await addOne.tap();
  await expect(tile).toHaveText(/^Water2 cups/);

  await page.getByRole("button", { name: "Undo adding 1 to Water" }).tap();
  await expect(page.getByText("Taken back.", { exact: true })).toBeVisible();
  await expect(tile).toHaveText(/^Water1 cups/);
  await expect(page.getByRole("button", { name: "Undo adding 1 to Water" })).toHaveCount(0);
  // Two entries of one, the second deleted.
  expect(api.entries["k-water001"]?.map(({ value }) => value)).toEqual([1]);
  expect(api.numberChanges.map((change) => change.split(" ")[0])).toEqual(["POST", "POST", "DELETE"]);
});

test("a first visit offers what to track, and a tap starts it", async ({ page, api }) => {
  await page.goto("/");
  const start = page.getByTestId("start-card");
  await expect(start.getByRole("heading", { name: "Start tracking" })).toBeVisible();
  await expect(page.getByTestId("tile")).toHaveCount(0);

  await start.getByRole("button", { name: "Steps", exact: true }).tap();
  await expect(page.getByText("Added Steps.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Not logged yet" }).getByRole("button", { name: "Log Steps" })).toBeVisible();
  // The card stays for the rest of the visit, for the next pick, with Steps marked as tracked.
  await expect(start.getByRole("button", { name: "Steps", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(api.numberChanges).toEqual([`POST /api/spaces/${PERSONAL_SPACE}/metrics {"kind":"steps"}`]);

  // The next visit has the tile and no longer the card.
  await page.reload();
  await expect(page.getByRole("button", { name: "Log Steps" })).toBeVisible();
  await expect(start).toHaveCount(0);
});

test("a tile leads to its metric's page, where an entry is changed and another deleted, and Today follows", async ({ page, api }) => {
  const today = dayIn("UTC");
  api.numbers[PERSONAL_SPACE] = [metricOf("k-weight01", "weight")];
  api.entries["k-weight01"] = [entryOf("e-weight02", "k-weight01", today, 70.5, "user-1"), entryOf("e-weight01", "k-weight01", addDays(today, -1), 71.2, "user-1")];
  await page.goto("/");
  await page.getByRole("link", { name: "Open Weight" }).tap();
  await expect(page).toHaveURL(new RegExp(`/trends/${PERSONAL_SPACE}/k-weight01$`));
  await expect(page.getByRole("heading", { level: 1, name: "Weight" })).toBeVisible();
  const entries = page.getByTestId("metric-entries");
  const rows = entries.locator("[data-entry]");
  await expect(rows).toHaveCount(2);

  // Change: the dialog starts at what the entry holds, and only what changed is sent.
  await rows.filter({ hasText: "70.5 kg" }).getByRole("button", { name: /^Change the entry of / }).tap();
  const dialog = page.getByRole("dialog", { name: "Change the entry" });
  await expect(dialog.getByLabel("Kilograms")).toHaveValue("70.5");
  await dialog.getByLabel("Kilograms").fill("70.3");
  await dialog.getByRole("button", { name: "Save changes" }).tap();
  await expect(dialog).toBeHidden();
  await expect(entries.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(rows.filter({ hasText: "70.3 kg" })).toHaveCount(1);
  expect(api.numberChanges).toEqual([`PATCH /api/spaces/${PERSONAL_SPACE}/entries/e-weight02 {"value":70.3}`]);

  // Delete, at once.
  await rows.filter({ hasText: "71.2 kg" }).getByRole("button", { name: /^Delete the entry of / }).tap();
  await expect(entries.getByText("Deleted.", { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(1);
  expect(api.entries["k-weight01"]?.map(({ id, value }) => [id, value])).toEqual([["e-weight02", 70.3]]);

  // Back on Today, the tile has the changed value.
  await page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name: "Home" }).tap();
  await expect(page.getByRole("region", { name: "Logged today" }).getByTestId("tile")).toContainText("70.3 kg");
});

test("Me adds rest days for one metric and takes them away", async ({ page, api }) => {
  const today = dayIn("UTC");
  api.numbers[PERSONAL_SPACE] = [metricOf("k-steps001", "steps", { target: 8000 })];
  await page.goto("/settings");
  const card = page.getByTestId("rest-days");
  await expect(card.getByText("No rest days yet.", { exact: true })).toBeVisible();

  await card.getByLabel("First day", { exact: true }).fill(today);
  await card.getByLabel("Last day", { exact: true }).fill(addDays(today, 2));
  await card.getByLabel("For", { exact: true }).selectOption({ label: "Steps" });
  await card.getByLabel("Reason", { exact: true }).selectOption({ label: "Ill" });
  await card.getByRole("button", { name: "Add rest days" }).tap();
  await expect(card.getByText("Rest days added.", { exact: true })).toBeVisible();
  const runs = card.locator("li[data-rest]");
  await expect(runs).toHaveCount(1);
  await expect(runs).toContainText("Steps · Ill");
  expect(api.restDays.map(({ from, to, metricId, reason }) => [from, to, metricId, reason])).toEqual([[today, addDays(today, 2), "k-steps001", "ill"]]);

  await runs.getByRole("button", { name: /^Remove the rest days / }).tap();
  await expect(card.getByText("Rest days removed.", { exact: true })).toBeVisible();
  await expect(runs).toHaveCount(0);
  expect(api.restDays).toEqual([]);
});
