/**
 * A question handed to the chat from another page: "Ask about this" on a
 * metric's page (docs/quantified.md, "Chat tools"). It travels in the
 * navigation's state, written in the reader's language where they asked,
 * and the chat puts it in its box, unsent: nothing goes to their model
 * until they send it.
 */

/** The state of a navigation to the chat that carries a question. */
export type AskState = { draft: string };

/** Where "Ask about this" leads: the chat in the metric's space, with the question along. */
export function askAbout(spaceId: string, draft: string): { to: string; state: AskState } {
  return { to: `/chat?space=${encodeURIComponent(spaceId)}`, state: { draft } };
}

/** The question a navigation carries, or null: its state is whatever the history holds. */
export function draftOf(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null;
  const draft = (state as { draft?: unknown }).draft;
  return typeof draft === "string" && draft.trim() !== "" ? draft : null;
}
