/**
 * The sheet of every kind but money's (docs/quantified.md, "Logging in
 * seconds", step 9). Opened by a tap, its field is focused inside the tap's
 * own handler, as iOS needs to raise its keypad, on a decimal keypad, the
 * last value in it selected, in the person's own units. "Same as yesterday"
 * logs yesterday's value for today in one tap, "Yesterday" moves the day,
 * sleep's today is "Last night", and a mood is five faces, a tap each.
 * What is typed is read in the person's units and sent in the stored unit;
 * what cannot be kept is refused before it is sent; a log whose connection
 * dropped is kept on the device, and sent again with its key. In English
 * and in Chinese. The server is a stand-in that records what was sent.
 */
import type { Entry, Metric, Session, User } from "@hearth/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Device, DeviceContext } from "../session/device";
import { memoryStore } from "../session/device-store";
import { PreferencesProvider, usePreferences } from "../session/preferences";
import { SessionContext } from "../session/session";
import { Dialog } from "../ui";
import { NumberSheet, numberSheetLabel, openSheet, type NumberMetric } from "./sheet";

const SPACE = "space-lin";
const TODAY = "2026-12-03";
const LIN = { id: "u2", name: "Lin Example", role: "owner" as const };

function metricOf(kind: NumberMetric["kind"], rest: Partial<Metric> = {}): NumberMetric {
  const metric: Metric = {
    id: `k-${kind.replaceAll("_", "")}`.slice(0, 12),
    kind,
    name: null,
    unit: null,
    daily: "sum",
    better: "higher",
    target: null,
    targetPer: "day",
    color: "blue",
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
    ...rest,
  };
  return { ...metric, kind };
}

/** Stands in for the server: keeps what was sent; drops a connection when asked to. */
class Server {
  readonly sent: Array<{ path: string; body: { key: string; day: string; value: number } }> = [];
  drop = 0;

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const path = String(input);
    if (init.method !== "POST") return new Response(JSON.stringify({ error: { code: "not_found", message: "Sample failure" } }), { status: 404 });
    const body = JSON.parse(String(init.body)) as { key: string; day: string; value: number };
    this.sent.push({ path, body });
    if (this.drop > 0) {
      this.drop -= 1;
      throw new TypeError("Failed to fetch");
    }
    const entry: Entry = {
      id: `e-${String(this.sent.length).padStart(10, "0")}`,
      metricId: path.split("/")[5] ?? "",
      day: body.day,
      at: null,
      value: body.value,
      currency: null,
      tag: null,
      note: null,
      source: "hand",
      createdBy: LIN.id,
      createdAt: "2026-12-03T08:00:00.000Z",
      updatedAt: "2026-12-03T08:00:00.000Z",
    };
    return new Response(JSON.stringify(entry), { status: 201, headers: { "Content-Type": "application/json" } });
  };

  /** What was sent, as "path day value". */
  logs(): string[] {
    return this.sent.map(({ path, body }) => `${path} ${body.day} ${body.value}`);
  }
}

type Setup = {
  metric: NumberMetric;
  last?: number | null;
  yesterday?: number | null;
  locale?: "en" | "zh";
  person?: Partial<Pick<User, "units" | "jin">>;
};

/** A page with a tile's button that opens the sheet, as Today's tiles will (step 10). */
function Page({ metric, last, yesterday, onLogged }: { metric: NumberMetric; last: number | null; yesterday: number | null; onLogged: (message: string) => void }) {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => openSheet(() => setOpen(true))}>
        Tile
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} label={numberSheetLabel(metric, t)}>
        <NumberSheet
          space={{ id: SPACE, kind: "personal", name: "", role: "owner", assistant: "none", members: [LIN] }}
          metric={metric}
          today={TODAY}
          last={last}
          yesterday={yesterday}
          onClose={() => setOpen(false)}
          onLogged={onLogged}
        />
      </Dialog>
    </>
  );
}

