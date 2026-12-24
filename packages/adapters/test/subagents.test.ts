import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

// Claude Code's helper sends every step of a subagent in the main conversation, each marked with the Agent call that
// started it (claude-agent-acp 0.102.0, _meta.claudeCode.parentToolUseId). Catervas dropped the mark, so the person saw
// a subagent's steps as the main agent's (card kcard_e92066c12f). The stand-in sends the same shape.

const FAKE = fileURLToPath(new URL("../assets/fake-agent.mjs", import.meta.url));
const started: { child: ChildProcess; home: string }[] = [];

async function open(harnessId: string, namedOnly = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-subagents-"));
  const child = spawn(process.execPath, [FAKE], { env: { ...process.env, ...(namedOnly && { FAKE_NAMED_ONLY: "1" }), HOME: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude") }, stdio: ["pipe", "pipe", "ignore"] });
  started.push({ child, home });
  const events: AgentEvent[] = [];
  const connection = new AcpConnection(child.stdout!, child.stdin!, (_session, event) => events.push(event), harnessId);
  await connection.start();
  const { sessionId } = await connection.newSession(home, {});
  return { connection, sessionId, events };
}

afterEach(() => {
  for (const { child, home } of started.splice(0)) {
    child.kill();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

describe("a subagent's steps", () => {
  it("carry the Agent call that started them, a late update without the mark included, and the main reply stays the main agent's", async () => {
    const { connection, sessionId, events } = await open("fake");
    await connection.prompt(sessionId, "subagent Count files");
    const agentCall = events.find((event) => event.type === "tool.call" && event.parent === undefined && event.kind === "think");
    expect(agentCall?.type).toBe("tool.call");
    const id = (agentCall as Extract<AgentEvent, { type: "tool.call" }>).id;
    const child = events.filter((event) => "parent" in event && event.parent === id);
    expect(child.map((event) => event.type)).toEqual(["thought.delta", "tool.call", "tool.update", "tool.update", "message.delta", "tool.call", "tool.update"]);
    // The last update of the subagent's command came without the mark, and still went with its call.
    expect(child[3]).toMatchObject({ type: "tool.update", status: "ok", parent: id });
    const main = events.filter((event) => event.type === "message.delta" && event.role === "assistant" && event.parent === undefined);
    expect(main.map((event) => (event as { text: string }).text).join("")).toBe("The helper found 2 files.");
  });

  it("started in the background give the subagent's id on its Agent call, which finishes at once", async () => {
    const { connection, sessionId, events } = await open("fake");
    await connection.prompt(sessionId, "subagent-background 50");
    const launched = events.find((event) => event.type === "tool.update" && event.task !== undefined);
    expect(launched).toMatchObject({ type: "tool.update", task: expect.stringMatching(/^a[0-9a-f]+$/) });
    // Later the subagent's own steps come, after the reply ended, marked with the same call.
    for (let tries = 0; tries < 100 && !events.some((event) => event.type === "message.delta" && event.parent !== undefined); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const words = events.find((event) => event.type === "message.delta" && event.parent !== undefined);
    expect(words).toMatchObject({ text: "All tests passed.", parent: (launched as { id: string }).id });
  });

  it("include what the subagent says only for Claude Code, which Catervas asks for it when a conversation opens", async () => {
    const claude = await open("claude-code");
    await claude.connection.prompt(claude.sessionId, "session-meta");
    const said = claude.events.filter((event) => event.type === "message.delta" && event.role === "assistant").map((event) => (event as { text: string }).text).join("");
    expect(JSON.parse(said)).toEqual({ claudeCode: { options: { forwardSubagentText: true } } });
    const other = await open("codex");
    await other.connection.prompt(other.sessionId, "session-meta");
    const none = other.events.filter((event) => event.type === "message.delta" && event.role === "assistant").map((event) => (event as { text: string }).text).join("");
    expect(JSON.parse(none)).toBeNull();
  });
});

describe("Claude Code compaction", () => {
  it.each(["complete", "abandon"])("keeps a finished conversation idle when the bridge starts maintenance (%s)", async (outcome) => {
    const { connection, sessionId, events } = await open("claude-code");
    await connection.prompt(sessionId, `idle-compact 25 ${outcome}`);
    // The size report follows the idle call, even when the bridge omits its final status.
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "raw", payload: { sessionUpdate: "usage_update", used: 50, size: 100 } })));
    expect(events.filter((event) => event.type === "waiting.update" || event.type === "tool.call" || event.type === "tool.update")).toEqual([]);
  });

  // After the bridge compacted the owner's idle conversation, Claude Code printed a warning. Catervas read the warning as
  // work that the agent began by itself, and nothing ended that state: the chat showed "Working" for more than seven hours.
  it.each(["informational", "mcpServerStatus"])("keeps a finished conversation idle when the bridge adds a notice of its own (%s)", async (kind) => {
    const { connection, sessionId, events } = await open("claude-code");
    await connection.prompt(sessionId, `idle-compact 25 notice ${kind}`);
    // The person still reads the notice in the chat.
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "message.delta", role: "assistant", text: expect.stringContaining("**Warning:**") })));
    expect(events.filter((event) => event.type === "waiting.update")).toEqual([]);
  });

  it("still marks work that Claude Code begins by itself after the bridge's own compaction", async () => {
    const { connection, sessionId, events } = await open("claude-code");
    await connection.prompt(sessionId, "idle-compact 25 notice");
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "message.delta", text: expect.stringContaining("**Warning:**") })));
    await connection.prompt(sessionId, "wakeup 25");
    await vi.waitFor(() => expect(events.filter((event) => event.type === "waiting.update").map((event) => event.items.map((item) => item.kind))).toEqual([["wakeup"], ["own-turn"], []]));
  });

  it("shows a requested compaction and keeps it complete when the token counts arrive", async () => {
    const { connection, sessionId, events } = await open("claude-code");
    await connection.prompt(sessionId, "/compact");
    expect(events.filter((event) => event.type === "tool.update").map((event) => event.status)).toEqual(["running", "ok", "ok"]);
  });
});

it("restores Codex's opening model for Default without sending a fictitious model ID", async () => {
  const { connection, sessionId, events } = await open("codex", true);
  const options = await connection.setOption(sessionId, "model", "large");
  expect(options.find(option => option.id === "model")?.choices.map(choice => choice.value)).toContain("default");
  await connection.setOption(sessionId, "model", "default");
  await connection.prompt(sessionId, "raw-model");
  expect(events).toContainEqual({ type: "message.delta", role: "assistant", text: "small" });
});
