/**
 * "Your data" on Me (docs/quantified.md, "Pages", step 12), drawn whole on
 * `/settings` against a stand-in for the server: where the numbers are
 * kept and who can read them; "Download my numbers", the file saved as the
 * server named it, or by the person's own today, and a file that did not
 * come said so; and "Delete all my numbers", sent only once "I understand
 * this cannot be undone" is ticked, its dialog saying what it does not
 * reach, after which the device forgets the person's own logs and the
 * metrics of their Today, and keeps what they logged for a group. In
 * English and in Chinese.
 */
import { NUMBERS_CSV_COLUMNS, type Metric, type RestDay, type Session } from "@hearth/shared";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { saveFile } from "../lib/save-file";
import { ROUTER_OPTIONS } from "../lib/router";
import { ApiRequestError } from "../session/api";
import { Device } from "../session/device";
import { memoryStore, type DeviceStore, type Waiting } from "../session/device-store";
import { wealthKey } from "../wealth/queries";
import { todayKey } from "./queries";

vi.mock("../lib/save-file", () => ({ saveFile: vi.fn() }));

const LIN = "u2";
const SAM = "u1";
const LINS = "space-lin";
const FAMILY = "space-family";

const SLEEP: Metric = {
  id: "k-sleep00001",
  kind: "sleep",
  name: null,
  unit: null,
  daily: "sum",
  better: "higher",
  target: 480,
  targetPer: "day",
  color: "purple",
  model: "log",
  position: 0,
  archivedAt: null,
  createdAt: "2026-11-01T08:00:00.000Z",
  updatedAt: "2026-11-01T08:00:00.000Z",
  currency: null,
  account: null,
  seenBy: "members",
  loggers: "members",
  people: [],
};

const TRIP: RestDay = { id: "r-trip000001", from: "2026-12-24", to: "2027-01-02", metricId: null, reason: "travel", createdAt: "2026-11-01T08:00:00.000Z" };

/** Lin, in Asia/Shanghai, with her own space and Family. */
function linsSession(locale: Session["user"]["locale"] = "en"): Session {
  return {
    user: { id: LIN, email: "lin@example.com", name: "Lin Example", locale, theme: "light", timeZone: "Asia/Shanghai", units: "metric", jin: false, currency: "CNY", leaderboardsHidden: false },
    spaces: [
      { id: LINS, kind: "personal", name: "", role: "owner", assistant: "none", members: [{ id: LIN, name: "Lin Example", role: "owner" }] },
      {
        id: FAMILY,
        kind: "group",
        name: "Family",
        role: "member",
        assistant: "none",
        members: [
          { id: SAM, name: "Sam Example", role: "owner" },
          { id: LIN, name: "Lin Example", role: "member" },
        ],
      },
    ],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "test",
  };
}

const BOM = [0xef, 0xbb, 0xbf];
const HEADER = `${NUMBERS_CSV_COLUMNS.join(",")}\r\n`;
const LINE = `2026-12-01,,,sleep,450,min,,,hand,2026-12-01T23:00:00.000Z,2026-12-01T23:00:00.000Z,e-0000000001,${SLEEP.id}\r\n`;
const FILE = `\uFEFF${HEADER}${LINE}`;

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** How the file is answered: whole and named, whole with no name, refused, or cut short on its way. */
type FileAnswer = "named" | "unnamed" | "refused" | "cut";

/** Answers the session, the person's metrics and rest days, the file of their numbers, and their deletion. */
class Server {
  readonly requests: string[] = [];
  readonly sent: string[] = [];
  /** The Accept header of each request for the file. */
  readonly accepted: (string | null)[] = [];
  file: FileAnswer = "named";
  /** Whether "Delete all my numbers" fails on the server. */
  failDelete = false;
  /** Until it settles, "Delete all my numbers" is not answered. */
  holdDelete: Promise<void> | null = null;
  rest: RestDay[] = [TRIP];

