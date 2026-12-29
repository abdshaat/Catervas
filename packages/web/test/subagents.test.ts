import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { buildTranscript } from "../src/chatLogic.js";
import { replyCheckpoints } from "../src/chatSteps.js";
import { modelWords, subagentLetter, subagentThread, subagentsOf, took } from "../src/subagents.js";

// The owner asked on 15 December 2026 for the subagents of a conversation in the Progress panel, each opening its own
// thread beside the chat. The events are those Catervas stores for Claude Code's Agent tool.

function history(events: AgentEvent[], session = "s1"): StoredEvent[] {
  return events.map((event, index) => ({ seq: index + 1, sessionId: session, ts: 1_000 * (index + 1), event }));
}

const foreground: AgentEvent[] = [
  { type: "message.delta", role: "user", text: "How many files?" },
  { type: "turn.start" },
  { type: "tool.call", id: "agent1", name: "Task", kind: "think", input: {} },
  { type: "tool.update", id: "agent1", status: "running", name: "Count files", input: { description: "Count files", subagent_type: "general-purpose", prompt: "List the folder and count." } },
  { type: "thought.delta", text: "I list the folder.", parent: "agent1" },
  { type: "tool.call", id: "ls1", name: "ls", kind: "execute", input: { command: "ls" }, parent: "agent1" },
  { type: "tool.update", id: "ls1", status: "ok", output: "a.txt\nb.txt", parent: "agent1" },
  { type: "message.delta", role: "assistant", text: "There are 2 files.", parent: "agent1" },
  { type: "tool.update", id: "agent1", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "There are 2 files." } }] } },
  { type: "message.delta", role: "assistant", text: "The helper found 2 files." },
  { type: "turn.end", reason: "done" },
];

