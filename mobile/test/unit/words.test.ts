import { describe, expect, it } from "vitest";
import type { PhoneAgent, PhonePermission } from "@catervas/remote";
import { phoneAnswer } from "../../../packages/daemon/src/phones/phone-views";
import { readAccount, readComputers, underAnotherKey, withAccountComputers, withComputer } from "../../src/computers";
import type { PhoneThread } from "../../src/phone";
import { settledAt } from "../../src/places";
import { ago, agentState, answered, answeredWords, askedSteps, cameTo, isPlan, linkWords, mayChoose, mergeEvents, needsYou, orderedOptions, saidWords, stepsWords, threadsOf, waitingOf, waitingWords, whenWords, withSteps, type ToolItem } from "../../src/words";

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
  it("says of a waiting message what it waits for, in the words of the dashboard", async () => {
    const words = (await import("../../src/words")) as unknown as Record<string, ((agent: unknown, session: string) => string) | undefined>;
    expect(words.waitsFor?.(agent, "ses_1")).toBe("Waiting for Website-agent to finish");
    expect(words.waitsFor?.({ ...agent, pendingPermissions: [permission] }, "ses_1")).toBe("Website-agent waits for your answer above. This goes after it");
    expect(words.waitsFor?.({ ...agent, pendingPermissions: [permission] }, "ses_2")).toBe("Waiting for Website-agent to finish");
    expect(words.waitsFor?.({ ...agent, state: "stopped" }, "ses_1")).toBe("Waiting for Website-agent to start");
  });

  it("tells of a change that waits for the next start of an agent", () => {
    expect(waitingWords(agent)).toBeNull();
    expect(waitingWords({ ...agent, restartWaiting: { itself: false } })).toBe("Changes are waiting. They take effect when Website-agent restarts.");
    expect(waitingWords({ ...agent, activity: "busy", restartWaiting: { itself: true } })).toBe("A new connection waits. Website-agent restarts by itself when its work has ended.");
    expect(waitingWords({ ...agent, state: "stopped", restartWaiting: { itself: false } })).toBeNull();
  });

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
    // Phones can be switched off on the computer and on again, so the phone can always try again.
    expect(linkWords("removed", "Desk")).toMatchObject({ title: "Desk does not let this phone in", retry: true });
  });

  it("lists what waits on the person, newest first", () => {
    const question = { id: "q_1", sessionId: "ses_2", questions: [], askedAt: 20 };
    expect(waitingOf([{ ...agent, pendingPermissions: [permission], chatQuestions: [question] }]).map((each) => each.key)).toEqual(["ag_1/q_1", "ag_1/perm_1"]);
  });

  it("puts the answer for this time first, and the lasting one last", () => {
    expect(orderedOptions(permission).map((option) => option.label)).toEqual(["Allow", "Deny", "Always allow"]);
  });

  it("asks for no yes to a plan that the person cannot see", () => {
    expect(isPlan({ ...permission, toolKind: "switch_mode" })).toBe(true);
    expect(isPlan(permission)).toBe(false);
  });

  it("names the code of a phone that waits", () => {
    expect(linkWords("waiting", "Desk", "4831 0927 5512 7740 0318")!.detail).toContain("all of this code: 4831 0927 5512 7740 0318.");
  });

  it("takes no yes to a call that it shows only the start of, and still takes a no", () => {
    const kinds = permission.options.map((each) => each.kind);
    expect(kinds.filter((kind) => mayChoose(permission, kind))).toEqual(kinds);
    expect(kinds.filter((kind) => mayChoose({ inputCut: true }, kind))).toEqual(["reject_once"]);
  });

  it("sends a card only when each question has an answer", () => {
    const questions = [{ question: "A?", kind: "yes-no" as const, choices: ["Yes", "No"], multiple: false }, { question: "B?", kind: "text" as const, choices: [], multiple: false }];
    expect(answered(questions, [{ picked: ["Yes"], own: null }, { picked: [], own: " " }])).toBe(false);
    expect(answered(questions, [{ picked: ["Yes"], own: null }, { picked: [], own: "blue" }])).toBe(true);
  });

  it("tells the person what they answered", () => {
    expect(saidWords("allow_once")).toBe("You said yes");
    expect(saidWords("allow_always")).toBe("You said yes, also for the next times");
    expect(saidWords("reject_once")).toBe("You said no");
    expect(answeredWords([{ picked: ["Blue", "Red"], own: null }, { picked: [], own: " at noon " }])).toBe("You answered: Blue, Red. at noon");
  });

  it("says how long ago something was", () => {
    expect([ago(0, 30_000), ago(0, 300_000), ago(0, 7_200_000)]).toEqual(["now", "5 min", "2 h"]);
  });
});

