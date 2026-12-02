import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/**
 * Every test's device is in UTC, wherever the tests run, as are the
 * sessions written by hand (docs/notes/web.md): so no test is asked about
 * its device's zone. A test of a device elsewhere sets `TZ` itself, which
 * Node follows at once, and it is put back after each test.
 */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
env.TZ = "UTC";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.lang = "en";
  env.TZ = "UTC";
});

// jsdom leaves out a few browser features the shell relies on.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
if (typeof window.ResizeObserver === "undefined") {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}