describe("the subagents of a conversation", () => {
  it("are listed with their name, kind, instructions, steps and answer once the subagent is done", () => {
    const [one, ...more] = subagentsOf(history(foreground), "s1", false, false);
    expect(more).toEqual([]);
    expect(one).toMatchObject({
      id: "agent1",
      name: "Count files",
      kind: "General purpose",
      instructions: "List the folder and count.",
      background: false,
      state: "done",
      steps: 1,
      result: "There are 2 files.",
      reported: true,
    });
  });

  it("show as working while the call that started one is going, with its latest step", () => {
    const [one] = subagentsOf(history(foreground.slice(0, 7)), "s1", true, false);
    expect(one).toMatchObject({ state: "working", latest: "ls", ended: null });
  });

  it("show as stopped when the reply ended before the subagent finished", () => {
    const stopped = [...foreground.slice(0, 6), { type: "turn.end", reason: "cancelled" } as AgentEvent];
    const [one] = subagentsOf(history(stopped), "s1", false, false);
    expect(one?.state).toBe("stopped");
    expect(subagentThread(history(stopped), "s1", one!).items.find((item) => item.kind === "tool")).toMatchObject({ status: "unfinished" });
  });

  it("in the background keep working after their call finished and the reply ended, until they leave the waiting list", () => {
    const launched: AgentEvent[] = [
      { type: "message.delta", role: "user", text: "Run the tests in the background" },
      { type: "turn.start" },
      { type: "tool.call", id: "agent2", name: "Check the tests", kind: "think", input: { description: "Check the tests", subagent_type: "Explore", prompt: "Run the tests.", run_in_background: true } },
      { type: "waiting.update", items: [{ kind: "agent", id: "a77", until: null }] },
      { type: "tool.update", id: "agent2", status: "ok", task: "a77", output: { content: [{ type: "content", content: { type: "text", text: "Async agent launched successfully.\nagentId: a77" } }] } },
      { type: "message.delta", role: "assistant", text: "started a helper" },
      { type: "turn.end", reason: "done" },
      { type: "tool.call", id: "t1", name: "pnpm test", kind: "execute", parent: "agent2" },
    ];
    const [working] = subagentsOf(history(launched), "s1", false, true);
    expect(working).toMatchObject({ background: true, state: "working", kind: "Explorer", latest: "pnpm test", result: null });
    // The end of the main reply does not mark the background subagent's open step as unfinished.
    expect(subagentThread(history(launched), "s1", working!).items.find((item) => item.kind === "tool")).toMatchObject({ status: "waiting" });
    const ended: AgentEvent[] = [
      ...launched,
      { type: "tool.update", id: "t1", status: "failed", parent: "agent2" },
      { type: "message.delta", role: "assistant", text: "One test failed.", parent: "agent2" },
      { type: "waiting.update", items: [] },
    ];
    expect(subagentsOf(history(ended), "s1", false, false)[0]).toMatchObject({ state: "failed", steps: 1 });
  });

  it("from before the call carried the subagent's id are still read as in the background, from the launch note", () => {
    const old: AgentEvent[] = [
      { type: "tool.call", id: "agent3", name: "Remove Visibility", kind: "think", input: { description: "Remove Visibility", subagent_type: "general-purpose", prompt: "Remove it.", run_in_background: true } },
      { type: "tool.update", id: "agent3", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "Async agent launched successfully. (This tool result is internal metadata)" } }] } },
      { type: "turn.end", reason: "done" },
    ];
    const [one] = subagentsOf(history(old), "s1", false, false);
    expect(one).toMatchObject({ background: true, state: "done", result: null, reported: false });
  });

  it("include Cato's helpers, named by their instructions, with their answer and no steps", () => {
    const cato: AgentEvent[] = [
      { type: "turn.start" },
      { type: "tool.call", id: "d1", name: "delegate", kind: "other", input: { instructions: "Summarise the README\nKeep it short." } },
      { type: "tool.update", id: "d1", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "The README explains how to start." } }] } },
      { type: "turn.end", reason: "done" },
    ];
    const [one] = subagentsOf(history(cato), "s1", false, false);
    expect(one).toMatchObject({ name: "Summarise the README", kind: "Cato helper", state: "done", result: "The README explains how to start.", reported: false });
  });

  it("take the report a Claude Code 2.1.329 subagent hands back as its answer and its words, not as a step (real run, 15 December 2026)", () => {
    // The shape a real Claude Code (Haiku) sent through Catervas in the real-agent check.
    const real: AgentEvent[] = [
      { type: "message.delta", role: "user", text: "Use your Agent tool twice" },
      { type: "turn.start" },
      { type: "tool.call", id: "toolu_hello", name: "Task", kind: "think", input: {} },
      { type: "tool.update", id: "toolu_hello", status: "running", name: "Say hello", input: { description: "Say hello", prompt: "Reply with the single word hello.", run_in_background: false } },
      { type: "tool.call", id: "toolu_hb", name: "SubagentHandback", kind: "other", input: { message: "hello" }, parent: "toolu_hello" },
      { type: "tool.update", id: "toolu_hb", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "{\"success\":true}" } }] }, parent: "toolu_hello" },
      { type: "tool.update", id: "toolu_hello", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "This agent's report was delivered to you as a message from \"a19e\"" } }] } },
      { type: "message.delta", role: "assistant", text: "The second subagent replied hello." },
      { type: "turn.end", reason: "done" },
    ];
    const [one] = subagentsOf(history(real), "s1", false, false);
    expect(one).toMatchObject({ name: "Say hello", state: "done", steps: 0, result: "hello", reported: true });
    const thread = subagentThread(history(real), "s1", one!);
    expect(thread.items).toEqual([{ kind: "assistant", key: 5, text: "hello" }]);
  });

  it("show a subagent as soon as it starts, before its first step, when Claude Code gave no kind and renamed the call", () => {
    const starting: AgentEvent[] = [
      { type: "message.delta", role: "user", text: "Say hello through a subagent" },
      { type: "turn.start" },
      { type: "tool.call", id: "toolu_new", name: "Task", kind: "think", input: {} },
      { type: "tool.update", id: "toolu_new", status: "running", name: "Say hello", input: { description: "Say hello", prompt: "Reply hello." } },
    ];
    expect(subagentsOf(history(starting), "s1", true, false)[0]).toMatchObject({ id: "toolu_new", name: "Say hello", state: "working", steps: 0 });
  });

  it("in the background show as stopped, not working, when the conversation no longer waits but the subagent never left the list", () => {
    const cut: AgentEvent[] = [
      { type: "tool.call", id: "agent4", name: "Check", kind: "think", input: { description: "Check", prompt: "Check.", run_in_background: true } },
      { type: "waiting.update", items: [{ kind: "agent", id: "a9", until: null }] },
      { type: "tool.update", id: "agent4", status: "ok", task: "a9" },
      { type: "turn.end", reason: "done" },
    ];
    expect(subagentsOf(history(cut), "s1", false, true)[0]?.state).toBe("working");
    expect(subagentsOf(history(cut), "s1", false, false)[0]?.state).toBe("stopped");
  });

  it("list a subagent whose start is in a turn not loaded yet, from its steps, so that they show somewhere", () => {
    const later: AgentEvent[] = [
      { type: "message.delta", role: "user", text: "And now?" },
      { type: "tool.call", id: "t9", name: "pnpm test", kind: "execute", parent: "agent_old" },
      { type: "tool.call", id: "h9", name: "SubagentHandback", kind: "other", input: { message: "All passed." }, parent: "agent_old" },
    ];
    const [one] = subagentsOf(history(later), "s1", false, false);
    expect(one).toMatchObject({ id: "agent_old", name: "Subagent", state: "done", steps: 1, result: "All passed." });
    expect(subagentThread(history(later), "s1", one!).items.map((item) => item.kind)).toEqual(["tool", "assistant"]);
  });

  it("leave ordinary steps alone", () => {
    const plain: AgentEvent[] = [{ type: "tool.call", id: "r1", name: "Read notes.md", kind: "read", input: { file_path: "notes.md" } }];
    expect(subagentsOf(history(plain), "s1", false, false)).toEqual([]);
  });

  it("say how long a subagent took", () => {
    expect(took({ started: 0, ended: 45_000 }, 0)).toBe("45 s");
    expect(took({ started: 0, ended: null }, 180_000)).toBe("3 min");
  });
});

