import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { buildTranscript } from "../src/chatLogic.js";
import { subagentsOf } from "../src/subagents.js";

/*
 * A reply can say that work was done that never happened (user test with a small model, 29 December 2026): "v20.19.0"
 * without a command, a file that nobody made, "the reviewer found no issues" while the agent reviewer had no work.
 * Catervas knows the steps, so it says what they were in one line under the reply. Each line is true by itself, also
 * where the agent meant something else.
 */

const at = (events: AgentEvent[]): StoredEvent[] => events.map((event, index) => ({ seq: index + 1, sessionId: "s", ts: 0, event }));
type Others = { name: string; handed: boolean }[];
const read = buildTranscript as (events: StoredEvent[], session: string, subagent?: string, others?: Others) => ReturnType<typeof buildTranscript>;
const lines = (events: AgentEvent[], others?: Others) => read(at(events), "s", undefined, others).items.flatMap((item) => (item.kind === "notice" ? [item.text] : []));
let calls = 0;
const step = (name: string, kind: "read" | "execute" | "edit" | "other" | "think" = "other", status: "ok" | "failed" = "ok", answer?: string): AgentEvent[] => {
  const id = `t${++calls}`;
  return [
    { type: "tool.call", id, name, kind },
    { type: "tool.update", id, status, ...(answer !== undefined && { output: { content: [{ type: "content", content: { type: "text", text: answer } }] } }) },
  ];
};
const turn = (asked: string, said: string, ...steps: AgentEvent[]): AgentEvent[] => [
  { type: "message.delta", role: "user", text: asked },
  { type: "turn.start" },
  ...steps,
  { type: "message.delta", role: "assistant", text: said },
  { type: "turn.end", reason: "done" },
];

const NO_STEP = "The agent used no tool in this reply: it ran no command, and it opened or changed no file.";
const ONLY_READ = "The agent only read in this reply: it ran no command, and it changed no file.";
const EARLIER = "The agent used no tool in this reply. What it says was done comes from earlier in the thread, or was not done.";

