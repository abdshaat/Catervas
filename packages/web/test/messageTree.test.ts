import { describe, expect, it } from "vitest";
import { ChatMessageReader, eventMark, firstWords, holdsWords, type AgentEvent, type ChatMark, type StoredEvent } from "@catervas/core";
import { buildTranscript } from "../src/chatLogic.js";
import { currentMark, itemMarks, itemMessages, leadOf, linesOf, nextMatch, rowOf } from "../src/messageTreeLogic.js";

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

const REPLY: AgentEvent[] = [
  words("user", "Make the **price list**"),
  { type: "turn.start" },
  words("assistant", "I start."),
  { type: "file.given", groupId: "g1", fileId: "f1", name: "prices.pdf", bytes: 10, fileType: "application/pdf", note: null },
  { type: "item.changed", groupId: "g1", itemId: "p1", name: "Prices", kind: "page", made: true },
  { type: "item.changed", groupId: "g1", itemId: "p2", name: "Old notes", kind: "page", made: false },
  { type: "question.asked", id: "q1", questions: [{ question: "Which currency?", kind: "choice", choices: ["Euro", "Dollar"] }] },
  words("assistant", "It is ready."),
  { type: "turn.end", reason: "done" },
  words("user", "Euro"),
];

const mark = (key: number, kind: ChatMark["kind"] = "person"): ChatMark => ({ key, kind, words: `${kind} ${key}` });

describe("the important points of a chat", () => {
  it("are the person's messages, the questions, the files and the new artifacts, without the agent's replies", () => {
    const marks = itemMarks(buildTranscript(history(REPLY), "s1").items);
    expect(marks.map((each) => [each.kind, each.words])).toEqual([
      ["person", "Make the price list"],
      ["file", "prices.pdf"],
      ["artifact", "Prices"],
      ["question", "Which currency?"],
      ["person", "Euro"],
    ]);
  });

  it("are the same when the service reads them from the events", () => {
    const stored = history(REPLY);
    const said = read(REPLY).filter((each) => each.who !== "agent").map(({ key, who, text }) => ({ key, kind: who, words: firstWords(text) }));
    const others = stored.map(eventMark).filter((each) => each !== null);
    expect([...said, ...others].sort((a, b) => a.key - b.key)).toEqual(itemMarks(buildTranscript(stored, "s1").items));
  });

  it("have one line each while they fit", () => {
    expect(linesOf([mark(1), mark(2), mark(3)], 40)).toEqual([[mark(1)], [mark(2)], [mark(3)]]);
    expect(linesOf([], 40)).toEqual([]);
  });

  it("share lines in a long chat, so that the tree never grows past its height", () => {
    const marks = Array.from({ length: 95 }, (_, at) => mark(at + 1));
    const lines = linesOf(marks, 40);
    expect(lines).toHaveLength(40);
    expect(lines.flat()).toEqual(marks);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(3);
  });

  it("show a pull request before anything else that shares its line", () => {
    expect(leadOf([mark(1), mark(2, "file"), mark(3, "pull"), mark(4, "question")]).kind).toBe("pull");
    expect(leadOf([mark(1), mark(2, "artifact")]).kind).toBe("artifact");
    expect(leadOf([mark(1), mark(2)]).key).toBe(1);
  });

  it("say where the reader is: the last point at or above the message on the screen", () => {
    const marks = [mark(5), mark(9, "pull"), mark(20)];
    expect(currentMark(marks, 19)).toBe(marks[1]);
    expect(currentMark(marks, 20)).toBe(marks[2]);
    expect(currentMark(marks, 2)).toBe(marks[0]);
    expect(currentMark([], 2)).toBeNull();
  });

  it("lead to a row of the chat: the point itself, or the agent's next words after a step", () => {
    const { items } = buildTranscript(
      history([
        words("user", "Ship it"),
        { type: "turn.start" },
        { type: "tool.call", id: "t1", name: "gh pr create", kind: "execute", input: {} },
        { type: "tool.update", id: "t1", status: "ok" },
        words("assistant", "The pull request is open."),
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    const drawn = (key: number) => items[rowOf(items, key)]?.kind;
    expect(drawn(1)).toBe("user");
    expect(drawn(3)).toBe("assistant");
    // Nothing was said after it, so the last message before it is the nearest.
    expect(drawn(99)).toBe("assistant");
    expect(rowOf([], 3)).toBe(-1);
  });
});
