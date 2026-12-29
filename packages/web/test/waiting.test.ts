import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { followConversation, freeFor, lastSeq } from "../src/waitingLogic.js";

function history(entries: [string, AgentEvent][]): StoredEvent[] {
  return entries.map(([sessionId, event], index) => ({ seq: index + 1, sessionId, ts: 0, event }));
}

const start: AgentEvent = { type: "turn.start" };
const end: AgentEvent = { type: "turn.end", reason: "end_turn" };

describe("whether a waiting message may be sent", () => {
  it("is yes in a conversation where nothing has happened", () => {
    expect(freeFor([], "s1", null)).toBe(true);
  });

  it("is no while the agent is writing a reply in that conversation", () => {
    expect(freeFor(history([["s1", start]]), "s1", null)).toBe(false);
  });

  it("is yes once the reply is finished", () => {
    expect(freeFor(history([["s1", start], ["s1", end]]), "s1", null)).toBe(true);
  });

  it("looks only at its own conversation", () => {
    expect(freeFor(history([["s1", start], ["s2", start], ["s1", end]]), "s1", null)).toBe(true);
    expect(freeFor(history([["s1", start], ["s2", start], ["s1", end]]), "s2", null)).toBe(false);
  });

  it("waits for the agent to deal with the waiting message sent before it", () => {
    const before = history([["s1", start], ["s1", end]]);
    const sentAt = lastSeq(before);
    // The message was accepted, but the agent has not begun on it yet.
    expect(freeFor(before, "s1", sentAt)).toBe(false);
    const working = history([["s1", start], ["s1", end], ["s1", start]]);
    expect(freeFor(working, "s1", sentAt)).toBe(false);
    const done = history([["s1", start], ["s1", end], ["s1", start], ["s1", end]]);
    expect(freeFor(done, "s1", sentAt)).toBe(true);
  });

  it("goes on when the agent refuses the message with an error instead of a reply", () => {
    const before = history([["s1", start], ["s1", end]]);
    const refused = history([["s1", start], ["s1", end], ["s1", { type: "error", message: "Not logged in" }]]);
    expect(freeFor(refused, "s1", lastSeq(before))).toBe(true);
  });

  it("does not count another conversation's finished reply as dealing with it", () => {
    const before = history([["s1", start], ["s1", end]]);
    const other = history([["s1", start], ["s1", end], ["s2", start], ["s2", end]]);
    expect(freeFor(other, "s1", lastSeq(before))).toBe(false);
  });
});

describe("the rest of the queue after a message went to a new conversation", () => {
  const two = { id: "2", text: "second" };
  const three = { id: "3", text: "third" };

  it("follows the message there, in the order it was written", () => {
    expect(followConversation({ "a old": [two, three], "b x": [{ id: "9", text: "other agent" }] }, "a", "old", "new")).toEqual({
      "a new": [two, three],
      "b x": [{ id: "9", text: "other agent" }],
    });
  });

  it("goes ahead of anything already waiting in the new conversation", () => {
    expect(followConversation({ "a old": [two], "a new": [three] }, "a", "old", "new")).toEqual({ "a new": [two, three] });
  });

  it("leaves everything as it was when the message stayed in its conversation, or nothing was left", () => {
    const waiting = { "a old": [two] };
    expect(followConversation(waiting, "a", "old", "old")).toBe(waiting);
    expect(followConversation(waiting, "a", "gone", "new")).toBe(waiting);
  });
});
