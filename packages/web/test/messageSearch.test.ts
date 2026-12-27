import { describe, expect, it } from "vitest";
import { lineAround, type MessageHit } from "@catervas/core";
import { hitLine, hitsToList } from "../src/messageSearch.js";

const hit = (sessionId: string, more: Partial<MessageHit> = {}): MessageHit => ({ agentId: "a", sessionId, key: 1, who: "person", line: "the rye bread", count: 1, ...more });

describe("what the search found inside messages", () => {
  it("shows the part of a long message that holds the words, from the start of a word", () => {
    const text = `${"many words before it ".repeat(20)}the **rye bread** of the shop ${"and many after ".repeat(20)}`;
    const line = lineAround(text, "RYE bread");
    expect(line).toMatch(/^…\w+ .*the rye bread of the shop/);
    expect(line.endsWith("…")).toBe(true);
    expect(line.length).toBeLessThan(120);
    expect(lineAround("Only rye bread", "rye")).toBe("Only rye bread");
  });

  it("does not list a thread two times for the one message that gave it its title", () => {
    const titles: Record<string, string> = { a: "Rye bread for the shop", b: "Opening hours", c: "Rye bread again" };
    const shown = hitsToList([hit("a"), hit("b"), hit("c", { count: 3 }), hit("d")], (each) => titles[each.sessionId] ?? null, "rye Bread ");
    expect(shown.map((each) => each.sessionId)).toEqual(["b", "c", "d"]);
  });

  it("says who wrote the message", () => {
    expect(hitLine(hit("a"), "Scout")).toBe("You: the rye bread");
    expect(hitLine(hit("a", { name: "Maya" }), "Scout")).toBe("Maya: the rye bread");
    expect(hitLine(hit("a", { who: "agent" }), "Scout")).toBe("Scout: the rye bread");
  });
});