describe("the main chat and its subagents", () => {
  it("shows only the main agent's words and steps, and the subagent's thread only the subagent's", () => {
    const main = buildTranscript(history(foreground), "s1");
    expect(main.items.filter((item) => item.kind === "assistant").map((item) => (item as { text: string }).text)).toEqual(["The helper found 2 files."]);
    expect(main.items.filter((item) => item.kind === "tool").map((item) => (item as { id: string }).id)).toEqual(["agent1"]);
    expect(main.items.some((item) => item.kind === "thought")).toBe(false);
    const [one] = subagentsOf(history(foreground), "s1", false, false);
    const thread = subagentThread(history(foreground), "s1", one!);
    expect(thread.items.map((item) => item.kind)).toEqual(["thought", "tool", "assistant"]);
    expect(thread.busy).toBe(false);
  });

  it("keeps an approval a subagent needs in the main chat, where the person answers it", () => {
    const asking: AgentEvent[] = [
      ...foreground.slice(0, 5),
      { type: "tool.call", id: "w1", name: "Write a.txt", kind: "edit", parent: "agent1" },
      { type: "permission.request", id: "perm_1", tool: "Write a.txt", toolCallId: "w1", options: [{ id: "allow", label: "Allow", kind: "allow_once" }] },
    ];
    expect(buildTranscript(history(asking), "s1").items.some((item) => item.kind === "permission")).toBe(true);
  });

  it("counts the Agent call as the main agent's step on the checkpoints card, and the subagent's steps not at all", () => {
    const reply = replyCheckpoints(history(foreground), "s1");
    expect(reply.steps.map((step) => step.title)).toEqual(["Subagent A: Count files"]);
  });
});