  constructor(readonly session: Session) {}

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? "GET";
    const path = String(input);
    this.requests.push(`${method} ${path}`);
    if (method !== "GET") this.sent.push(`${method} ${path}${init.body ? ` ${String(init.body)}` : ""}`);
    if (path === "/api/session") return json(this.session);
    if (path === "/api/me/model") return json(null);
    if (path === `/api/spaces/${LINS}/metrics`) return json({ metrics: [SLEEP] });
    if (path === "/api/me/rest-days" && method === "GET") return json({ restDays: this.rest });
    if (path === "/api/me/numbers.csv" && method === "GET") {
      this.accepted.push(new Headers(init.headers).get("Accept"));
      return this.answerFile();
    }
    if (path === "/api/me/numbers" && method === "DELETE") {
      if (this.holdDelete) await this.holdDelete;
      if (this.failDelete) return json({ error: { code: "internal", message: "Sample failure" } }, 500);
      this.rest = [];
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: "not_found", message: "No such route." } }, 404);
  };

  private answerFile(): Response {
    const headers: Record<string, string> = { "Content-Type": "text/csv; charset=utf-8" };
    if (this.file === "refused") return json({ error: { code: "internal", message: "Sample failure" } }, 500);
    if (this.file === "named") headers["Content-Disposition"] = 'attachment; filename="hearth-numbers-sample.csv"';
    if (this.file === "cut") {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(FILE.slice(0, 20)));
          controller.error(new TypeError("terminated"));
        },
      });
      return new Response(body, { status: 200, headers });
    }
    return new Response(new TextEncoder().encode(FILE), { status: 200, headers });
  }
}

const devices: Device[] = [];

/**
 * Lin's device, with what it kept: her session with the metrics of her Today, and her logs, two for her own space,
 * one turned down, one for Family, and one of Sam's, who shares it. Nothing it sends arrives: they wait.
 */
async function linsDevice(): Promise<{ device: Device; store: DeviceStore }> {
  const store = memoryStore();
  const log = (userId: string, spaceId: string, key: string, at: number): Waiting => ({
    id: key,
    userId,
    spaceId,
    at,
    send: { kind: "entry", metricId: SLEEP.id, body: { key, day: "2026-12-02", value: 450 } },
  });
  await store.putWaiting(log(LIN, LINS, "key-lin1", 1));
  await store.putWaiting({ ...log(LIN, LINS, "key-lin2", 2), refused: "forbidden" });
  await store.putWaiting(log(LIN, FAMILY, "key-fam1", 3));
  await store.putWaiting(log(SAM, "space-sam", "key-sam1", 4));
  const device = new Device(store, () => Promise.reject(new ApiRequestError("network", 0, "The server could not be reached.")));
  devices.push(device);
  await device.keepSession(linsSession());
  await device.keepMetrics(LIN, [SLEEP]);
  return { device, store };
}

function start(options: { session?: Session; device?: Device; client?: QueryClient } = {}): Server {
  const server = new Server(options.session ?? linsSession());
  vi.stubGlobal("fetch", server.fetch);
  render(
    <MemoryRouter {...ROUTER_OPTIONS} initialEntries={["/settings"]}>
      <App queryClient={options.client ?? new QueryClient()} device={options.device} />
    </MemoryRouter>,
  );
  return server;
}

/** What `saveFile` was given: each file's bytes, and its name. */
const saved = async () =>
  Promise.all(vi.mocked(saveFile).mock.calls.map(async ([file, name]) => [Array.from(new Uint8Array(await file.arrayBuffer())), name] as const));

const bytesOf = (text: string) => Array.from(new TextEncoder().encode(text));

/** The status line of the part of the card a button is in: what came of what that button did is said there, under it. */
function saidBy(button: HTMLElement): HTMLElement {
  const part = button.parentElement;
  if (!part) throw new Error("The button is in no part of the card.");
  return within(part).getByRole("status");
}

/** Opens "Delete all my numbers" from the card: its dialog. */
async function askToDelete(card: HTMLElement, name = "Delete all my numbers", title = "Delete all your numbers?"): Promise<HTMLElement> {
  fireEvent.click(within(card).getByRole("button", { name }));
  return screen.findByRole("dialog", { name: title });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 20:00 UTC on 2 December: 04:00 on 3 December for Lin, in Asia/Shanghai.
  vi.setSystemTime(new Date("2026-12-02T20:00:00.000Z"));
});

