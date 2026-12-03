/**
 * Offline, a cold start, and signing out (docs/quantified.md, step 11),
 * with the service worker allowed, against the stand-in (fixtures.ts):
 * Hearth is loaded once, goes offline, is started again from the shell the
 * worker kept and the copy the page kept in IndexedDB, logs a number into
 * the queue, is started again with it still waiting, and once back online
 * the entry is sent and kept once, though the answer to it is lost on the
 * way and it is sent again. Signing out with entries waiting asks first,
 * then forgets them, the kept copy, every cache and the worker, before
 * Cloudflare Access (a stand-in here) signs the person out.
 */
import type { BrowserContext, Page } from "@playwright/test";
import { dayIn, metricOf } from "./numbers-stand-in.ts";
import { PERSONAL_SPACE, expect, test, type FakeApi } from "./fixtures.ts";

test.use({ serviceWorkers: "allow" });

const SLEEP = metricOf("k-sleep001", "sleep", { color: "purple", target: 480 });

/** What this browser keeps of Hearth in IndexedDB: its waiting entries' keys, and whose copy it holds with how many metrics. */
async function onDevice(page: Page): Promise<{ waiting: string[]; kept: { userId: string; metrics: number } | null }> {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((database) => database.name === "hearth")) return { waiting: [], kept: null };
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("hearth");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error("IndexedDB could not be opened."));
    });
    const all = <T>(store: string) =>
      new Promise<T[]>((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result as T[]);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB could not be read."));
      });
    const waiting = await all<{ id: string }>("waiting");
    const [kept] = await all<{ userId: string; metrics: unknown[] }>("kept");
    db.close();
    return { waiting: waiting.map((item) => item.id), kept: kept ? { userId: kept.userId, metrics: kept.metrics.length } : null };
  });
}

/** Loads Today once, online, and waits for the service worker to take the page and for the copy of the session and its metrics. */
async function loadOnce(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Not logged yet" }).getByRole("button", { name: "Log Sleep" })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });
  await expect.poll(async () => (await onDevice(page)).kept).toEqual({ userId: "user-1", metrics: 1 });
}

/** Takes the network away, the stand-in for the server with it: nothing the page sends then reaches anything. */
async function goOffline(page: Page, context: BrowserContext) {
  await context.setOffline(true);
  await page.unroute("**/api/**");
}

/** Gives the network back, and the stand-in with it. */
async function goOnline(page: Page, context: BrowserContext, api: FakeApi) {
  await api.install(page);
  await context.setOffline(false);
}

/** Logs a night's sleep on the sheet, in two taps and a number. */
async function logSleep(page: Page, hours: string) {
  await page.getByRole("button", { name: "Log Sleep" }).click();
  const sheet = page.getByRole("dialog", { name: "Log Sleep" });
  await sheet.getByLabel("Hours").fill(hours);
  await sheet.getByRole("button", { name: "Log", exact: true }).click();
  await expect(sheet).toBeHidden();
}

test("a cold start offline logs, and the entry is kept once back online", async ({ page, api, context }) => {
  api.numbers[PERSONAL_SPACE] = [SLEEP];
  await loadOnce(page);

  // Started again with no network: the shell from the worker, Today from the copy, marked Offline.
  await goOffline(page, context);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByTestId("offline-card")).toContainText("Hearth cannot reach the server");
  const mine = page.getByRole("region", { name: "Your metrics" });
  await expect(mine.getByTestId("tile")).toHaveCount(1);

  // Its person's today, as the server will work it out; a midnight may pass while the test runs.
  const days = [dayIn("UTC")];
  await logSleep(page, "7.5");
  days.push(dayIn("UTC"));
  await expect(page.getByText("Saved on this device. It is sent once Hearth reaches the server.", { exact: true })).toBeVisible();
  const waiting = page.getByTestId("queue-waiting");
  await expect(waiting).toHaveText("Waiting to send: 1 entry is kept on this device.");
  await expect(mine.getByTestId("tile")).toContainText("Waiting to send: 7.5 h");
  expect((await onDevice(page)).waiting).toHaveLength(1);

  // Started again, still offline: the entry waits on the device.
  await page.reload();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(waiting).toHaveText("Waiting to send: 1 entry is kept on this device.");
  await expect(mine.getByTestId("tile")).toContainText("Waiting to send: 7.5 h");
  expect(api.numberChanges).toEqual([]);

  // Back online: the entry is sent and kept, but the answer to it is lost on the way back, so it still waits.
  api.loseEntryAnswers = 1;
  await goOnline(page, context, api);
  await expect.poll(() => api.numberChanges.length).toBe(1);
  await expect(page.getByText("Offline", { exact: true })).toBeHidden();
  await expect(waiting).toHaveText("Waiting to send: 1 entry is kept on this device.");

  // The connection drops and comes back: the device sends it again, with its key, and the server has it once.
  await context.setOffline(true);
  await context.setOffline(false);
  await expect.poll(() => api.numberChanges.length).toBe(2);
  await expect(waiting).toBeHidden();
  const [first, second] = api.numberChanges;
  expect(first).toMatch(new RegExp(`^POST /api/spaces/${PERSONAL_SPACE}/metrics/${SLEEP.id}/entries \\{"key":"[0-9a-f]{32}","day":"\\d{4}-\\d{2}-\\d{2}","value":450\\}$`));
  expect(second).toBe(first);
  const kept = api.entries[SLEEP.id] ?? [];
  expect(kept.map(({ value }) => value)).toEqual([450]);
  expect(days).toContain(kept[0]?.day);
  await expect(page.getByRole("region", { name: "Logged today" }).getByTestId("tile")).toContainText("7.5 h");
  expect((await onDevice(page)).waiting).toEqual([]);
});

test("signing out with entries waiting asks first, then forgets them, the copy, the caches and the worker", async ({ page, api }) => {
  api.numbers[PERSONAL_SPACE] = [SLEEP];
  await loadOnce(page);
  // No answer comes to what is logged: it waits on the device.
  await page.route("**/api/spaces/*/metrics/*/entries", (route) =>
    route.request().method() === "POST" ? route.abort("internetdisconnected") : route.fallback(),
  );
  await logSleep(page, "7.5");
  await logSleep(page, "8");
  await expect(page.getByTestId("queue-waiting")).toHaveText("Waiting to send: 2 entries are kept on this device.");
  expect((await onDevice(page)).waiting).toHaveLength(2);

  // Cloudflare Access's sign-out, on Hearth's own address; a stand-in, so that what is left can be read after.
  await page.route("**/cdn-cgi/access/logout", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Signed out</title><p>Signed out</p>" }),
  );
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  const asked = page.getByRole("dialog", { name: "2 entries have not been sent. Sign out anyway?" });
  await expect(asked).toBeVisible();
  await asked.getByRole("button", { name: "Cancel" }).click();
  await expect(asked).toBeHidden();
  expect((await onDevice(page)).waiting).toHaveLength(2);

  await page.getByRole("button", { name: "Sign out" }).click();
  await asked.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/cdn-cgi\/access\/logout$/);
  expect(await onDevice(page)).toEqual({ waiting: [], kept: null });
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("hearth.")))).toEqual([]);
  // Nothing of what waited reached the server.
  expect(api.entries[SLEEP.id] ?? []).toEqual([]);
});