function start({ metric, last = null, yesterday = null, locale = "en", person = {} }: Setup) {
  const server = new Server();
  vi.stubGlobal("fetch", server.fetch);
  window.localStorage.setItem("hearth.locale", locale);
  const session: Session = {
    user: { id: LIN.id, email: "lin@example.com", name: LIN.name, locale, theme: "light", timeZone: "UTC", units: "metric", jin: false, currency: null, leaderboardsHidden: false, ...person },
    spaces: [{ id: SPACE, kind: "personal", name: "", role: "owner", assistant: "none", members: [LIN] }],
    canCreateGroups: false,
    canInvitePeople: false,
    version: "test",
  };
  const logged: string[] = [];
  const client = new QueryClient();
  // The device's queue, which logs go through, sending Lin's as the server answered her session.
  const device = new Device(memoryStore());
  void device.queue.show(LIN.id, true);
  const page = (values: { last: number | null; yesterday: number | null }) => (
    <QueryClientProvider client={client}>
      <DeviceContext value={device}>
        <PreferencesProvider>
          <SessionContext value={session}>
            <Page metric={metric} {...values} onLogged={(message) => logged.push(message)} />
          </SessionContext>
        </PreferencesProvider>
      </DeviceContext>
    </QueryClientProvider>
  );
  const { rerender } = render(page({ last, yesterday }));
  /** The page reads the values again, as it does when it is focused or something was logged, the sheet open or not. */
  const update = (values: { last: number | null; yesterday: number | null }) => rerender(page(values));
  return { server, logged, update, device };
}

/**
 * Taps the tile as a browser does, outside React's test scheduling, and
 * says what had the focus, and what of it was selected, the moment the tap's
 * handler returned: before any microtask, timer or later effect could move it.
 */
function tapTile(): { focused: Element | null; selected: string | null } {
  const tile = screen.getByRole("button", { name: "Tile" });
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const before = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    tile.click();
    const focused = document.activeElement;
    const selected = focused instanceof HTMLInputElement ? focused.value.slice(focused.selectionStart ?? 0, focused.selectionEnd ?? 0) : null;
    return { focused, selected };
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = before;
  }
}

const sheet = (name: string) => screen.getByRole("dialog", { name });
const entries = `/api/spaces/${SPACE}/metrics`;

afterEach(async () => {
  // Whatever the tap left scheduled runs before the next test.
  await act(async () => {});
  cleanup();
  vi.unstubAllGlobals();
});

