import { describe, expect, it } from "vitest";
import { ChatMessageReader, firstWords, holdsWords, type AgentEvent, type StoredEvent } from "@catervas/core";
import { buildTranscript } from "../src/chatLogic.js";
import { itemMessages, nextMatch } from "../src/messageTreeLogic.js";

const history = (events: AgentEvent[]): StoredEvent[] => events.map((event, at) => ({ seq: at + 1, sessionId: "s1", ts: 0, event }));
const words = (role: "user" | "assistant", text: string): AgentEvent => ({ type: "message.delta", role, text });
/** What the service reads for the part of a chat that the dashboard does not hold. */
const read = (events: AgentEvent[]) => {
  const reader = new ChatMessageReader();
  for (const stored of history(events)) reader.add(stored);
  return reader.messages;
};

const CHAT: AgentEvent[] = [
  words("user", "Plan the **bakery** page\n\n<catervas-workspace>\nSecret note\n</catervas-workspace>"),
  { type: "turn.start" },
  { type: "thought.delta", text: "thinking" },
  words("assistant", "I will "),
  words("assistant", "look."),
  { type: "tool.call", id: "t1", name: "ls", kind: "execute", input: {} },
  { type: "tool.update", id: "t1", status: "ok" },
  words("assistant", "Done."),
  { type: "tool.call", id: "t2", name: "ls", kind: "execute", input: {}, parent: "sub" },
  words("assistant", " All of it."),
  { type: "message.delta", role: "assistant", text: "from a helper", parent: "sub" },
  { type: "turn.end", reason: "done" },
  { type: "message.author", personId: "p1", name: "Maya" },
  words("user", "Thank you"),
  { type: "turn.start" },
  { type: "message.delta", role: "user", text: "Also the prices", steer: true },
  words("assistant", "Yes."),
  { type: "turn.end", reason: "cancelled" },
  { type: "message.delta", role: "user", text: "Catervas goes on", automatic: "limit" },
  words("assistant", "Going on."),
];

describe("the messages of the message tree", () => {
  it("reads the same messages from events as the chat draws", () => {
    const drawn = itemMessages(buildTranscript(history(CHAT), "s1").items);
    expect(drawn.map((each) => [each.who, each.text])).toEqual([
      ["person", "Plan the **bakery** page"],
      ["agent", "I will look."],
      ["agent", "Done. All of it."],
      ["person", "Thank you"],
      ["person", "Also the prices"],
      ["agent", "Yes."],
      ["agent", "Going on."],
    ]);
    expect(read(CHAT).map((each) => ({ ...each }))).toEqual(drawn);
  });

  it("shows the first words without the marks of Markdown", () => {
    expect(firstWords("## Plan the **bakery** page\nwith [a link](https://example.com)")).toBe("Plan the bakery page with a link");
    expect(firstWords("word ".repeat(100)).length).toBeLessThanOrEqual(61);
  });

  it("finds words without regard to capital letters", () => {
    expect(holdsWords("Plan the **bakery** page", "Bakery PAGE")).toBe(true);
    expect(holdsWords("Plan the page", "bakery")).toBe(false);
    expect(holdsWords("Plan the page", "  ")).toBe(false);
  });

  it("goes to the next match and the one before, and around the ends", () => {
    const matches = [3, 8, 20];
    // With no match chosen yet, the search starts at the message on the screen.
    expect(nextMatch(matches, null, 8, 1)).toBe(8);
    expect(nextMatch(matches, null, 30, 1)).toBe(3);
    expect(nextMatch(matches, null, 8, -1)).toBe(3);
    expect(nextMatch(matches, 8, 0, 1)).toBe(20);
    expect(nextMatch(matches, 20, 0, 1)).toBe(3);
    expect(nextMatch(matches, 3, 0, -1)).toBe(20);
    expect(nextMatch([], null, 1, 1)).toBeNull();
  });
});