describe("the threads of all workspaces", () => {
  const thread = (sessionId: string, reason: "needs-you" | "working" | "idle" | null, lastActiveAt: number): PhoneThread => ({ agentId: "ag_1", sessionId, agentName: "Website-agent", title: sessionId, lastActiveAt, state: reason === null ? { settled: true } : { settled: false, reason, detail: null }, requests: [] });
  const threads = [thread("a", "working", 1), thread("b", "working", 2), thread("c", null, 3), thread("d", "needs-you", 4), thread("e", "needs-you", 5)];
  it("are found by their reason, newest first, without the settled ones", () => {
    expect(threadsOf(threads, "working").map((each) => each.sessionId)).toEqual(["b", "a"]);
    expect(threadsOf(threads, "idle")).toEqual([]);
  });
  it("name one that needs the person only where no card asks for it already", () => {
    const waiting = waitingOf([{ ...agent, pendingPermissions: [{ ...permission, sessionId: "e" }] }]);
    expect(needsYou(threads, waiting).map((each) => each.sessionId)).toEqual(["d"]);
  });
});

describe("the steps of a reply", () => {
  let key = 0;
  const tool = (toolKind: ToolItem["toolKind"], name = "x"): ToolItem => ({ kind: "tool", key: ++key, id: String(key), name, toolKind, status: "ok" });
  it("are one line while nothing stands between them", () => {
    const said = { kind: "assistant" as const, key: 90, text: "Done." };
    const [one, two, three] = [tool("read"), tool("read"), tool("edit")];
    expect(withSteps([one, two, said, three] as never)).toEqual([{ kind: "steps", key: one.key, tools: [one, two] }, said, { kind: "steps", key: three.key, tools: [three] }]);
  });
  it("are told in few words", () => {
    expect(stepsWords([tool("read"), tool("read"), tool("edit")])).toBe("Read 2 files, changed 1 file");
    expect(stepsWords([tool("execute")])).toBe("Ran 1 command");
    expect(stepsWords([tool("other", "mcp__catervas-workspace__create_page")])).toBe("Made a page");
    expect(stepsWords([tool("read"), tool("other", "mcp__catervas-workspace__create_page"), tool("other", "mcp__catervas-workspace__edit_page")])).toBe("Read 1 file, 2 other steps");
    expect(stepsWords([tool("execute"), { ...tool("execute"), status: "failed" }])).toBe("Ran 2 commands, 1 failed");
    expect(stepsWords([tool("read"), tool("search", 'grep -rn "readFile" src'), tool("search", "Find `**/*.ts`")])).toBe("Read 1 file, searched files");
    expect(stepsWords([tool("fetch", "Fetch https://catervas.com"), tool("fetch", 'Search "prices"')])).toBe("Searched the web, read 1 web page");
  });
  it("are never told as done before the person said yes", () => {
    const options = [{ id: "yes", label: "Yes", kind: "allow_once" as const }, { id: "no", label: "No", kind: "reject_once" as const }];
    const command = { ...tool("execute", "rm notes.md"), status: "running" as const };
    const at = (seq: number, event: object) => ({ seq, sessionId: "ses_1", ts: seq, event }) as never;
    const request = at(1, { type: "permission.request", id: "per_1", tool: "rm notes.md", toolCallId: command.id, options });
    const words = (events: never[], status: ToolItem["status"] = "running") => {
      const [line] = withSteps([{ ...command, status }], askedSteps(events));
      return line?.kind === "steps" ? stepsWords(line.tools) : null;
    };
    expect(words([request])).toBe("1 command waits for your answer");
    expect(words([request, at(2, { type: "permission.resolved", id: "per_1", choice: "no" })], "failed")).toBe("1 command not run");
    // Nobody answered, because the reply was stopped.
    expect(words([request, at(2, { type: "permission.resolved", id: "per_1", choice: null })], "unfinished")).toBe("1 command not run");
    expect(words([request, at(2, { type: "permission.resolved", id: "per_1", choice: "yes" })], "ok")).toBe("Ran 1 command");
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
    // The key it knows stays, also after the second answer. Without it, the second answer would be taken for a new computer.
    const once = withAccountComputers([own("cmp_2")], account, [own("cmp_2", "another key")]);
    expect(withAccountComputers(once, account, [own("cmp_2", "another key")])).toEqual([own("cmp_2")]);
    expect(readAccount(JSON.stringify(account))).toEqual(account);
    expect([readAccount(null), readAccount("{"), readAccount('{"phone":"x"}')]).toEqual([null, null, null]);
  });
  it("takes no code that names a known computer with another key", () => {
    expect(underAnotherKey([computer], { computer: "cmp_1", key: "another key" })).toBe("Desk");
    expect(underAnotherKey([computer], { computer: "cmp_1", key: "k" })).toBeNull();
    expect(underAnotherKey([computer], { computer: "cmp_9", key: "another key" })).toBeNull();
  });
  it("replaces a computer that is paired anew", () => {
    expect(withComputer([computer], { ...computer, phone: "phn_2" })).toEqual([{ ...computer, phone: "phn_2" }]);
  });
});