describe("the number sheet", () => {
  it("is focused inside the tap's own handler, on a decimal keypad, the last value selected in hours", async () => {
    const { server, logged } = start({ metric: metricOf("sleep"), last: 450, yesterday: 420 });
    const { focused, selected } = tapTile();
    const form = sheet("Log Sleep");
    const field = within(form).getByLabelText("Hours") as HTMLInputElement;
    expect(focused).toBe(field);
    expect(selected).toBe("7.5");
    expect(field.value).toBe("7.5");
    expect(field.inputMode).toBe("decimal");
    expect(within(form).getByRole("heading", { name: "Sleep" })).toBeTruthy();
    expect(within(form).getByTestId("sheet-day").textContent).toBe("Last night Dec 3, 2026");

    // Typed over the selection, in hours; kept in minutes, for today.
    fireEvent.change(field, { target: { value: "8" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-sleep/entries ${TODAY} 480`]);
    expect(logged).toEqual(["Logged."]);
  });

  it("logs yesterday's value for today in one tap, and the night before last on its chip", async () => {
    const { server } = start({ metric: metricOf("sleep"), last: 450, yesterday: 420 });
    tapTile();
    fireEvent.click(within(sheet("Log Sleep")).getByRole("button", { name: "Same as yesterday (7 h)" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-sleep/entries ${TODAY} 420`]);

    // Again, for a night missed: the chip moves the day, gives the field its focus back, and hides "Same as yesterday".
    tapTile();
    const form = sheet("Log Sleep");
    // The field says which day it is for, as the line under the title does.
    const field = within(form).getByRole("textbox", { name: "Hours", description: "Last night Dec 3, 2026" });
    const night = within(form).getByRole("button", { name: "The night before last" });
    expect(night.getAttribute("aria-pressed")).toBe("false");
    // A tap or a key gives the chip the focus first.
    night.focus();
    fireEvent.click(night);
    expect(night.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(field);
    expect(within(form).getByRole("textbox", { name: "Hours", description: "The night before last Dec 2, 2026" })).toBe(field);
    expect(within(form).getByTestId("sheet-day").textContent).toBe("The night before last Dec 2, 2026");
    expect(within(form).queryByRole("button", { name: /Same as yesterday/ })).toBeNull();
    // Left as it was, the last value is sent exactly as it was kept.
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()[1]).toBe(`${entries}/k-sleep/entries 2026-12-02 450`);
  });

  it("makes each chip as tall a touch target on a phone as its buttons, since one tap on a chip logs", () => {
    start({ metric: metricOf("steps"), last: 8432, yesterday: 12345 });
    tapTile();
    const form = sheet("Log Steps");
    // Nothing is laid out here: what a phone draws is what the classes say below the `md` width.
    const classes = (name: string) => within(form).getByRole("button", { name }).className.split(/\s+/);
    expect(classes("Log")).toContain("max-md:h-11");
    for (const chip of ["Same as yesterday (12,345 steps)", "Yesterday"]) {
      // 44px at the least, as the button is, and taller where its words wrap on a narrow phone: no fixed height they spill out of.
      expect(classes(chip)).toContain("max-md:min-h-11");
      expect(classes(chip).filter((token) => /^(max-md:)?h-\d+$/.test(token))).toEqual([]);
    }
  });

  it("logs the value it shows when left as it is, though the page read a newer one while it was open", async () => {
    const { server, update } = start({ metric: metricOf("sleep"), last: 450, yesterday: 420 });
    tapTile();
    const form = sheet("Log Sleep");
    // 8 h was logged on another device and the page read it again: the field still says 7.5 h, and 7.5 h is logged.
    update({ last: 480, yesterday: 420 });
    expect((within(form).getByLabelText("Hours") as HTMLInputElement).value).toBe("7.5");
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-sleep/entries ${TODAY} 450`]);
  });

  it("says the same in Chinese", async () => {
    const { server, logged } = start({ metric: metricOf("sleep"), last: 450, yesterday: 420, locale: "zh" });
    const { selected } = tapTile();
    expect(selected).toBe("7.5");
    const form = sheet("记录睡眠");
    expect(within(form).getByLabelText("小时")).toBeTruthy();
    expect(within(form).getByTestId("sheet-day").textContent).toBe("昨晚 2026年12月3日");
    expect(within(form).getByRole("textbox", { name: "小时", description: "昨晚 2026年12月3日" })).toBeTruthy();
    expect(within(form).getByRole("button", { name: "前晚" })).toBeTruthy();
    expect(within(form).getByRole("button", { name: "取消" })).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "和昨天一样（7 小时）" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-sleep/entries ${TODAY} 420`]);
    expect(logged).toEqual(["已记录。"]);
  });

  it("calls a day by its name for every other kind, and offers no yesterday it does not have", async () => {
    start({ metric: metricOf("steps"), last: 8000, yesterday: null });
    const { focused, selected } = tapTile();
    const form = sheet("Log Steps");
    // The field is named by its unit, which for steps is the metric's name too.
    expect(focused).toBe(within(form).getByLabelText("Steps", { selector: "input" }));
    expect(selected).toBe("8000");
    expect(within(form).getByTestId("sheet-day").textContent).toBe("Today Dec 3, 2026");
    expect(within(form).queryByRole("button", { name: /Same as yesterday/ })).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Yesterday" }));
    expect(within(form).getByTestId("sheet-day").textContent).toBe("Yesterday Dec 2, 2026");
  });

  it("starts empty with nothing logged yet, and names a metric of one's own by its own words", async () => {
    start({ metric: metricOf("own", { name: "Pages read", unit: "pages" }), yesterday: 12 });
    const { focused } = tapTile();
    const form = sheet("Log Pages read");
    const field = within(form).getByLabelText("pages") as HTMLInputElement;
    expect(focused).toBe(field);
    expect(field.value).toBe("");
    expect(within(form).getByRole("button", { name: "Same as yesterday (12 pages)" })).toBeTruthy();
  });

  it("logs a value of one's own exactly as typed, up to the largest an entry may hold", async () => {
    const { server } = start({ metric: metricOf("own", { name: "Village fund", unit: "VND" }) });
    for (const typed of ["614178782117", "999,999,999,999", "−999999999999"]) {
      tapTile();
      const form = sheet("Log Village fund");
      fireEvent.change(within(form).getByLabelText("VND"), { target: { value: typed } });
      fireEvent.click(within(form).getByRole("button", { name: "Log" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(server.logs()).toEqual([
      `${entries}/k-own/entries ${TODAY} 614178782117`,
      `${entries}/k-own/entries ${TODAY} 999999999999`,
      `${entries}/k-own/entries ${TODAY} -999999999999`,
    ]);
  });
});

describe("the person's units", () => {
  it("shows weight in pounds and sends kilograms, the last value unchanged as it was kept", async () => {
    const { server } = start({ metric: metricOf("weight", { daily: "last", better: "neither" }), last: 70, yesterday: 70.4, person: { units: "us" } });
    const { selected } = tapTile();
    expect(selected).toBe("154.3");
    const form = sheet("Log Weight");
    expect(within(form).getByLabelText("Pounds")).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Same as yesterday (155.2 lb)" })).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    tapTile();
    fireEvent.change(within(sheet("Log Weight")).getByLabelText("Pounds"), { target: { value: "160" } });
    fireEvent.click(within(sheet("Log Weight")).getByRole("button", { name: "Log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-weight/entries ${TODAY} 70`, `${entries}/k-weight/entries ${TODAY} 72.574779`]);
  });

  it("shows weight in jin for whoever weighs in jin, in Chinese", async () => {
    const { server } = start({ metric: metricOf("weight", { daily: "last", better: "neither" }), last: 70, yesterday: 69.5, locale: "zh", person: { jin: true } });
    const { selected } = tapTile();
    expect(selected).toBe("140");
    const form = sheet("记录体重");
    expect(within(form).getByTestId("sheet-day").textContent).toBe("今天 2026年12月3日");
    fireEvent.change(within(form).getByLabelText("斤"), { target: { value: "１３９．５" } });
    fireEvent.click(within(form).getByRole("button", { name: "记录" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-weight/entries ${TODAY} 69.75`]);
  });
});

describe("what cannot be kept", () => {
  it("is refused before it is sent, the field focused again, in both languages", async () => {
    const { server } = start({ metric: metricOf("steps"), last: 8000 });
    tapTile();
    const form = sheet("Log Steps");
    const field = within(form).getByLabelText("Steps", { selector: "input" });
    const log = within(form).getByRole("button", { name: "Log" });
    for (const [typed, problem] of [
      ["7.5", "Enter a whole number."],
      ["many", "Enter a number."],
      ["-5", "Enter a number."],
      ["250000", "Enter a number from 0 to 200,000."],
    ] as const) {
      fireEvent.change(field, { target: { value: typed } });
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.click(log);
      expect(within(form).getByRole("status").textContent).toBe(problem);
      expect(document.activeElement).toBe(field);
      expect(field.getAttribute("aria-invalid")).toBe("true");
    }
    expect(server.sent).toEqual([]);
    cleanup();

    start({ metric: metricOf("sleep"), last: 450, locale: "zh" });
    tapTile();
    const zh = sheet("记录睡眠");
    for (const [typed, problem] of [
      ["25", "请输入 0 到 24 之间的数字。"],
      ["很多", "请输入数字。"],
    ] as const) {
      fireEvent.change(within(zh).getByLabelText("小时"), { target: { value: typed } });
      fireEvent.click(within(zh).getByRole("button", { name: "记录" }));
      expect(within(zh).getByRole("status").textContent).toBe(problem);
    }
  });

  it("names the bounds in the person's units rounded inward, so that each is one the sheet takes", async () => {
    // 2 kg is 4.409 lb and 400 kg 881.85 lb: 4.4 lb would be refused, and 881.9 lb too.
    const { server } = start({ metric: metricOf("weight", { daily: "last", better: "neither" }), last: 70, person: { units: "us" } });
    tapTile();
    const form = sheet("Log Weight");
    const field = within(form).getByLabelText("Pounds");
    fireEvent.change(field, { target: { value: "4.4" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(within(form).getByRole("status").textContent).toBe("Enter a number from 4.5 to 881.8.");
    for (const bound of ["4.5", "881.8"]) {
      if (bound !== "4.5") tapTile();
      const opened = sheet("Log Weight");
      fireEvent.change(within(opened).getByLabelText("Pounds"), { target: { value: bound } });
      fireEvent.click(within(opened).getByRole("button", { name: "Log" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(server.logs()).toEqual([`${entries}/k-weight/entries ${TODAY} 2.041166`, `${entries}/k-weight/entries ${TODAY} 399.977752`]);
  });

  it("is not offered as yesterday's value when one entry could not hold it", async () => {
    // Yesterday's entries come to 25 hours, more than one entry of sleep may hold.
    const { server } = start({ metric: metricOf("sleep"), last: 450, yesterday: 1500 });
    tapTile();
    expect(within(sheet("Log Sleep")).queryByRole("button", { name: /Same as yesterday/ })).toBeNull();
    expect(server.sent).toEqual([]);
  });

  it("is kept on the device when the connection dropped, and sent again with the same key", async () => {
    const { server, logged, device } = start({ metric: metricOf("sleep"), last: 450 });
    server.drop = 1;
    tapTile();
    const form = sheet("Log Sleep");
    const field = within(form).getByLabelText("Hours");
    fireEvent.change(field, { target: { value: "25" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(field, { target: { value: "6,5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    // No answer came: the log waits on the device, and the sheet says so as it closes.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(logged).toEqual(["Saved on this device. It is sent once Hearth reaches the server."]);
    expect(device.queue.getState().waiting.map((item) => item.send)).toEqual([
      { kind: "entry", metricId: "k-sleep", body: { key: server.sent[0]?.body.key, day: TODAY, value: 390 } },
    ]);
    // Back online, the queue sends it again: the same entry, by its key.
    await act(() => device.queue.flush());
    expect(device.queue.getState().waiting).toEqual([]);
    expect(server.logs()).toEqual([`${entries}/k-sleep/entries ${TODAY} 390`, `${entries}/k-sleep/entries ${TODAY} 390`]);
    expect(server.sent[0]?.body.key).toMatch(/^[0-9a-f]{32}$/);
    expect(server.sent[1]?.body.key).toBe(server.sent[0]?.body.key);
  });
});

describe("a mood", () => {
  it("is five faces, a tap each, the last one focused, in English", async () => {
    const { server, logged } = start({ metric: metricOf("mood", { daily: "mean" }), last: 4, yesterday: 3 });
    const { focused } = tapTile();
    const form = sheet("Log Mood");
    const faces = within(within(form).getByRole("group", { name: "Mood", description: "Today Dec 3, 2026" })).getAllByRole("button");
    expect(faces.map((face) => face.textContent)).toEqual(["Awful", "Low", "Okay", "Good", "Great"]);
    expect(focused).toBe(faces[3]);
    // No number to type, so no "Log", and no "Same as yesterday": a face is one tap already.
    expect(within(form).queryByRole("button", { name: "Log" })).toBeNull();
    expect(within(form).queryByRole("button", { name: /Same as yesterday/ })).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Great" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-mood/entries ${TODAY} 5`]);
    expect(logged).toEqual(["Logged."]);
  });

  it("says the same in Chinese, and logs yesterday's on its chip", async () => {
    const { server } = start({ metric: metricOf("mood", { daily: "mean" }), locale: "zh" });
    tapTile();
    const form = sheet("记录心情");
    const faces = within(within(form).getByRole("group", { name: "心情" })).getAllByRole("button");
    expect(faces.map((face) => face.textContent)).toEqual(["很差", "低落", "一般", "不错", "很好"]);
    fireEvent.click(within(form).getByRole("button", { name: "昨天" }));
    expect(within(form).getByRole("group", { name: "心情", description: "昨天 2026年12月2日" })).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "低落" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.logs()).toEqual([`${entries}/k-mood/entries 2026-12-02 2`]);
  });
});
