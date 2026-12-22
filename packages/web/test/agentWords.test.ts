import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentView } from "@catervas/daemon";
import { conversationNote, jobsHowTheyRun, ownerOnly, startWords, terminalNote } from "../src/agentWords";
import { canWrite, isChanging } from "../src/agentState";
import { stateOf } from "../src/Home";
import { MembersView } from "../src/Members";
import { openQuestion } from "../src/needsYou";
import { statusOf } from "../src/ui";

// The words about an agent that more than one screen says. Until 18 December 2026 most of them had a second form for
// Catervas Cloud; these tests kept the words of a person's own computer, which are the only ones now.

describe("the start screen", () => {
  it("says that Catervas finds the agent programs on this computer", () => {
    const words = startWords(2, null, "My first workspace", false);
    expect(words.lead).toContain("on your own computer");
    expect(words.body).toContain("Catervas found the programs below on this computer");
    expect(words.installed).toBe("Installed on this machine.");
    expect(startWords(0, null, "W", false).heading).toBe("No agent program found yet");
    expect(startWords(1, null, "W", true).heading).toBe("Agent programs on this computer");
  });
});

describe("what a job needs in order to wake", () => {
  it("says that Catervas must be running at the job's time, in this computer's time zone", () => {
    expect(jobsHowTheyRun("Africa/Cairo")).toContain("Catervas must be running then");
    expect(jobsHowTheyRun("Africa/Cairo")).toContain("this computer's time zone (Africa/Cairo)");
  });
});

describe("what only an Owner may do, for a Member", () => {
  it("tells a Member that only an Owner changes the goal and the board's settings", () => {
    expect(ownerOnly("goal", "member")).toBe("Only an Owner of this workspace can change the goal.");
    expect(ownerOnly("board", "member")).toBe("Only an Owner of this workspace can change the board's settings.");
    expect(ownerOnly("goal", "owner")).toBeNull();
    expect(ownerOnly("board", undefined)).toBeNull();
    expect(ownerOnly("board", null)).toBeNull();
  });
});

describe("a conversation that is not open in the agent program", () => {
  it("says whether the next message carries it on or starts a new one", () => {
    expect(conversationNote({ live: false, resumable: false })).toBe("This conversation ended when the agent was stopped. Your next message starts a new one.");
    expect(conversationNote({ live: false, resumable: true })).toBe("The agent was restarted since this conversation. Your next message carries it on.");
    expect(conversationNote({ live: true, resumable: false })).toBeNull();
  });

  it("says that the next message wakes a stopped agent, because only a running agent knows what it can carry on", () => {
    expect(conversationNote({ live: false, resumable: false }, "Alex")).toBe(
      "Alex is asleep. Your next message wakes it up, and it carries this conversation on where its program can.",
    );
  });
});

describe("the terminal's line", () => {
  it("says that nothing needs signing in, because the model comes from the Model center", () => {
    expect(terminalNote({ name: "Ada" })).toMatch(/uses its own Model center, so nothing needs signing in here/);
    expect(terminalNote({ name: "Ada" })).not.toMatch(/signs in/);
  });
});

describe("a stopped agent", () => {
  it("is under Stopped on Home, and only starting, stopping and provisioning count as changing", () => {
    const agent = (over: Partial<AgentView>) => ({ name: "Ada", state: "stopped", activity: "idle", error: null, ...over }) as AgentView;
    expect(stateOf(statusOf(agent({})))).toBe("Stopped");
    expect(isChanging({ state: "stopped" })).toBe(false);
    expect(isChanging({ state: "starting" })).toBe(true);
  });

  it("takes a message only while it runs", () => {
    expect(canWrite({ state: "running" })).toBe(true);
    expect(canWrite({ state: "stopped" })).toBe(false);
    expect(canWrite({ state: "error" })).toBe(false);
  });
});

describe("opening a question", () => {
  it("opens the conversation that holds the question before its agent, so the question shows", () => {
    const did: string[] = [];
    openQuestion("ag_1", "ses_9", (agent, session) => did.push(`select ${agent} ${session}`), (agent) => did.push(`open ${agent}`));
    expect(did).toEqual(["select ag_1 ses_9", "open ag_1"]);
    // A question with no conversation of its own opens the agent as before.
    did.length = 0;
    openQuestion("ag_1", null, () => did.push("select"), (agent) => did.push(`open ${agent}`));
    expect(did).toEqual(["open ag_1"]);
  });
});

describe("the Members tab", () => {
  it("gives an Owner the workspace's form, which says that Catervas sends no email", () => {
    const group = { id: "grp_1", name: "Catervas" } as never;
    const people = { members: [{ personId: "p1", email: "ada@example.com", name: "Ada", role: "owner", since: 1, lastSeenAt: null, invitedBy: null }], invitations: [], you: { personId: "p1", role: "owner" } } as never;
    const page = renderToStaticMarkup(createElement(MembersView, { group, people }));
    expect(page).toContain("Add to Catervas");
    expect(page).toContain("They join when they first sign in with this email address.");
  });
});