afterEach(async () => {
  await act(async () => {});
  cleanup();
  for (const device of devices.splice(0)) device.queue.stop();
  vi.mocked(saveFile).mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Your data on Me", () => {
  it("says where the numbers are kept, and saves the file of the person's own numbers as the server named it", async () => {
    const server = start();
    const card = await screen.findByTestId("your-data");
    expect(within(card).getByRole("heading", { level: 2, name: "Your data" })).toBeTruthy();
    expect(within(card).getByText("Kept on this Hearth server. Whoever runs it can read its database and its backups.")).toBeTruthy();
    expect(within(card).getByText("Everything logged in your own space, as one CSV file.")).toBeTruthy();

    const download = within(card).getByRole("button", { name: "Download my numbers" });
    fireEvent.click(download);
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    // As bytes, with the mark that tells a spreadsheet the file is UTF-8.
    expect(await saved()).toEqual([[[...BOM, ...bytesOf(HEADER + LINE)], "hearth-numbers-sample.csv"]]);
    expect(server.accepted).toEqual(["text/csv"]);
    expect(saidBy(download).textContent).toBe("");
    expect(saidBy(within(card).getByRole("button", { name: "Delete all my numbers" })).textContent).toBe("");
  });

  it("names the file by the person's own today when the server gives it no name", async () => {
    const server = start();
    server.file = "unnamed";
    const card = await screen.findByTestId("your-data");
    fireEvent.click(within(card).getByRole("button", { name: "Download my numbers" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    // 3 December in Asia/Shanghai, while this device, in UTC, is on the 2nd.
    expect((await saved()).map(([, name]) => name)).toEqual(["hearth-numbers-2026-12-03.csv"]);
  });

  it("says when the file could not be downloaded, also when it was cut short on its way, and saves nothing of it", async () => {
    const server = start();
    server.file = "refused";
    const card = await screen.findByTestId("your-data");
    const download = within(card).getByRole("button", { name: "Download my numbers" });
    const remove = within(card).getByRole("button", { name: "Delete all my numbers" });
    const status = saidBy(download);
    fireEvent.click(download);
    await waitFor(() => expect(status.textContent).toBe("Your numbers could not be downloaded. Try again."));
    // Under the download, above the line that parts it from the deletion, whose own line says nothing: it is not the deletion that failed.
    expect(download.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(saidBy(remove).textContent).toBe("");

    server.file = "cut";
    await waitFor(() => expect(download.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(download);
    expect(status.textContent).toBe("");
    await waitFor(() => expect(status.textContent).toBe("Your numbers could not be downloaded. Try again."));
    expect(server.requests.filter((request) => request === "GET /api/me/numbers.csv")).toHaveLength(2);
    expect(saveFile).not.toHaveBeenCalled();

    server.file = "named";
    await waitFor(() => expect(download.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(download);
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(status.textContent).toBe("");
  });

  it("deletes all of the person's numbers only once they ticked that it cannot be undone, and says what it does not reach", async () => {
    const server = start();
    const card = await screen.findByTestId("your-data");
    const remove = within(card).getByRole("button", { name: "Delete all my numbers" });
    const rest = await screen.findByTestId("rest-days");
    await waitFor(() => expect(within(rest).queryAllByRole("listitem")).toHaveLength(1));

    // Cancelled, nothing is sent.
    let dialog = await askToDelete(card);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = await askToDelete(card);
    expect(within(dialog).getByRole("heading", { level: 2, name: "Delete all your numbers?" })).toBeTruthy();
    expect(within(dialog).getByText("Every metric of your own space is deleted, with everything logged in it, and so are your rest days.")).toBeTruthy();
    expect(within(dialog).getByText("It does not reach:")).toBeTruthy();
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "what you logged in a group's Wealth, which stays with the group: delete it there, or as you leave the group",
      "your conversations with your model, which may repeat your numbers: delete them in the chat",
      "what people saw, and what your model's service was sent",
      "the copies this server keeps beside its database for a while, and its backups",
    ]);
    const confirm = within(dialog).getByRole("button", { name: "Delete all my numbers" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.submit(confirm.closest("form") as HTMLFormElement);
    const understood = within(dialog).getByRole("checkbox", { name: "I understand this cannot be undone" });
    fireEvent.click(understood);
    expect(confirm.hasAttribute("disabled")).toBe(false);
    fireEvent.click(understood);
    expect(confirm.hasAttribute("disabled")).toBe(true);
    expect(server.sent).toEqual([]);

    fireEvent.click(understood);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.sent).toEqual(['DELETE /api/me/numbers {"confirm":true}']);
    expect(saidBy(remove).textContent).toBe("All your numbers were deleted.");
    expect(saidBy(within(card).getByRole("button", { name: "Download my numbers" })).textContent).toBe("");
    // Read again: her rest days went with them.
    expect(await within(rest).findByText("No rest days yet.")).toBeTruthy();
  });

  it("then forgets on this device the person's own logs and the metrics of their Today, and what the page read of them, and keeps Family's", async () => {
    const { device, store } = await linsDevice();
    const client = new QueryClient();
    client.setQueryData(todayKey(LINS, "2026-12-03"), { tiles: [SLEEP.id] });
    client.setQueryData([...wealthKey(LINS), "page", "3m"], { netWorth: 1250 });
    client.setQueryData([...wealthKey(FAMILY), "page", "3m"], { netWorth: 9900 });
    start({ device, client });
    const card = await screen.findByTestId("your-data");
    await waitFor(() => expect(device.queue.getState()).toMatchObject({ userId: LIN, live: true, stuck: "network" }));
    expect(device.queue.getState().waiting.map((item) => item.id)).toEqual(["key-lin1", "key-fam1"]);
    expect(device.queue.getState().refused.map((item) => item.id)).toEqual(["key-lin2"]);

    const dialog = await askToDelete(card);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "I understand this cannot be undone" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete all my numbers" }));
    expect(await within(card).findByText("All your numbers were deleted.")).toBeTruthy();

    await waitFor(async () => expect((await store.waiting()).map((item) => item.id).sort()).toEqual(["key-fam1", "key-sam1"]));
    await waitFor(() => expect(device.queue.getState()).toMatchObject({ waiting: [expect.objectContaining({ id: "key-fam1" })], refused: [] }));
    expect((await store.kept())?.metrics).toEqual([]);
    expect((await store.kept())?.userId).toBe(LIN);
    expect(client.getQueryData(todayKey(LINS, "2026-12-03"))).toBeUndefined();
    expect(client.getQueryData([...wealthKey(LINS), "page", "3m"])).toBeUndefined();
    expect(client.getQueryData([...wealthKey(FAMILY), "page", "3m"])).toEqual({ netWorth: 9900 });
  });

  it("keeps everything when the server did not delete them, says so in the dialog, and deletes them once tried again", async () => {
    const { device, store } = await linsDevice();
    const server = start({ device });
    server.failDelete = true;
    const card = await screen.findByTestId("your-data");
    const download = within(card).getByRole("button", { name: "Download my numbers" });
    const remove = within(card).getByRole("button", { name: "Delete all my numbers" });
    await waitFor(() => expect(device.queue.getState().live).toBe(true));
    const dialog = await askToDelete(card);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "I understand this cannot be undone" }));
    const confirm = within(dialog).getByRole("button", { name: "Delete all my numbers" });
    fireEvent.click(confirm);
    expect(await within(dialog).findByText("Your numbers were not deleted. Try again.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Delete all your numbers?" })).toBe(dialog);
    expect((await store.waiting()).map((item) => item.id).sort()).toEqual(["key-fam1", "key-lin1", "key-lin2", "key-sam1"]);
    expect((await store.kept())?.metrics).toEqual([SLEEP]);
    expect([saidBy(download).textContent, saidBy(remove).textContent]).toEqual(["", ""]);

    server.failDelete = false;
    let answer = () => {};
    server.holdDelete = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    fireEvent.click(confirm);
    // While it is sent the button says so, and only that: the word it said before stays in it, hidden, to keep its width.
    expect(await within(dialog).findByRole("button", { name: "Deleting…" })).toBe(confirm);
    expect(confirm.hasAttribute("disabled")).toBe(true);
    answer();
    expect(await within(card).findByText("All your numbers were deleted.")).toBeTruthy();
    expect(saidBy(remove).textContent).toBe("All your numbers were deleted.");
    expect(server.sent).toEqual(['DELETE /api/me/numbers {"confirm":true}', 'DELETE /api/me/numbers {"confirm":true}']);
    await waitFor(async () => expect((await store.waiting()).map((item) => item.id).sort()).toEqual(["key-fam1", "key-sam1"]));
  });

  it("speaks Chinese", async () => {
    start({ session: linsSession("zh") });
    const card = await screen.findByTestId("your-data");
    expect(await within(card).findByRole("heading", { level: 2, name: "你的数据" })).toBeTruthy();
    expect(within(card).getByText("保存在这台 Hearth 服务器上。运行它的人能读到它的数据库和备份。")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "下载我的数据" })).toBeTruthy();
    const dialog = await askToDelete(card, "删除我的所有数据", "删除你的所有数据？");
    expect(within(dialog).getByText("你自己空间里的所有指标都会被删除，连同其中记录的一切，你的休息日也会被删除。")).toBeTruthy();
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(4);
    expect(within(dialog).getByRole("checkbox", { name: "我明白这无法撤销" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "删除我的所有数据" }).hasAttribute("disabled")).toBe(true);
  });
});
