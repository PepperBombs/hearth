/**
 * "Ask about this" (docs/quantified.md, "Pages"): where the link goes and
 * what it hands over, and what the chat takes for a question.
 */
import { describe, expect, it } from "vitest";
import { askAbout, draftOf } from "./ask";

describe("askAbout", () => {
  it("goes to a new conversation of the space, with the question beside the address, not in it", () => {
    expect(askAbout("space-personal", "How was my Sleep this week?")).toEqual({
      to: "/chat?space=space-personal",
      state: { draft: "How was my Sleep this week?" },
    });
  });

  it("writes a space's ID as the address needs it", () => {
    expect(askAbout("a b&c", "Q").to).toBe("/chat?space=a%20b%26c");
  });
});

describe("draftOf", () => {
  it("reads the question a link handed over", () => {
    expect(draftOf(askAbout("space-personal", "我这一周的睡眠怎么样？").state)).toBe("我这一周的睡眠怎么样？");
  });

  it("takes nothing else for one", () => {
    for (const state of [null, undefined, "How was my week?", 7, [], {}, { draft: "" }, { draft: 7 }, { draft: null }, { question: "How was my week?" }]) {
      expect(draftOf(state)).toBeNull();
    }
  });
});
