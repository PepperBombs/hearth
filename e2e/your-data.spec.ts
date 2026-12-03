/**
 * "Your data" on Me (docs/quantified.md, step 12), against the stand-in
 * (fixtures.ts): "Download my numbers" saves the file of the person's own
 * numbers in the browser byte for byte as it was sent, named by their
 * today; and on a phone, "Delete all my numbers", sent only once "I
 * understand this cannot be undone" is ticked, and saying so while it is
 * sent with neither it nor Cancel beside it moving, after which their rest
 * days are gone, Today is a first visit's, and what waited on the device to be
 * sent for their own space is forgotten, with the metrics of their Today
 * that the device kept, so that nothing brings a number back. In Chinese,
 * the card and its dialog fit the phone's screen, and Cancel deletes
 * nothing. The server's own tests (src/numbers/your-data.test.ts) try what
 * the routes do to the database.
 */
import { readFile } from "node:fs/promises";
import { NUMBERS_CSV_COLUMNS, numbersCsvName, type RestDay } from "../packages/shared/src/index.ts";
import { addDays, dayIn, entryOf, metricOf, numbersFileOf } from "./numbers-stand-in.ts";
import { PERSONAL_SPACE, PHONE, emptySession, expect, expectNothingPastTheEdge, onDevice, test } from "./fixtures.ts";

const SLEEP = metricOf("k-sleep001", "sleep", { color: "purple", target: 480 });

/** What the dialog says "Delete all my numbers" does not reach, in its order. */
const NOT_REACHED = [
  "what you logged in a group's Wealth, which stays with the group: delete it there, or as you leave the group",
  "your conversations with your model, which may repeat your numbers: delete them in the chat",
  "what people saw, and what your model's service was sent",
  "the copies this server keeps beside its database for a while, and its backups",
];

