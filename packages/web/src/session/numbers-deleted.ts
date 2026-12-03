/**
 * Once "Delete all my numbers" is done (docs/quantified.md, "Pages", step
 * 12), no page shows a number that is gone, and no log waiting on the
 * device sends one again: the device forgets the person's logs for their
 * own space and the metrics of their Today (`Device.forgetNumbers`), and
 * the page drops every answer it read of that space's numbers and Wealth
 * and of their rest days, each read again at once where it is drawn.
 * Hearth's other pages open for the person in this browser hear of it and
 * do the same.
 */
import type { QueryClient } from "@tanstack/react-query";
import { numbersKey, restDaysKey } from "../numbers/queries";
import { wealthKey } from "../wealth/queries";
import { newKey } from "../wealth/rules";
import type { Device } from "./device";

/** The channel on which Hearth's pages in one browser tell each other that a person's own numbers were deleted. */
export const NUMBERS_DELETED_CHANNEL = "hearth.numbersDeleted";

/** What each page told the others, by the page's device: a page hears its own message too, once it has forgotten. */
const told = new WeakMap<Device, Set<string>>();

/** What one page does: the device forgets, and every answer read of the numbers is dropped. */
async function forgetHere(device: Device, client: QueryClient, userId: string, ownId: string): Promise<void> {
  await Promise.all([
    device.forgetNumbers(userId, ownId),
    client.resetQueries({ queryKey: numbersKey(ownId) }),
    client.resetQueries({ queryKey: wealthKey(ownId) }),
    client.resetQueries({ queryKey: restDaysKey }),
  ]);
}

/**
 * After the server deleted the person's own numbers: this page forgets
 * them, and so do Hearth's other pages open for them in this browser
 * (`followDeletedNumbers`).
 */
export function forgetDeletedNumbers(device: Device, client: QueryClient, userId: string, ownId: string): Promise<void> {
  if (typeof BroadcastChannel !== "undefined") {
    const id = newKey();
    told.set(device, (told.get(device) ?? new Set<string>()).add(id));
    const channel = new BroadcastChannel(NUMBERS_DELETED_CHANNEL);
    channel.postMessage({ id, userId, ownId });
    channel.close();
  }
  return forgetHere(device, client, userId, ownId);
}

/**
 * Hears that a person's own numbers were deleted in another of Hearth's
 * pages in this browser: when this page is for them, it forgets them too.
 * Returns what stops it.
 */
export function followDeletedNumbers(device: Device, client: QueryClient): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(NUMBERS_DELETED_CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const { data } = event;
    if (typeof data !== "object" || data === null || !("id" in data) || !("userId" in data) || !("ownId" in data)) return;
    const { id, userId, ownId } = data;
    if (typeof id !== "string" || typeof userId !== "string" || typeof ownId !== "string") return;
    if (told.get(device)?.delete(id) || userId !== device.queue.getState().userId) return;
    void forgetHere(device, client, userId, ownId);
  };
  return () => channel.close();
}