describe("what came of a settled thread", () => {
  const request = (state: "settled" | "closed" | "open", result: string | null, endedAt: number | null) => ({ state, result, endedAt });
  it("is the first line of its newest result, in plain words", () => {
    expect(cameTo([request("settled", "Older.", 1), request("settled", "\nThe page is **ready**: [Launch plan](/x).\nMore.", 2)])).toBe("The page is ready: Launch plan.");
  });
  it("says when the person closed it, and nothing without a result", () => {
    expect(cameTo([request("closed", null, 3), request("settled", "Older.", 1)])).toBe("Closed by you");
    expect(cameTo([request("settled", null, 1)])).toBeNull();
    expect(cameTo([])).toBeNull();
  });
  it("is the same from the short list that the computer sends, and so is the time when the thread was settled", () => {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
    const results = [null, "", " ", "\n", "One line.", "\n The page is **ready**: [Launch plan](/x). \nMore.", "Windows\r\nlines", "\r\n\u00a0Late \n\nThird"];
    const lists = Array.from({ length: 5_000 }, () =>
      Array.from({ length: Math.floor(Math.random() * 6) }, () => request(pick(["settled", "closed", "open"] as const), pick(results), pick([null, 0, 1, 2, 3]))),
    );
    const thread = { agentId: "ag_1", sessionId: "ses_1", agentName: "Agent", title: null, lastActiveAt: 9, state: { settled: true } } as const;
    for (const requests of lists) {
      const whole: PhoneThread = { ...thread, requests, ...(Math.random() < 0.3 && { settledByPersonAt: 2 }) };
      const { threads } = JSON.parse(JSON.stringify(phoneAnswer("GET /api/groups/:id/threads", { threads: [whole] }))) as { threads: PhoneThread[] };
      expect(cameTo(threads[0]!.requests), JSON.stringify(requests)).toBe(cameTo(requests));
      expect(settledAt(threads[0]!)).toBe(settledAt(whole));
      expect({ ...threads[0], requests: [] }).toEqual({ ...whole, requests: [] });
    }
  });
});

it("tells a moment to come in the phone's own time", () => {
  const now = new Date(2026, 11, 22, 20).getTime();
  expect(whenWords(new Date(2026, 11, 22, 23, 0).getTime(), now)).toBe("today, 23:00");
  expect(whenWords(new Date(2026, 11, 23, 9, 30).getTime(), now)).toBe("tomorrow, 09:30");
  expect(whenWords(new Date(2026, 11, 26, 9, 0).getTime(), now)).toBe("Saturday, 09:00");
  expect(whenWords(new Date(2027, 0, 9, 9, 0).getTime(), now)).toBe("9 Jan, 09:00");
});