// Round 2 (owner, 16 December 2026): a Cato helper as the adapter now reports it, a letter for
// each subagent, and the model each runs on.
describe("a Cato helper and telling subagents apart", () => {
  const cato = (end: AgentEvent[]): AgentEvent[] => [
    { type: "message.delta", role: "user", text: "Count the files, with helpers." },
    { type: "turn.start" },
    { type: "tool.call", id: "d1", name: "delegate", kind: "other", input: { instructions: "Count the files\nin the folder.", model: "claude-haiku-5-5" } },
    { type: "tool.call", id: "d2", name: "delegate", kind: "other", input: { instructions: "Read the README." } },
    { type: "tool.update", id: "d1", status: "running" },
    { type: "tool.update", id: "d2", status: "running" },
    { type: "tool.update", id: "d1", status: "running", model: "claude-haiku-5-5" },
    { type: "tool.update", id: "d2", status: "running", model: "claude-sonnet-5-5" },
    { type: "message.delta", role: "assistant", text: "I look at the folder.", parent: "d1" },
    { type: "tool.call", id: "c1:h1", name: "shell", kind: "execute", input: { command: "ls -la" }, parent: "d1" },
    { type: "tool.update", id: "c1:h1", status: "running", parent: "d1" },
    ...end,
  ];

  it("works while its call runs, shows its current command, model and letter, and keeps out of the main chat", () => {
    const list = subagentsOf(history(cato([])), "s1", true, false);
    expect(list.map((each) => [each.letter, each.name, each.state, each.model])).toEqual([
      ["A", "Count the files", "working", "claude-haiku-5-5"],
      ["B", "Read the README.", "working", "claude-sonnet-5-5"],
    ]);
    expect(list[0]).toMatchObject({ kind: "Cato helper", latest: "ls -la", steps: 1, reported: true, effort: null });
    const main = buildTranscript(history(cato([])), "s1").items;
    expect(main.some((item) => item.kind === "tool" && item.id === "c1:h1")).toBe(false);
  });

  it("ends with its answer, and an end of the turn without one counts it as stopped", () => {
    const done = cato([
      { type: "tool.update", id: "c1:h1", status: "ok", parent: "d1" },
      { type: "tool.update", id: "d1", status: "ok", model: "claude-haiku-5-5", output: { content: [{ type: "content", content: { type: "text", text: "The folder holds 2 files." } }] } },
      { type: "turn.end", reason: "cancelled" },
    ]);
    const [first, second] = subagentsOf(history(done), "s1", false, false);
    expect(first).toMatchObject({ state: "done", result: "The folder holds 2 files.", latest: null });
    expect(second).toMatchObject({ state: "stopped" });
  });

  it("from before 17 December 2026 shows no answer for Cato's note that it delegated", () => {
    const old: AgentEvent[] = [
      { type: "tool.call", id: "d1", name: "delegate", kind: "other", input: { instructions: "Count." } },
      { type: "tool.update", id: "d1", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "Delegated to subagent 20261217_2" } }] } },
      { type: "turn.end", reason: "done" },
    ];
    expect(subagentsOf(history(old), "s1", false, false)[0]).toMatchObject({ result: null, reported: false });
  });

  it("names models in plain words and gives letters past Z", () => {
    expect(modelWords("claude-haiku-5-5")).toBe("Claude Haiku 5.5");
    expect(modelWords("claude-opus-4-20250514")).toBe("Claude Opus 4");
    expect(modelWords("claude-opus-5-6[1m]")).toBe("Claude Opus 5.6");
    expect(modelWords("haiku")).toBe("Haiku");
    expect(modelWords("anthropic/claude-sonnet-5.5")).toBe("claude-sonnet-5.5");
    expect(modelWords("gpt-6.1-sol")).toBe("gpt-6.1-sol");
    expect([0, 25, 26, 27].map(subagentLetter)).toEqual(["A", "Z", "AA", "AB"]);
  });

  it("from Claude Code shows the model and effort its Agent call asked for", () => {
    const events: AgentEvent[] = [
      { type: "tool.call", id: "a1", name: "Agent", kind: "think", input: { description: "Scan", prompt: "Scan the code.", model: "haiku", effort: "low" } },
      { type: "tool.update", id: "a1", status: "ok", output: "done" },
      { type: "turn.end", reason: "done" },
    ];
    expect(subagentsOf(history(events), "s1", false, false)[0]).toMatchObject({ model: "haiku", effort: "low" });
  });
});