describe("a reply that says that something was done", () => {
  it.each([
    ["Run `node --version` and tell me the answer.", "The version is v20.19.0."],
    ["Please run node --version", "v20.19.0"],
    ["Write the plan of the shop.", "I have created the file `plan.md` with the plan."],
    ["Fix the login", "Done! I fixed the bug in `login.js`. All tests pass."],
    ["Write the plan", "The document has been saved in the workspace."],
  ])("says that it used no tool: %s", (asked, said) => {
    expect(lines(turn(asked, said))).toEqual([NO_STEP]);
  });

  it.each([
    ["What is a closure?", "A closure keeps the variables of its function."],
    ["Write a haiku about the sea", "Waves run to the shore. I made it calm on purpose."],
    ["Run me through the plan", "First comes the login, then the shop."],
    ["How do I release?", "If the tests pass, you can merge. The file should be created first."],
    ["Fix it", "Which file do you mean? I can change login.js when you say yes."],
    ["Thanks!", "You are welcome."],
    ["/compact", "I compacted the file `history`."],
  ])("says nothing of words alone: %s", (asked, said) => {
    expect(lines(turn(asked, said))).toEqual([]);
  });

  it("says nothing when a step did it", () => {
    expect(lines(turn("Run node --version", "v24.1.0", ...step("node --version", "execute")))).toEqual([]);
    expect(lines(turn("Write it", "I created the file `plan.md`.", ...step("Write plan.md", "edit")))).toEqual([]);
    expect(lines(turn("Write it", "I created the page Plan.", ...step("notion: create_page")))).toEqual([]);
  });

  it("says that it only read when nothing else happened", () => {
    expect(lines(turn("Fix the login", "I fixed the bug in `login.js`.", ...step("Read login.js", "read"), ...step("ToolSearch")))).toEqual([ONLY_READ]);
    expect(lines(turn("Is the login right?", "I read `login.js`, and it is correct.", ...step("Read login.js", "read")))).toEqual([]);
  });

  it("does not take the notes that Catervas keeps for work", () => {
    const quiet = "The agent ran no command and changed no file in this reply.";
    expect(lines(turn("Fix the login", "I fixed the bug in `login.js`.", ...step("catervas-workspace: add_request"), ...step("Read login.js", "read"), ...step("catervas-workspace: settle_request")))).toEqual([quiet]);
    // The words of another agent count as the words that were asked. Those of Catervas do not.
    const handed = "ada, another agent of this workspace, hands you this work with hand_to_agent. Catervas recorded it as this thread's request.\n\nRun the tests.\n\nDo it, and settle the request with settle_request and its result when it is finished.";
    expect(lines(turn(handed, "All tests pass."))).toEqual([NO_STEP]);
  });

  it("does not doubt an answer about earlier work, and says where another claim can come from", () => {
    const before = turn("Fix the login", "I fixed the bug in `login.js`.", ...step("Edit login.js", "edit"));
    expect(lines([...before, ...turn("What did you change?", "I changed the file `login.js`.")])).toEqual([]);
    expect(lines([...before, ...turn("Now add a test", "I added the test in `login.test.js`.")])).toEqual([EARLIER]);
  });

  it("adds nothing to a line that says already what did not happen", () => {
    expect(lines(turn("Make the job", "I created the job in the file `job.md`.", ...step("catervas-workspace: create_job", "other", "failed", "No End.")))).toEqual(["Not done: the job was not saved. Catervas answered: “No End.”"]);
  });

  it("says nothing while it works, after a stop, or where the person did not ask", () => {
    const whole = turn("Run node --version", "v20.19.0");
    expect(lines(whole.slice(0, -1))).toEqual([]);
    expect(lines([...whole.slice(0, -1), { type: "turn.end", reason: "cancelled" }])).toEqual(["Stopped."]);
    expect(lines(turn("From Catervas:\n\nRun the tests.", "I ran the tests in `test/`."))).toEqual([]);
  });

  it("says that nothing reached Artifacts", () => {
    const wrote = step("Write plan.md", "edit");
    const none = "No artifact was made or changed in this reply.";
    expect(lines(turn("Write a plan", "The plan is ready. Read it in **Artifacts**.", ...wrote))).toEqual([none]);
    expect(lines(turn("Write a plan", "I saved the plan in the Artifacts of the workspace.", ...wrote))).toEqual([none]);
    expect(lines(turn("Write a plan", "I saved the plan in Artifacts.", ...step("catervas-workspace: create_artifact")))).toEqual([]);
    expect(lines([...turn("Write a plan", "Saved.", { type: "item.changed", groupId: "g", itemId: "i", name: "Plan", kind: "page", made: true }), ...turn("And a file", "Done. The plan stays in Artifacts, open it there.", ...wrote)])).toEqual([]);
    expect(lines(turn("Where do plans go?", "Plans live in Artifacts.", ...wrote))).toEqual([]);
  });
});

