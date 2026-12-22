import { describe, expect, it } from "vitest";
import type { PhoneAgent, PhonePermission } from "@catervas/remote";
import { readAccount, readComputers, withAccountComputers, withComputer } from "../../src/computers";
import { ago, agentState, answered, linkWords, mergeEvents, orderedOptions, waitingOf } from "../../src/words";

const agent: PhoneAgent = { id: "ag_1", name: "Website-agent", program: "claude-code", groupId: "grp_1", state: "running", activity: "idle", waitingForResult: false, error: null, jobsOnly: false, retired: null, canSteer: false, pendingPermissions: [], chatQuestions: [] };
const permission: PhonePermission = {
  id: "perm_1",
  sessionId: "ses_1",
  tool: "npm publish",
  askedAt: 10,
  options: [
    { id: "a", label: "Always allow", kind: "allow_always" },
    { id: "n", label: "Deny", kind: "reject_once" },
    { id: "y", label: "Allow", kind: "allow_once" },
  ],
};

describe("what the app says", () => {
  it("names the state of an agent, and what needs the person comes first", () => {
    expect(agentState(agent)).toEqual({ words: "Ready", tone: "ready" });
    expect(agentState({ ...agent, activity: "busy" }).words).toBe("Working");
    expect(agentState({ ...agent, state: "stopped" }).words).toBe("Stopped");
    expect(agentState({ ...agent, state: "failed", error: "It stopped." }).words).toBe("Problem");
    expect(agentState({ ...agent, retired: "It left Catervas.", state: "stopped" }).words).toBe("Cannot start");
    expect(agentState({ ...agent, activity: "busy", pendingPermissions: [permission] }).words).toBe("Needs you");
  });

  it("says nothing while the computer is connected, and what to do otherwise", () => {
    expect(linkWords("online", "Desk")).toBeNull();
    expect(linkWords("computer-away", "Desk")).toMatchObject({ title: "Desk is away", retry: true });
    expect(linkWords("waiting", "Desk")).toMatchObject({ title: "Allow this phone on the computer", retry: true });
    expect(linkWords("removed", "Desk")).toMatchObject({ retry: false });
  });

  it("lists what waits on the person, newest first", () => {
    const question = { id: "q_1", sessionId: "ses_2", questions: [], askedAt: 20 };
    expect(waitingOf([{ ...agent, pendingPermissions: [permission], chatQuestions: [question] }]).map((each) => each.key)).toEqual(["ag_1/q_1", "ag_1/perm_1"]);
  });

  it("puts the answer for this time first, and the lasting one last", () => {
    expect(orderedOptions(permission).map((option) => option.label)).toEqual(["Allow", "Deny", "Always allow"]);
  });

  it("sends a card only when each question has an answer", () => {
    const questions = [{ question: "A?", kind: "yes-no" as const, choices: ["Yes", "No"], multiple: false }, { question: "B?", kind: "text" as const, choices: [], multiple: false }];
    expect(answered(questions, [{ picked: ["Yes"], own: null }, { picked: [], own: " " }])).toBe(false);
    expect(answered(questions, [{ picked: ["Yes"], own: null }, { picked: [], own: "blue" }])).toBe(true);
  });

  it("says how long ago something was", () => {
    expect([ago(0, 30_000), ago(0, 300_000), ago(0, 7_200_000)]).toEqual(["now", "5 min", "2 h"]);
  });
});

describe("the events of a thread", () => {
  const at = (seq: number) => ({ seq, sessionId: "ses_1", ts: seq, event: { type: "turn.start" as const } });
  it("are kept once and in order, however they come", () => {
    expect(mergeEvents([at(3), at(5)], [at(4)]).map((each) => each.seq)).toEqual([3, 4, 5]);
    expect(mergeEvents([at(3)], [at(4)]).map((each) => each.seq)).toEqual([3, 4]);
    expect(mergeEvents([at(3), at(4)], [at(1), at(2), at(3)]).map((each) => each.seq)).toEqual([1, 2, 3, 4]);
  });
});

describe("the computers in the keychain", () => {
  const computer = { id: "cmp_1", name: "Desk", relay: "https://remote.catervas.com", key: "k", phone: "phn_1", channelSecret: "s", signingSecret: "t" };
  it("leaves out an entry that is missing or damaged", () => {
    expect(readComputers([JSON.stringify(computer), null, "{", JSON.stringify({ id: "cmp_2" })])).toEqual([computer]);
  });
  it("follows the account, keeps a computer with a code, and trusts no changed key", () => {
    const account = { accounts: "https://accounts.catervas.com", phone: "phn_a", email: "sam@example.com", name: "", channelSecret: "s", signingSecret: "t" };
    const own = (id: string, key = "k") => ({ ...computer, id, key, phone: "phn_a" });
    expect(withAccountComputers([computer, own("cmp_old"), own("cmp_2")], account, [own("cmp_2"), own("cmp_3")])).toEqual([computer, own("cmp_2"), own("cmp_3")]);
    expect(withAccountComputers([own("cmp_2")], account, [own("cmp_2", "another key")])).toEqual([]);
    expect(readAccount(JSON.stringify(account))).toEqual(account);
    expect([readAccount(null), readAccount("{"), readAccount('{"phone":"x"}')]).toEqual([null, null, null]);
  });
  it("replaces a computer that is paired anew", () => {
    expect(withComputer([computer], { ...computer, phone: "phn_2" })).toEqual([{ ...computer, phone: "phn_2" }]);
  });
});
