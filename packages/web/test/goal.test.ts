import { describe, expect, it } from "vitest";
import { catervasOpening, catervasOpenings, withWorkspaceNote } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { buildTranscript } from "../src/chatLogic";
import { chatAgentsIn, goalWords } from "../src/goal";

type Agent = Pick<AgentView, "id" | "name" | "jobsOnly" | "group">;
const agent = (id: string, groupId: string | null, jobsOnly = false): Agent => ({
  id,
  name: id.toUpperCase(),
  jobsOnly,
  group: groupId ? { id: groupId, name: groupId } : null,
});

describe("the words of the goal", () => {
  it("says how the goal stands", () => {
    expect(goalWords("not-started")).toEqual({ words: "Not started", tone: "idle" });
    expect(goalWords("working")).toEqual({ words: "Being worked on", tone: "work" });
    expect(goalWords("done")).toEqual({ words: "Reached", tone: "run" });
    expect(goalWords("blocked")).toEqual({ words: "Needs you", tone: "wait" });
  });
});

describe("the agents to talk to in a workspace", () => {
  const agents = [agent("ada", "g"), agent("bo", "g", true), agent("cy", "h", true), agent("di", null)];

  it("finds the agents of a workspace that the person talks to, leaving out those that only run jobs", () => {
    expect(chatAgentsIn("g", agents).map((each) => each.id)).toEqual(["ada"]);
    expect(chatAgentsIn("h", agents)).toEqual([]);
  });

  it("finds every one of several agents to talk to, oldest first", () => {
    // A workspace may hold several agents that the person talks to (owner, 7 December 2026).
    const several = [agent("ada", "g"), agent("bo", "g", true), agent("eve", "g")];
    expect(chatAgentsIn("g", several).map((each) => each.id)).toEqual(["ada", "eve"]);
  });

  it("finds the agent left to talk to once the oldest is gone", () => {
    const left = [agent("bo", "g", true), agent("eve", "g")];
    expect(chatAgentsIn("g", left).map((each) => each.id)).toEqual(["eve"]);
  });
});

describe("a message from Catervas in the chat", () => {
  it("reads back the first line Catervas writes", () => {
    expect(catervasOpening(`${catervasOpenings.notice()}\n\nYou were given the card "Fix the menu".`)).toEqual({
      from: null,
      label: "From Catervas",
      body: 'You were given the card "Fix the menu".',
      note: "",
    });
    expect(catervasOpening(`${catervasOpenings.several(2)}\n\n--- 1 of 2 ---`)).toMatchObject({ from: null, label: "2 messages from Catervas" });
  });

  it("keeps the labels of what agents sent each other in chats saved before a workspace held one agent", () => {
    expect(catervasOpening("Message from your teammate Ada, the team's manager:\n\nWhich port?")).toEqual({
      from: "Ada",
      label: "Message from Ada",
      body: "Which port?",
      note: "",
    });
    expect(catervasOpening("Task 3 from your teammate Ada: Build the API\n\nThree routes.")).toMatchObject({ from: "Ada", label: "Task 3 from Ada: Build the API" });
    const report = 'Report from your teammate Bo on task 3 ("Build"): done\n\nOn the branch.\n\n(Every task you handed out has now been reported.)';
    expect(catervasOpening(report)).toMatchObject({ label: "Bo reports task 3 done", body: "On the branch.", note: "(Every task you handed out has now been reported.)" });
  });

  it("leaves what the person typed alone, even when it speaks of Catervas", () => {
    expect(catervasOpening("From Catervas? I did not know it wrote.")).toBeNull();
    expect(catervasOpening("Please send a message from your teammate Ada:\nhello")).toBeNull();
  });

  it("is told apart from what the person typed", () => {
    const text = `${catervasOpenings.notice()}\n\nThe goal is yours.`;
    const events = [
      { seq: 1, sessionId: "s", ts: 0, event: { type: "message.delta" as const, role: "user" as const, text: text.slice(0, 10) } },
      { seq: 2, sessionId: "s", ts: 0, event: { type: "message.delta" as const, role: "user" as const, text: text.slice(10) } },
      { seq: 3, sessionId: "s", ts: 0, event: { type: "message.delta" as const, role: "assistant" as const, text: "noted" } },
      { seq: 4, sessionId: "s", ts: 0, event: { type: "message.delta" as const, role: "user" as const, text: "thanks" } },
    ];
    const { items } = buildTranscript(events, "s");
    expect(items[0]).toMatchObject({ kind: "user", fromCatervas: { from: null, label: "From Catervas", body: "The goal is yours." } });
    expect(items[2]).toEqual({ kind: "user", key: 4, text: "thanks" });
  });

  it("keeps the workspace note under it with what Catervas added for the agent, out of its words", () => {
    const text = withWorkspaceNote(`${catervasOpenings.notice()}\n\nThe card is yours.`, "- In \"Doing\": Launch post");
    const events = [{ seq: 1, sessionId: "s", ts: 0, event: { type: "message.delta" as const, role: "user" as const, text } }];
    const { items } = buildTranscript(events, "s");
    expect(items[0]).toMatchObject({ kind: "user", fromCatervas: { body: "The card is yours.", note: '- In "Doing": Launch post' } });
  });
});