describe("a reply about another agent of the workspace", () => {
  const others = [{ name: "reviewer", handed: false }];
  const subagent = step("Task", "think");
  const none = "reviewer got no work from this thread.";

  it("says that the agent got no work", () => {
    expect(lines(turn("Fix it", "The reviewer agent found no issues. The PR is ready to merge.", ...step("npm test", "execute")), others)).toEqual([none]);
    expect(lines(turn("Fix it", "**reviewer** has approved it.", ...step("npm test", "execute")), others)).toEqual([none]);
  });

  it("says that a subagent did it instead, also when only the person named the agent", () => {
    const instead = `${none} The agent used a subagent of its own, which has none of reviewer's instructions.`;
    expect(lines(turn("Ask reviewer to check it with hand_to_agent", "The review is done.", ...subagent), others)).toEqual([instead]);
    expect(lines(turn("Fix it", "reviewer reported no problems.", ...subagent), others)).toEqual([instead]);
  });

  it("says nothing when the agent got the work, or when nobody claims it", () => {
    const claim = "reviewer found one problem.";
    expect(lines(turn("Ask reviewer", claim, ...step("catervas-workspace: hand_to_agent", "other", "ok", "reviewer has the work in a new thread (ses_1).")), others)).toEqual([]);
    expect(lines(turn("From Catervas: reviewer finished the work you handed over with hand_to_agent.\n- Check: fine", claim, ...step("ls", "execute")), others)).toEqual([]);
    expect(lines(turn("Go on", claim, ...step("ls", "execute")), [{ name: "reviewer", handed: true }])).toEqual([]);
    expect(lines(turn("reviewer wrote in the thread “PR 1”:\n\nOne test fails.", claim, ...step("ls", "execute")), others)).toEqual([]);
    expect(lines(turn("Fix it", "I can ask reviewer to look at it. The reviewer's name is short.", ...step("ls", "execute")), others)).toEqual([]);
    expect(lines(turn("Fix it", "The previewer found a problem.", ...step("ls", "execute")), others)).toEqual([]);
    expect(lines(turn("Fix it", claim, ...step("ls", "execute")))).toEqual([]);
  });

  it("reads a name with signs of its own", () => {
    expect(lines(turn("Fix it", "c++ (new) checked the build.", ...step("ls", "execute")), [{ name: "c++ (new)", handed: false }])).toEqual(["c++ (new) got no work from this thread."]);
  });
});

describe("a subagent that did not finish", () => {
  const started = (background: boolean): AgentEvent[] => [
    { type: "tool.call", id: "a1", name: "Task", kind: "think", input: {} },
    { type: "tool.update", id: "a1", status: "running", name: "Check the tests", input: { description: "Check the tests", prompt: "Run them.", ...(background && { run_in_background: true }) } },
  ];
  const line = "The subagent “Check the tests” did not finish its work.";

  it("is said under the reply", () => {
    expect(lines(turn("Review it", "The review is done.", ...started(false), { type: "tool.update", id: "a1", status: "failed" }))).toEqual([line]);
    // A second one with the same work makes it good.
    expect(lines(turn("Review it", "Done.", ...started(false), { type: "tool.update", id: "a1", status: "failed" }, { type: "tool.call", id: "a2", name: "Task", kind: "think" }, { type: "tool.update", id: "a2", status: "ok", name: "Check the tests" }))).toEqual([]);
    expect(lines(turn("Review it", "Done.", ...started(false), { type: "tool.update", id: "a1", status: "ok" }))).toEqual([]);
  });

  const launched: AgentEvent[] = [
    ...turn("Review it", "It works in the background.", ...started(true), { type: "waiting.update", items: [{ kind: "agent", id: "x7", until: null }] }, { type: "tool.update", id: "a1", status: "ok", task: "x7" }),
    { type: "tool.call", id: "c1", name: "npm test", kind: "execute", parent: "a1" },
    { type: "tool.update", id: "c1", status: "failed", parent: "a1" },
  ];
  const ended = (unfinished?: string[]) => ({ type: "waiting.update", items: [], ...(unfinished && { unfinished }) }) as AgentEvent;

  it("is said when it worked in the background, once", () => {
    expect(lines([...launched, ended(["x7"])])).toEqual([line]);
    // It ended while the agent wrote: under that reply, not in the middle of it.
    const { items } = read(at([...launched, { type: "message.delta", role: "user", text: "Go on" }, { type: "turn.start" }, ended(["x7"]), { type: "message.delta", role: "assistant", text: "It is approved." }, { type: "turn.end", reason: "done" }]), "s");
    expect(items.slice(-2)).toMatchObject([{ kind: "assistant" }, { kind: "notice", text: line, warn: true }]);
    expect(lines([...launched, ended([])])).toEqual([]);
  });

  it("has the state that the program told, not the one of its last step", () => {
    const state = (events: AgentEvent[]) => subagentsOf(at(events), "s", false, false)[0]!.state;
    expect(state([...launched, ended([])])).toBe("done");
    expect(state([...launched, ended(["x7"])])).toBe("failed");
    // An older conversation holds no word on it.
    expect(state([...launched, ended()])).toBe("failed");
  });
});
