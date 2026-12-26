import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { buildTranscript, sameItem, type ChatItem } from "../src/chatLogic.js";

const history = (events: AgentEvent[]): StoredEvent[] => events.map((event, at) => ({ seq: at + 1, sessionId: "s1", ts: 0, event }));
const itemsOf = (events: AgentEvent[]): ChatItem[] => buildTranscript(history(events), "s1").items;
const words = (role: "user" | "assistant", text: string): AgentEvent => ({ type: "message.delta", role, text });

/** A thread as an agent writes it: each turn asks, uses a tool and answers in many pieces. */
function turns(count: number): AgentEvent[] {
  return Array.from({ length: count }, (_, turn): AgentEvent[] => [
    { type: "turn.start" },
    words("user", `question ${turn}`),
    { type: "tool.call", id: `t${turn}`, name: "ls", kind: "execute", input: {} },
    { type: "tool.update", id: `t${turn}`, status: "ok" },
    ...Array.from({ length: 20 }, () => words("assistant", "piece ")),
    { type: "turn.end", reason: "done" },
  ]).flat();
}

/** How many entries of lists `run` walks, counted and not timed, so that a busy computer changes nothing. */
function walked(run: () => void): number {
  const real = Array.prototype[Symbol.iterator];
  let count = 0;
  Array.prototype[Symbol.iterator] = function* (this: unknown[]) {
    for (let at = 0; at < this.length; at++) {
      count++;
      yield this[at];
    }
  } as typeof real;
  try {
    run();
  } finally {
    Array.prototype[Symbol.iterator] = real;
  }
  return count;
}

describe("a long thread", () => {
  it("takes work that grows with its length, and not with the square of it", () => {
    const short = history(turns(50));
    const long = history(turns(200));
    const each = walked(() => buildTranscript(short, "s1"));
    expect(each).toBeGreaterThanOrEqual(short.length);
    expect(walked(() => buildTranscript(long, "s1"))).toBeLessThan(each * 5);
  });

  it("marks every error before a reply as dealt with, and none after it", () => {
    const failed: AgentEvent = { type: "error", message: "Authentication required" };
    const items = itemsOf([failed, failed, words("assistant", "Here I am."), failed, words("user", "Hello?"), failed]);
    expect(items.flatMap((item) => (item.kind === "error" ? [item.resolved] : []))).toEqual([true, true, false, false]);
    expect(itemsOf([failed, words("assistant", "One."), failed, words("assistant", "Two.")]).flatMap((item) => (item.kind === "error" ? [item.resolved] : []))).toEqual([true, true]);
  });
});

describe("which messages are drawn again", () => {
  /** The keys of the rows of `before` that a chat must draw again once `more` arrived. */
  const changed = (before: AgentEvent[], ...more: AgentEvent[]) => {
    const then = itemsOf(before);
    const now = itemsOf([...before, ...more]);
    return then.filter((item) => !sameItem(item, now.find((each) => each.key === item.key)!)).map((item) => item.kind);
  };
  const question = [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }] }] as never;
  const asks: AgentEvent = { type: "permission.request", id: "p1", tool: "rm", options: [{ id: "yes", label: "Yes", kind: "allow_once" }] };
  const cards: AgentEvent[] = [
    { type: "item.changed", groupId: "g1", itemId: "page_1", name: "Plan", kind: "page", made: true } as AgentEvent,
    { type: "file.given", groupId: "g1", fileId: "f1", name: "a.pdf", bytes: 3, note: null, fileType: "application/pdf" } as AgentEvent,
    { type: "question.asked", id: "q1", questions: question },
  ];

  it("draws only the reply that grows", () => {
    const thread = [...turns(30), ...cards, asks, { type: "error", message: "No." } as AgentEvent, words("assistant", "One ")];
    expect(changed(thread, words("assistant", "two"))).toEqual(["assistant"]);
  });

  it.each<[string, AgentEvent[], AgentEvent[], string[]]>([
    ["a thought that goes on", [{ type: "thought.delta", text: "Hm" }], [{ type: "thought.delta", text: "m" }], ["thought"]],
    ["a tool call that ends", [{ type: "tool.call", id: "t", name: "ls", kind: "execute", input: {} }], [{ type: "tool.update", id: "t", status: "ok", output: "a" }], ["tool"]],
    ["the output of a tool call that still runs", [{ type: "tool.call", id: "t", name: "ls", kind: "execute" }, { type: "tool.update", id: "t", status: "running", output: "a" }], [{ type: "tool.update", id: "t", status: "running", output: "ab" }], ["tool"]],
    ["a tool call whose turn ended", [{ type: "tool.call", id: "t", name: "ls", kind: "execute", input: {} }], [{ type: "turn.end", reason: "done" }], ["tool"]],
    ["an approval that was answered", [asks], [{ type: "permission.resolved", id: "p1", choice: "yes" }], ["permission"]],
    ["an approval that was withdrawn", [asks], [{ type: "permission.resolved", id: "p1", choice: null }], ["permission"]],
    ["the person who answered an approval", [asks, { type: "permission.resolved", id: "p1", choice: "yes" }], [{ type: "permission.answered", id: "p1", personId: "u1", name: "Ada" }], ["permission"]],
    ["a plan with a finished step", [{ type: "plan.update", steps: [{ text: "One", status: "pending" }] }], [{ type: "plan.update", steps: [{ text: "One", status: "done" }] }], ["plan"]],
    ["an error the agent replied after", [{ type: "error", message: "No." }], [words("assistant", "Yes.")], ["error"]],
    ["a question card with answers", cards.slice(2), [{ type: "question.answered", id: "q1", answers: [], name: null } as never], ["questions"]],
    ["a question card the person passed by", cards.slice(2), [words("user", "Never mind.")], ["questions"]],
    ["a card of a page that was changed again", cards.slice(0, 1), [{ ...cards[0], name: "New plan" } as AgentEvent], ["item"]],
    ["the model of a reply, told later", [{ type: "turn.start" }, words("assistant", "Hi")], [{ type: "model.report", source: "usage", model: "m1" } as never], ["assistant"]],
    ["nothing, for a file card and a message sent into the work", [{ type: "message.delta", role: "user", text: "Also this.", steer: true } as AgentEvent, cards[1]!], [words("assistant", "Yes.")], []],
  ])("draws again %s", (_, before, more, expected) => {
    expect(changed(before, ...more)).toEqual(expected);
  });

  it("tells a value that is missing from one that is not", () => {
    const waiting = itemsOf([asks])[0]!;
    expect(sameItem(waiting, { ...waiting, choice: null } as ChatItem)).toBe(false);
    expect(sameItem({ ...waiting, choice: null } as ChatItem, waiting)).toBe(false);
    expect(sameItem(waiting, { ...waiting })).toBe(true);
  });
});
