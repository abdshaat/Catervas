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

async function open(harnessId: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-subagents-"));
  const child = spawn(process.execPath, [FAKE], { env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude") }, stdio: ["pipe", "pipe", "ignore"] });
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
    const other = await open("goose");
    await other.connection.prompt(other.sessionId, "session-meta");
    const none = other.events.filter((event) => event.type === "message.delta" && event.role === "assistant").map((event) => (event as { text: string }).text).join("");
    expect(JSON.parse(none)).toBeNull();
  });
});

// Cato's helper (goose-acp 1.62.0, wire capture of 17 December 2026, card kcard_f47c6ac7d5): the delegate call
// finishes at once, Goose sends none of the helper's steps, and tells its start and end only as its own notices.
describe("a Cato helper", () => {
  const call = (events: AgentEvent[]) => events.find((event) => event.type === "tool.call" && event.name === "delegate") as Extract<AgentEvent, { type: "tool.call" }>;

  it("stays working until Goose's end notice, its steps come from its record, and its answer and model end its call", async () => {
    const { connection, sessionId, events } = await open("goose");
    await connection.prompt(sessionId, "delegate 2500 claude-haiku-5-5");
    const id = call(events).id;
    const own = events.filter((event) => event.type === "tool.update" && event.id === id);
    // Goose's "Delegated to subagent …" does not finish the call: it stays running, then the end finishes it.
    expect(own.map((event) => (event as { status: string }).status)).toEqual(["running", "running", "ok"]);
    expect(own.at(-1)).toMatchObject({ model: "claude-haiku-5-5", output: { content: [{ content: { text: "The folder holds 2 files." } }] } });
    const child = events.filter((event) => "parent" in event && event.parent === id);
    expect(child.map((event) => event.type)).toEqual(["message.delta", "tool.call", "tool.update", "tool.update"]);
    expect(child[1]).toMatchObject({ name: "shell", kind: "execute", input: { command: "ls" } });
    expect(child[3]).toMatchObject({ status: "ok" });
    // The helper's end came before the lead's turn ended, and Goose's usage counts were not kept.
    expect(events.findIndex((event) => event === own.at(-1))).toBeLessThan(events.findIndex((event) => event.type === "turn.end"));
    expect(events.some((event) => event.type === "raw" && JSON.stringify(event.payload).includes("usage_update"))).toBe(false);
    const main = events.filter((event) => event.type === "message.delta" && event.parent === undefined && event.role === "assistant");
    expect(main.map((event) => (event as { text: string }).text).join("")).toBe("I give this to a helper.The helper reported back: 2 files.");
  });

  it("that fails ends failed with Goose's reason", async () => {
    const { connection, sessionId, events } = await open("goose");
    await connection.prompt(sessionId, "delegate 50 - fail");
    const id = call(events).id;
    const last = events.filter((event) => event.type === "tool.update" && event.id === id).at(-1);
    expect(last).toMatchObject({ status: "failed", output: { content: [{ content: { text: "the folder could not be read" } }] } });
  });

  it("stopped with the turn keeps its call open, so that the chat counts it as stopped", async () => {
    const { connection, sessionId, events } = await open("goose");
    await connection.prompt(sessionId, "delegate 50 - stop");
    const id = call(events).id;
    const own = events.filter((event) => event.type === "tool.update" && event.id === id);
    expect(own.every((event) => (event as { status: string }).status === "running")).toBe(true);
    expect(events.filter((event) => "parent" in event && event.parent === id).length).toBeGreaterThan(0);
  });
});

describe("a Cato helper that asks", () => {
  it("asks in the main conversation, names the helper that asks, and goes on once allowed", async () => {
    const { connection, sessionId, events } = await open("goose");
    const replying = connection.prompt(sessionId, "delegate 30 - ask");
    let asked: Extract<AgentEvent, { type: "permission.request" }> | undefined;
    for (let tries = 0; tries < 200 && !asked; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      asked = events.find((event) => event.type === "permission.request") as typeof asked;
    }
    const delegate = events.find((event) => event.type === "tool.call" && event.name === "delegate") as Extract<AgentEvent, { type: "tool.call" }>;
    expect(asked).toMatchObject({ tool: "shell · ls", askedBy: delegate.id });
    expect(asked && "parent" in asked).toBe(false);
    connection.resolvePermission(asked!.id, "allow_once");
    await replying;
    expect(events.filter((event) => event.type === "tool.update" && event.id === delegate.id).at(-1)).toMatchObject({ status: "ok" });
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

  it("shows a requested compaction and keeps it complete when the token counts arrive", async () => {
    const { connection, sessionId, events } = await open("claude-code");
    await connection.prompt(sessionId, "/compact");
    expect(events.filter((event) => event.type === "tool.update").map((event) => event.status)).toEqual(["running", "ok", "ok"]);
  });
});
