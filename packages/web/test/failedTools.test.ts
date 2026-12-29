import { describe, expect, it } from "vitest";
import { NEW_JOB_OPENING, type AgentEvent, type StoredEvent } from "@catervas/core";
import { buildTranscript } from "../src/chatLogic.js";
import * as loops from "../src/loops.js";

/*
 * A reply can say that a job, a loop or a document was saved after the tool that saves it failed (a user test with a
 * small model, 29 December 2026: three of three such replies). Catervas knows whether its own tool succeeded, so it
 * says so under the reply.
 */

const history = (events: AgentEvent[]): StoredEvent[] => events.map((event, index) => ({ seq: index + 1, sessionId: "s", ts: 0, event }));
const lines = (events: AgentEvent[]) => buildTranscript(history(events), "s").items.flatMap((item) => (item.kind === "notice" ? [item.text] : []));
let calls = 0;
const call = (name: string, status: "ok" | "failed", answer: string, kind: "other" | "execute" = "other", parent?: string): AgentEvent[] => {
  const id = `t${++calls}`;
  return [
    { type: "tool.call", id, name, kind, ...(parent && { parent }) },
    { type: "tool.update", id, status, output: { content: [{ type: "content", content: { type: "text", text: `\`\`\`\n${answer}\n\`\`\`` } }] }, ...(parent && { parent }) },
  ];
};
const reply = (...steps: AgentEvent[]): AgentEvent[] => [
  { type: "message.delta", role: "user", text: "Do it" },
  { type: "turn.start" },
  ...steps,
  { type: "message.delta", role: "assistant", text: "It is saved." },
  { type: "turn.end", reason: "done" },
];

describe("a reply in which a tool of Catervas failed", () => {
  it("says what was not saved and why, under the reply", () => {
    const events = reply(...call("catervas-workspace: create_job", "failed", "The job was not saved, because it is not ready to run yet. Fix these and try again:\n- Add an End."));
    expect(lines(events)).toEqual(["Not done: the job was not saved. Catervas answered: “The job was not saved, because it is not ready to run yet.”"]);
    const { items } = buildTranscript(history(events), "s");
    expect(items.at(-1)).toMatchObject({ kind: "notice", warn: true });
  });

  it.each(["mcp__catervas-workspace__create_job", "catervas-workspace.create_job", "catervas-workspace/create_job"])("knows the tool as %s", (name) => {
    expect(lines(reply(...call(name, "failed", "No.")))[0]).toContain("the job was not saved");
  });

  it("says nothing when a later try went through", () => {
    expect(lines(reply(...call("catervas-workspace: create_job", "failed", "No."), ...call("catervas-workspace: create_job", "ok", "Saved.")))).toEqual([]);
    // Another tool can do the same work.
    expect(lines(reply(...call("catervas-workspace: edit_artifact", "failed", "No."), ...call("catervas-workspace: rewrite_artifact", "ok", "Saved.")))).toEqual([]);
  });

  it("says it again for a try that failed after one that went through", () => {
    expect(lines(reply(...call("catervas-jobs: save_loop", "ok", "Saved."), ...call("catervas-jobs: save_loop", "failed", "No.")))[0]).toContain("the loop was not saved");
  });

  it("says each thing once, and nothing of a tool that only reads, of another connector or of a subagent", () => {
    const failed = ["catervas-workspace: add_knowledge", "catervas-workspace: add_knowledge", "catervas-workspace: read_artifact", "notes: create_job", "Read catervas-workspace: create_job.md"];
    expect(lines(reply(...failed.flatMap((name) => call(name, "failed", "No."))))).toEqual(["Not done: the fact was not saved. Catervas answered: “No.”"]);
    expect(lines(reply(...call("catervas-workspace: create_job", "failed", "No.", "other", "sub")))).toEqual([]);
  });

  it("says nothing of an earlier reply under a later one", () => {
    expect(lines([...reply(...call("catervas-workspace: add_skill", "failed", "No.")), ...reply()])).toHaveLength(1);
  });

  it("names the last command when it failed, and not one that a later command made good", () => {
    expect(lines(reply(...call("npm install", "ok", "", "execute"), ...call("node --test", "failed", "Exit code 1", "execute")))).toEqual(["The last command of this reply did not succeed: node --test"]);
    expect(lines(reply(...call("node --test", "failed", "Exit code 1", "execute"), ...call("node --test", "ok", "", "execute")))).toEqual([]);
  });

  it("reads a program that gives the command as input, and the answer only as the tool sent it", () => {
    const raw = (id: string, name: string, kind: "other" | "execute", input: unknown, answer: unknown): AgentEvent[] => [
      { type: "tool.call", id, name, kind, input },
      { type: "tool.update", id, status: "failed", output: { raw: answer } },
    ];
    expect(lines(reply(...raw("r1", "mcp__catervas-workspace__create_job", "other", {}, "The job could not be read."), ...raw("r2", "Terminal", "execute", { command: "npm test" }, "3 failed")))).toEqual([
      "Not done: the job was not saved. Catervas answered: “The job could not be read.”",
      "The last command of this reply did not succeed: npm test",
    ]);
    expect(lines(reply(...raw("r3", "catervas-workspace.add_skill", "other", {}, { content: [{ type: "text", text: "No such skill." }] })))).toEqual(["Not done: the skill was not shared. Catervas answered: “No such skill.”"]);
  });

  it("keeps the name of a command that its program gave, and leaves out one that says nothing", () => {
    const ended = (name: string, input?: unknown): AgentEvent[] => [
      { type: "tool.call", id: "n", name, kind: "execute", ...(input !== undefined && { input }) },
      { type: "tool.update", id: "n", status: "failed" },
    ];
    expect(lines(reply(...ended("cat notes.md", { command: "cat /home/ann/notes.md" })))).toEqual(["The last command of this reply did not succeed: cat notes.md"]);
    // A phone gets no input.
    expect(lines(reply(...ended("Terminal")))).toEqual(["The last command of this reply did not succeed."]);
  });

  it("does not name a command that the person refused", () => {
    const [asked, ended] = call("rm -r build", "failed", "User refused permission to run tool", "execute");
    const id = (asked as { id: string }).id;
    const options = [{ id: "no", label: "No", kind: "reject_once" as const }];
    expect(lines(reply(asked!, { type: "permission.request", id: "p", tool: "rm", toolCallId: id, options }, { type: "permission.resolved", id: "p", choice: "no" }, ended!))).toEqual([]);
  });
});