test("Download my numbers saves the file of the person's own numbers as it was sent, named by their today", async ({ page, api }) => {
  const sample = api.giveSampleNumbers();
  await page.goto("/settings");
  const card = page.getByTestId("your-data");
  await expect(card.getByRole("heading", { level: 2, name: "Your data" })).toBeVisible();
  await expect(card.getByText("Kept on this Hearth server. Whoever runs it can read its database and its backups.", { exact: true })).toBeVisible();

  // Named by the person's today, as the server works it out; a midnight may pass while the test runs.
  const days = [dayIn("UTC")];
  const saving = page.waitForEvent("download");
  await card.getByRole("button", { name: "Download my numbers" }).click();
  const download = await saving;
  days.push(dayIn("UTC"));
  expect(days.map((day) => numbersCsvName(day))).toContain(download.suggestedFilename());

  // Byte for byte: the mark that tells a spreadsheet the file is UTF-8, the line of columns, and every entry.
  const file = await readFile(await download.path());
  expect([...file.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(file.toString("utf8")).toBe(numbersFileOf(sample.metrics, sample.entries));
  const lines = file.toString("utf8").split("\r\n");
  expect(lines[0]).toBe(`\uFEFF${NUMBERS_CSV_COLUMNS.join(",")}`);
  expect(lines).toHaveLength(Object.values(sample.entries).flat().length + 2);
  expect(lines.at(-1)).toBe("");
  // Nothing said under either button, the download's or the deletion's.
  await expect(card.getByRole("status")).toHaveText(["", ""]);
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("Delete all my numbers, once it is ticked that it cannot be undone, deletes them, and the device forgets what waited to be sent", async ({ page, api }) => {
    const today = dayIn("UTC");
    api.numbers[PERSONAL_SPACE] = [SLEEP];
    api.entries[SLEEP.id] = [entryOf("e-sleep00001", SLEEP.id, addDays(today, -1), 450, "user-1")];
    const trip: RestDay = { id: "r-trip000001", from: addDays(today, 20), to: addDays(today, 27), metricId: null, reason: "travel", createdAt: `${today}T08:00:00.000Z` };
    api.restDays = [trip];
    await page.goto("/");
    const notLogged = page.getByRole("region", { name: "Not logged yet" });
    await expect(notLogged.getByRole("button", { name: "Log Sleep" })).toBeVisible();
    await expect.poll(async () => (await onDevice(page)).kept).toEqual({ userId: "user-1", metrics: 1 });

    // No answer comes to what is logged now: it waits on the device.
    await page.route("**/api/spaces/*/metrics/*/entries", (route) =>
      route.request().method() === "POST" ? route.abort("internetdisconnected") : route.fallback(),
    );
    await notLogged.getByRole("button", { name: "Log Sleep" }).tap();
    const sheet = page.getByRole("dialog", { name: "Log Sleep" });
    await expect(sheet.getByLabel("Hours")).toBeFocused();
    await page.keyboard.type("7.5");
    await sheet.getByRole("button", { name: "Log", exact: true }).tap();
    await expect(sheet).toBeHidden();
    const waiting = page.getByTestId("queue-waiting");
    await expect(waiting).toHaveText("Waiting to send: 1 entry is kept on this device.");
    expect((await onDevice(page)).waiting).toHaveLength(1);

    await page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name: "Me", exact: true }).tap();
    const card = page.getByTestId("your-data");
    const rest = page.getByTestId("rest-days");
    await expect(rest.locator("li[data-rest]")).toHaveCount(1);
    await card.getByRole("button", { name: "Delete all my numbers" }).tap();
    const dialog = page.getByRole("dialog", { name: "Delete all your numbers?" });
    await expect(dialog.getByText("Every metric of your own space is deleted, with everything logged in it, and so are your rest days.", { exact: true })).toBeVisible();
    await expect(dialog.getByText("It does not reach:", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveText(NOT_REACHED);
    const confirm = dialog.getByRole("button", { name: "Delete all my numbers" });
    await expect(confirm).toBeDisabled();
    await expectNothingPastTheEdge(page);

    await dialog.getByRole("checkbox", { name: "I understand this cannot be undone" }).tap();
    await expect(confirm).toBeEnabled();
    // While it is sent, the button says so, and neither it nor Cancel beside it moves under the finger that pressed it.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/api/me/numbers", async (route) => {
      if (route.request().method() === "DELETE") await answered;
      await route.fallback();
    });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const boxes = [await cancel.boundingBox(), await confirm.boundingBox()];
    await confirm.tap();
    const deleting = dialog.getByRole("button", { name: "Deleting…" });
    await expect(deleting).toBeDisabled();
    await expect(deleting).toHaveAccessibleName("Deleting…");
    expect([await cancel.boundingBox(), await deleting.boundingBox()]).toEqual(boxes);
    answer();
    await expect(dialog).toBeHidden();
    await page.unroute("**/api/me/numbers");
    await expect(card.getByText("All your numbers were deleted.", { exact: true })).toBeVisible();
    expect(api.numberChanges).toEqual(['DELETE /api/me/numbers {"confirm":true}']);
    expect(api.numbers[PERSONAL_SPACE]).toBeUndefined();
    expect(api.entries[SLEEP.id]).toBeUndefined();
    // Read again: the rest days went with them. On the device, the entry that waited for the person's own space is
    // forgotten, and the copy a start offline draws keeps their session with no metric.
    await expect(rest.getByText("No rest days yet.", { exact: true })).toBeVisible();
    await expect(waiting).toBeHidden();
    await expect.poll(() => onDevice(page)).toEqual({ waiting: [], kept: { userId: "user-1", metrics: 0 } });

    // Answers come again, and Hearth starts afresh: a first visit's Today, with nothing sent and nothing turned down.
    await page.unroute("**/api/spaces/*/metrics/*/entries");
    await page.goto("/");
    await expect(page.getByTestId("start-card").getByRole("heading", { name: "Start tracking" })).toBeVisible();
    await expect(page.getByTestId("tile")).toHaveCount(0);
    await expect(page.getByTestId("queue-refused")).toHaveCount(0);
    expect(api.numberChanges).toEqual(['DELETE /api/me/numbers {"confirm":true}']);
  });

  test("in Chinese, the card and its dialog fit the screen, and Cancel deletes nothing", async ({ page, api }) => {
    api.setSession(emptySession({ locale: "zh" }));
    api.numbers[PERSONAL_SPACE] = [SLEEP];
    await page.goto("/settings");
    const card = page.getByTestId("your-data");
    await expect(card.getByRole("heading", { level: 2, name: "你的数据" })).toBeVisible();
    await expect(card.getByText("保存在这台 Hearth 服务器上。运行它的人能读到它的数据库和备份。", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "下载我的数据" })).toBeVisible();
    await expectNothingPastTheEdge(page);

    await card.getByRole("button", { name: "删除我的所有数据" }).tap();
    const dialog = page.getByRole("dialog", { name: "删除你的所有数据？" });
    await expect(dialog.getByText("你自己空间里的所有指标都会被删除，连同其中记录的一切，你的休息日也会被删除。", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveCount(NOT_REACHED.length);
    await expect(dialog.getByRole("checkbox", { name: "我明白这无法撤销" })).not.toBeChecked();
    await expect(dialog.getByRole("button", { name: "删除我的所有数据" })).toBeDisabled();
    await expectNothingPastTheEdge(page);

    await dialog.getByRole("button", { name: "取消" }).tap();
    await expect(dialog).toBeHidden();
    expect(api.numberChanges).toEqual([]);
    expect(api.numbers[PERSONAL_SPACE]).toEqual([SLEEP]);
  });
});
