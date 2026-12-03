/**
 * What the shell says of the device's queue (docs/quantified.md, "Offline,
 * a cold start, and signing in"): "Waiting to send" only when no answer
 * came; "Sign in again to send" when Cloudflare Access said the sign-in has
 * ended, with a way back in; and what Hearth turned down, until dismissed.
 * In English and in Chinese.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { LOCALE_STORAGE_KEY } from "../../i18n/locale";
import { ROUTER_OPTIONS } from "../../lib/router";
import { entryLog, type Send } from "../../numbers/queue";
import { ApiRequestError } from "../../session/api";
import { Device, DeviceContext } from "../../session/device";
import { memoryStore } from "../../session/device-store";
import { PreferencesProvider } from "../../session/preferences";
import { QueueBanner } from "./queue-banner";

const LIN = "u2";
const LINS = "space-lin";

/** No answer from Hearth: the network is down. */
const noAnswer: Send = () => Promise.reject(new ApiRequestError("network", 0, "The server could not be reached."));
/** Cloudflare Access's answer once the sign-in has ended. */
const ended: Send = () => Promise.reject(new ApiRequestError("unauthenticated", 401, "Request failed with status 401."));
/** Hearth's own refusal. */
const refused: Send = () => Promise.reject(new ApiRequestError("forbidden", 403, "Sample failure", true));

const devices: Device[] = [];

function deviceSending(send: Send): Device {
  const device = new Device(memoryStore(), send);
  devices.push(device);
  return device;
}

let serial = 0;
const log = (device: Device) => device.queue.log(entryLog(LINS, "k-sleep00001", { key: `key-${String((serial += 1))}`, day: "2026-12-03", value: 450 }));

function renderBanner(device: Device, at = "/wealth?space=space-lin") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DeviceContext value={device}>
        <PreferencesProvider>
          <MemoryRouter {...ROUTER_OPTIONS} initialEntries={[at]}>
            <QueueBanner />
          </MemoryRouter>
        </PreferencesProvider>
      </DeviceContext>
    </QueryClientProvider>,
  );
  return screen.getByRole("status");
}

afterEach(() => {
  cleanup();
  for (const device of devices.splice(0)) device.queue.stop();
});

describe("the queue's banner", () => {
  it("says nothing while nothing waits", async () => {
    const device = deviceSending(noAnswer);
    await device.queue.show(LIN, true);
    expect(renderBanner(device).textContent).toBe("");
  });

  it("says \"Waiting to send\" when no answer came, with how many entries the device keeps, and nothing of signing in", async () => {
    const device = deviceSending(noAnswer);
    const status = renderBanner(device);
    await act(() => device.queue.show(LIN, true));
    await act(() => log(device));
    expect(within(status).getByTestId("queue-waiting").textContent).toBe("Waiting to send: 1 entry is kept on this device.");
    await act(() => log(device));
    expect(within(status).getByTestId("queue-waiting").textContent).toBe("Waiting to send: 2 entries are kept on this device.");
    expect(within(status).queryByTestId("queue-sign-in")).toBeNull();
    expect(within(status).queryByRole("link")).toBeNull();
  });

  it("says \"Waiting to send\" for what waits while Hearth was started from the device's copy", async () => {
    const device = deviceSending(noAnswer);
    const status = renderBanner(device);
    await act(() => device.queue.show(LIN, false));
    await act(() => log(device));
    expect(within(status).getByTestId("queue-waiting").textContent).toBe("Waiting to send: 1 entry is kept on this device.");
  });

  it("says \"Sign in again to send\" when Access answered 401, with a way back in to the page the person is on", async () => {
    const device = deviceSending(ended);
    const status = renderBanner(device);
    await act(() => device.queue.show(LIN, true));
    await act(() => log(device));
    await act(() => log(device));
    const banner = within(status).getByTestId("queue-sign-in");
    expect(banner.textContent).toBe("Sign in again to send: 2 entries are kept on this device.Sign in again");
    // A page load, which Access answers with its sign-in page, and then brings the person back.
    expect(within(banner).getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe("/wealth?space=space-lin");
    expect(within(status).queryByTestId("queue-waiting")).toBeNull();
  });

  it("says the sign-in has ended when an answer was 401 and nothing waits, until an answer says otherwise", () => {
    const device = deviceSending(noAnswer);
    const status = renderBanner(device, "/");
    act(() => device.noteAnswer(401));
    const banner = within(status).getByTestId("queue-sign-in");
    expect(banner.textContent).toBe("Your sign-in has ended.Sign in again");
    expect(within(banner).getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe("/");
    act(() => device.noteAnswer(200));
    expect(status.textContent).toBe("");
  });

  it("says what Hearth turned down after it was logged, until the person dismisses it", async () => {
    const device = deviceSending(refused);
    // Logged on an earlier visit: nobody waits for how it ends.
    await device.store.putWaiting({
      id: "key-earlier",
      userId: LIN,
      spaceId: LINS,
      at: 1,
      send: { kind: "entry", metricId: "k-sleep00001", body: { key: "key-earlier", day: "2026-12-01", value: 420 } },
    });
    const status = renderBanner(device);
    await act(() => device.queue.show(LIN, true));
    await act(() => device.queue.flush());
    expect(within(status).getByTestId("queue-refused").textContent).toBe("1 entry logged on this device was not saved: Hearth turned it down.");
    fireEvent.click(within(status).getByRole("button", { name: "Dismiss" }));
    expect(status.textContent).toBe("");
    expect(await device.store.waiting()).toEqual([]);
  });

  it("says the same in Chinese", async () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "zh");
    const waiting = deviceSending(noAnswer);
    let status = renderBanner(waiting);
    await act(() => waiting.queue.show(LIN, true));
    await act(() => log(waiting));
    expect(within(status).getByTestId("queue-waiting").textContent).toBe("等待发送：有 1 条记录保存在这台设备上。");
    cleanup();

    const signIn = deviceSending(ended);
    status = renderBanner(signIn);
    await act(() => signIn.queue.show(LIN, true));
    await act(() => log(signIn));
    await act(() => log(signIn));
    const banner = within(status).getByTestId("queue-sign-in");
    expect(banner.textContent).toBe("重新登录后发送：有 2 条记录保存在这台设备上。重新登录");
    expect(within(banner).getByRole("link", { name: "重新登录" })).toBeTruthy();
    cleanup();

    const turnedDown = deviceSending(refused);
    for (const key of ["key-earlier1", "key-earlier2"]) {
      await turnedDown.store.putWaiting({ id: key, userId: LIN, spaceId: LINS, at: 1, send: { kind: "entry", metricId: "k-sleep00001", body: { key, day: "2026-12-01", value: 420 } } });
    }
    status = renderBanner(turnedDown);
    await act(() => turnedDown.queue.show(LIN, true));
    await act(() => turnedDown.queue.flush());
    expect(within(status).getByTestId("queue-refused").textContent).toBe("这台设备上有 2 条记录被 Hearth 拒绝，没有保存。");
    expect(within(status).getByRole("button", { name: "关闭提示" })).toBeTruthy();
  });
});