describe("a conversation that Catervas opened to make a job or a loop", () => {
  const opened = (text: string, ...steps: AgentEvent[]): AgentEvent[] => reply(...steps).map((event) => (event.type === "message.delta" && event.role === "user" ? { ...event, text } : event));
  const loop = "The person wants a loop, which they described on your Loops tab in these words:\n\nFix the issues";

  it("says that nothing is saved when the agent never called the tool", () => {
    expect(lines(opened(loop))).toEqual(["No loop is saved from this conversation yet."]);
    expect(lines(opened(`${NEW_JOB_OPENING}\n\nEach morning`))).toEqual(["No job is saved from this conversation yet."]);
  });

  it("says nothing once it is saved, while the agent works, or beside the reason why it was not saved", () => {
    expect(lines(opened(loop, ...call("catervas-jobs: save_loop", "ok", "Saved.")))).toEqual([]);
    expect(lines(opened(loop).slice(0, -1))).toEqual([]);
    expect(lines(opened(loop, ...call("catervas-jobs: save_loop", "failed", "No.")))).toHaveLength(1);
    // Said one time, under the last reply.
    expect(lines([...opened(loop), ...reply()])).toEqual(["No loop is saved from this conversation yet."]);
  });
});

describe("the Loops tab while an agent writes a loop", () => {
  const words = (status: "working" | "waiting" | "done" | null, saved: boolean) => loops.loopWritingWords("Ada", status, saved);
  it("says what became of it", () => {
    expect(words("working", false)).toEqual({ text: "Ada writes the loop now. It appears in the list, stopped, when it is saved.", failed: false });
    expect(words("waiting", false)).toEqual({ text: "Ada waits for your answer before it writes the loop.", failed: false });
    expect(words("done", false)).toEqual({ text: "Ada finished, but saved no loop. Open the conversation, or describe the loop again.", failed: true });
    expect(words("done", true)).toEqual({ text: "The loop is saved. It is in the list, stopped.", failed: false });
  });
});
