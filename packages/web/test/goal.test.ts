import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { catervasOpening, catervasOpenings, withWorkspaceNote } from "@catervas/core";
import type { AgentView, GoalView, GroupView, SessionView } from "@catervas/daemon";
import { GoalLine, GoalPanel } from "../src/GoalPanel";
import { store } from "../src/store";
import { buildTranscript } from "../src/chatLogic";
import { chatAgentsIn, goalStanding, goalWords } from "../src/goal";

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

describe("how the goal stands, with the thread it went into", () => {
  const goal = { state: "working" as const, sessionId: "ses_1", agent: { id: "ada", name: "Ada" } };
  const threads = (status: "working" | "waiting" | "done" | null) => [{ id: "ses_0", status: "working" as const }, { id: "ses_1", status }];

  it("goes on while the agent works in the thread", () => {
    expect(goalStanding(goal, threads("working"))).toMatchObject({ words: "Being worked on", tone: "work", ended: false });
  });

  it("needs the person while the agent asks something in the thread", () => {
    expect(goalStanding(goal, threads("waiting"))).toMatchObject({ words: "Needs you", tone: "wait", ended: false });
  });

  it("no longer says that the agent works on it after the work in the thread ended with no last report", () => {
    expect(goalStanding(goal, threads("done"))).toMatchObject({ words: "Not worked on now", tone: "idle", ended: true });
    expect(goalStanding(goal, threads(null))).toMatchObject({ words: "Not worked on now", ended: true });
  });

  it("keeps the agent's own word while the thread is not known, and once the goal is reached or blocked", () => {
    expect(goalStanding(goal, undefined)).toMatchObject({ words: "Being worked on", ended: false });
    expect(goalStanding({ ...goal, sessionId: null }, threads("done"))).toMatchObject({ words: "Being worked on", ended: false });
    expect(goalStanding({ ...goal, state: "done" }, threads("done"))).toMatchObject({ words: "Reached", ended: false });
    expect(goalStanding({ ...goal, state: "blocked" }, threads("working"))).toMatchObject({ words: "Needs you", ended: false });
  });
});

describe("the goal on Home and in its own place", () => {
  const group = { id: "grp_goal", name: "Bakery" } as GroupView;
  const view = (more: Partial<GoalView>): GoalView => ({ groupId: group.id, text: "", setAt: null, state: "not-started", summary: "", reportedAt: null, startedAt: null, sessionId: null, agent: { id: "ada", name: "Ada" }, ...more });
  afterEach(() => {
    delete store.snapshot().goals[group.id];
    delete store.snapshot().sessions.ada;
  });

  it("shows one line on Home once a goal is set, and nothing before", () => {
    const home = () => renderToStaticMarkup(createElement(GoalLine, { groupId: group.id, onOpen: () => undefined }));
    store.snapshot().goals[group.id] = view({});
    expect(home()).toBe("");
    store.snapshot().goals[group.id] = view({ text: "Open the online shop.\nWith a page for cakes.", state: "done" });
    expect(home()).toContain("Open the online shop.");
    expect(home()).not.toContain("With a page for cakes.");
    expect(home()).toContain("Reached");
  });

  it("opens the thread that works on it, and offers to hand it over again when the work there ended", () => {
    const panel = () => renderToStaticMarkup(createElement(GoalPanel, { group }));
    store.snapshot().goals[group.id] = view({ text: "Open the online shop.", state: "working", startedAt: 1, sessionId: "ses_1" });
    store.snapshot().sessions.ada = [{ id: "ses_1", status: "working" } as SessionView];
    expect(panel()).toContain("Open the thread");
    expect(panel()).toContain("Ada works on it.");
    expect(panel()).not.toContain("Hand it to Ada again");
    store.snapshot().sessions.ada = [{ id: "ses_1", status: "done" } as SessionView];
    expect(panel()).not.toContain("Ada works on it.");
    expect(panel()).toContain("Hand it to Ada again");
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
